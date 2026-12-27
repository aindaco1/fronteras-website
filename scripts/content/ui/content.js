import { syncVideoField } from './video-field.js';
import { mountRichTextEditor } from './editor.js';
import { escapeEditorAttribute as esc, sanitizeClipboardHtml, markdownToEditorHtml } from './editor-codec.js';
import { mountUnsavedChangesGuard } from './unsaved-changes.js';

const $ = selector => document.querySelector(selector);
const app = $('#app');
const modal = $('dialog');
const notice = $('#notice');
const names = { films: 'Film', sponsors: 'Sponsor', installations: 'Installation', posts: 'Post' };
const hosted = location.pathname.startsWith('/admin/forms/content/');
const endpointBase = hosted ? '/api/forms/admin/content/' : '';
let folder;
const src = path => esc(hosted && path ? catalog.images[path] || endpointBase + 'image?path=' + encodeURIComponent(path) : path || '');
const labels = Object.fromEntries(Object.entries(names).map(([k, v]) => [k, v + 's']));
const filters = Object.fromEntries(Object.keys(names).map(k => [k, {}]));
let catalog, kind, current, values, baseline, timer, busy = false;
const changed = () => JSON.stringify(values) !== baseline;
const guard = mountUnsavedChangesGuard({ hasUnsavedChanges: changed });
const message = 'Leave without saving your changes?';
const icon = path => `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const plus = icon('M12 5v14M5 12h14');
const arrow = icon('M5 12h14m-6-6 6 6-6 6');
const back = icon('M19 12H5m6 6-6-6 6-6');
const eye = icon('M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0');
const close = icon('M6 6l12 12M18 6 6 18');
const find = icon('M16 10a6 6 0 1 1-12 0a6 6 0 1 1 12 0M15 15l5 5');
const option = (value, name, selected) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(name)}</option>`;
const button = (action, text, css = '', label = '') => `<button type="button" class="${css}" data-action="${action}" ${label ? `aria-label="${esc(label)}" title="${esc(label)}"` : ''}>${text}</button>`;
const title = data => data.title || data.name || 'Untitled';
const cleanId = name => name.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const flag = item => item.pending ? 'Publishing' : item.error ? 'Needs review' : item.stale ? 'Conflict' : item.draft ? 'Draft' : 'Published';

function notify(text, error = false) {
  clearTimeout(timer);
  notice.textContent = text;
  notice.classList.toggle('error', error);
  notice.hidden = false;
  timer = setTimeout(() => notice.hidden = true, error ? 8500 : 3000);
}
async function liveCatalog() {
  const [response, drafts] = await Promise.all([fetch('catalog.json', {cache:'no-store'}), api('drafts')]);
  if (!response.ok) throw new Error('Refresh your festival sign-in.');
  const index = await response.json();
  index.discarded = {};
  for (const row of drafts) {
    const base = index.items.find(i => i.id === row.id);
    if (!base && row.state === 'discarded') { index.discarded[row.id] = row.revision; continue; }
    const item = base || { id:row.id, data:{}, sha:null };
    if (!base) index.items.push(item);
    item.revision = row.revision;
    if (row.state === 'discarded' || (row.state === 'committed' && item.sha === row.digest)) continue;
    // A later change in Git is authoritative over an older completed job.
    if (row.state === 'committed' && item.sha !== row.sha) continue;
    item.draft = { values:row.values, sha:row.sha };
    item.stale = item.sha !== row.sha;
    item.pending = row.state === 'queued' || row.state === 'committed';
    item.error = row.state === 'failed';
  }
  return index;
}

async function api(endpoint, body) {
  const upload = body instanceof File;
  const result = await fetch(endpointBase + endpoint, body ? {
    method: 'POST', headers: { 'x-dustwave-csrf': document.querySelector('meta[name=csrf]')?.content||'', ...(upload ? { 'X-Collection': kind, 'X-Folder': folder } : { 'Content-Type': 'application/json' }) },
    body: upload ? body : JSON.stringify(body)
  } : { cache: 'no-store' });
  const response = await result.json().catch(() => { throw new Error('Reopen Content to refresh your sign-in.'); });
  if (!result.ok) throw Object.assign(new Error(response.error), { status: result.status });
  return response;
}
const send = (op, extra = {}) => api('record', { op, id: current.id, sha: current.sha, revision: current.revision, ...extra });
const getValues = item => item.draft?.values || item.data;
const collection = type => catalog.items.filter(r => r.id.startsWith(type + '/'));
const fields = () => catalog.collections[kind].fields;

// White transparent marks need a contrasting surface, even when the UI is light.
document.addEventListener('load', event => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.matches('.sponsors img, .laurelImage, .choices img')) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, 32, 32);
  const pixels = ctx.getImageData(0, 0, 32, 32).data;
  let intensity = 0, alpha = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    intensity += (pixels[i] + pixels[i + 1] + pixels[i + 2]) * pixels[i + 3];
    alpha += pixels[i + 3];
  }
  if (intensity > alpha * 3 * 190) img.classList.add('light-mark');
}, true);

function library() {
  const f = filters[kind];
  app.innerHTML = `<div class="heading">
      <h1>Festival content</h1>
      <a class="button primary" href="#${kind}/new">${plus} Add ${names[kind].toLowerCase()}</a>
    </div>
    <nav class="collections" aria-label="Collections">
      ${Object.keys(names).map(type => `<a href="#${type}" ${type === kind ? 'aria-current="page"' : ''}>${labels[type]} <span>${collection(type).length}</span></a>`).join('')}
    </nav>
    <div class="tools">
      <label class="search">${find}<input type="search" id="search" aria-label="Search" value="${esc(f.query)}" placeholder="Search ${kind === 'films' ? 'films or filmmakers' : kind}"></label>
      <select id="years" aria-label="Filter by year">${option('', 'All years', f.year)}${(kind === 'posts' ? [...new Set(collection('posts').map(i => getValues(i).date?.slice(0,4)))].sort().reverse() : ['2025','2023']).map(y => option(y, y, f.year)).join('')}</select>
      <select id="order" aria-label="Sort by">${kind === 'sponsors' ? option('tier','Tier', f.sort) : ''}${option('asc', 'Name A–Z', f.sort)}${option('desc', 'Name Z–A', f.sort)}${option('drafts', 'Drafts first', f.sort)}</select>
      <span id="count" role="status"></span>
    </div>
    <section class="cards ${kind}" aria-label="${labels[kind]}"></section>`;
  function draw() {
    const q = $('#search').value;
    const year = $('#years').value;
    const sort = $('#order').value;
    Object.assign(f, { query: q, year, sort });
    const tiers = ['organizer', 'partner', 'sponsor'];
    const items = collection(kind).filter(item => {
      const data = getValues(item);
      const text = [title(data), data.tier, ...data.authors?.map(a => a.name) || []].join(' ');
      return (!year || (data.year || [data.date?.slice(0,4)]).includes(year)) && text.toLowerCase().includes(q.trim().toLowerCase());
    }).sort((a, b) => {
      const x = getValues(a), y = getValues(b);
      const rank = sort === 'tier' ? tiers.indexOf(x.tier) - tiers.indexOf(y.tier) :
        sort === 'drafts' ? Number(!!b.draft) - Number(!!a.draft) : 0;
      return rank || title(x).localeCompare(title(y), 'en', { numeric: true, ignorePunctuation: true }) * (sort === 'desc' ? -1 : 1);
    });
    $('#count').textContent = items.length + ' of ' + collection(kind).length;
    $('.cards').innerHTML = items.map(item => {
      const data = getValues(item);
      const byline = data.tier || data.tags || data.authors?.map(a => a.name).join(', ');
      return `<a class="card" href="#${item.id}">
        <div class="image">${data.image || data.logo || data.heroImage ? `<img loading="lazy" src="${src(data.image || data.logo || data.heroImage)}" alt="">` : ''}
          ${item.draft ? `<span class="badge">${flag(item)}</span>` : ''}</div>
        <div class="info"><div class="meta"><span>${esc(data.year?.join(' · ') || data.date?.slice(0,10) || '')}</span>${arrow}</div>
        <h2>${esc(title(data))}</h2><p>${esc(byline || '')}</p></div></a>`;
    }).join('') || '<p>No matches. Try another search or year.</p>';
  }
  $('.tools').oninput = draw;
  draw();
}

function field(name, data = values, definitions = fields()) {
  const def = definitions.find(f => f.name === name);
  const value = data[name] ?? '';
  const label = esc(def.label);
  if (def.type === 'rich-text') return `<div class="field"><strong>${label}</strong><div class="rich" data-rich="${name}"></div></div>`;
  if (name === 'year') return `<fieldset><legend>Festival years</legend><div class="years">${def.options.values.map(y =>
    `<label><input type="checkbox" name="year" value="${y}" ${value.includes(y) ? 'checked' : ''}>${y}</label>`).join('')}</div></fieldset>`;
  if (def.type === 'image') return `<div class="field"><strong>${label}</strong>
    ${value ? `<img class="picked ${name}" src="${src(value)}" alt="${label}">` : ''}
    <div class="inline">${button('pick:' + name, (value ? 'Change' : 'Choose') + ' image', 'secondary', (value ? 'Change image' : 'Choose image') + ' · ' + def.label)}
    ${!def.required && value ? button('remove:' + name, 'Remove', 'quiet', 'Remove image · ' + def.label) : ''}</div></div>`;
  if (def.type === 'boolean') return `<label class="toggle"><input type="checkbox" name="${name}" ${value ? 'checked' : ''}> ${label}</label>`;
  const required = def.required ? 'required' : '';
  if (name === 'date') return `<label class="field">Date and time<input name="date" type="datetime-local" step="1" required value="${esc(value.replace(' ', 'T'))}"></label>`;
  if (name === 'description' && def.options?.maxlength) return `<label class="field">${label} (up to ${def.options.maxlength} characters)
    <textarea rows="3" name="description" ${required} maxlength="${def.options.maxlength}">${esc(value)}</textarea></label>`;
  if (name === 'youtubeId') return `<div class="field"><label>YouTube link or ID<input type="text" name="youtubeId" value="${esc(value)}" spellcheck="false" autocapitalize="off"></label>
    <a data-video hidden target="_blank" rel="noopener noreferrer">Preview on YouTube ↗</a></div>`;
  if (def.type === 'select' && def.options.creatable) {
    const color = name === 'backgroundcolor';
    const choices = def.options.values;
    const custom = value && !choices.includes(value);
    const extra = custom ? value : color ? 'f5f5f5' : '';
    return `<div class="field"><label>${label}<select name="${name}" ${required}>
      ${value ? '' : option('', 'Choose…', '')}${choices.map(v => option(v, v[0].toUpperCase()+v.slice(1),value)).join('')}
      ${option('__other__', color ? 'Custom color' : 'Other', custom ? '__other__' : '')}</select></label>
      <div class="custom-value" ${custom ? '' : 'hidden'}>
        ${color ? `<input type="color" aria-label="Choose custom color" value="#${esc(extra)}">` : ''}
        <label>${color ? 'Hex color' : 'Custom tag'}<input data-custom="${name}" value="${esc(extra)}" ${custom ? 'required' : 'disabled'}
          pattern="${color ? '[a-fA-F0-9]{6}' : '[a-zA-Z0-9_\\-]+'}" spellcheck="false" autocapitalize="off"></label>
      </div></div>`;
  }
  const control = def.type === 'select' ? `<select name="${name}" ${required}>${def.options.values.map(v =>
    option(v, v[0].toUpperCase() + v.slice(1), value)).join('')}${def.options.values.includes(value) ? '' : option(value, value || 'Choose…', value)}</select>` :
    `<input name="${name}" type="${name === 'url' ? 'url' : 'text'}" ${required} value="${esc(value)}"
      ${name === 'instagram' ? 'placeholder="Without @"' : ''}>`;
  return `<label class="field">${label}${control}</label>`;
}

function authors() {
  const definitions = fields().find(f => f.name === 'authors').fields;
  return (values.authors || []).map((row, i, list) => `<section data-author="${i}">
    <div class="subhead"><h3>Filmmaker ${i + 1}</h3><div class="inline">
      ${i ? button('up:' + i, '↑', 'quiet', 'Move filmmaker '+ (i+1) +' up') : ''}
      ${i + 1 < list.length ? button('down:' + i, '↓', 'quiet', 'Move filmmaker '+ (i+1) +' down') : ''}
      ${button('delete:' + i, close, 'quiet', 'Remove filmmaker '+ (i+1))}</div></div>
    <div class="pair">${field('name', row, definitions)}${field('instagram', row, definitions)}</div>
    ${field('bio', row, definitions)}</section>`).join('');
}

function owner(el) {
  const author = el.closest('[data-author]');
  return author ? values.authors[Number(author.dataset.author)] : values;
}
function richText(root) {
  const key = root.dataset.rich;
  const data = owner(root);
  const prose = key === 'body';
  const position = Number(root.dataset.index);
  const original = prose ? data.body[position] : data[key];
  let initial;
  const instance = mountRichTextEditor(root, {
    label: prose ? 'Post text ' + (position + 1) : key === 'bio' ? 'Bio' : key === 'description' ? 'Installation description' : 'Artist Statement',
    value: prose ? original : '',
    onChange({ html, markdown }) {
      if (initial === undefined) return;
      if (prose) {
        data.body[position] = html === initial ? original : markdown;
        state();
        return;
      }
      if (html === initial) {
        if (original === undefined) delete data[key];
        else data[key] = original;
      } else data[key] = html;
      state();
    }
  });
  const text = original || '';
  if (!prose) instance.setHtml(/<[a-z]+[\s>]/i.test(text) ? sanitizeClipboardHtml(text) : esc(text).replaceAll('\n','<br>'));
  initial = instance.getHtml();
  const commands = { bold: '<b>B</b>', italic: '<i>I</i>', createLink: icon('M10 14l4-4M8 10l-2 2a4 4 0 0 0 6 6l2-2M16 14l2-2a4 4 0 0 0-6-6l-2 2') };
  for (const btn of root.querySelectorAll('button')) {
    const cmd = btn.dataset.editorAction;
    if (!(cmd in commands)) { btn.hidden = true; continue; }
    btn.title = btn.textContent;
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = commands[cmd];
  }
  // Keep roving tab focus within the commands supported by these HTML fields.
  root.addEventListener('keydown', event => {
    const controls = [...root.querySelectorAll('button:not([hidden])')];
    const idx = controls.indexOf(event.target);
    if (idx < 0) return;
    const next = { ArrowLeft: idx - 1, ArrowRight: idx + 1, Home: 0, End: controls.length - 1 }[event.key];
    if (next === undefined) return;
    event.stopPropagation();
    event.preventDefault();
    const active = controls[(next + controls.length) % controls.length];
    for (const control of controls) control.tabIndex = control === active ? 0 : -1;
    active.focus();
  }, true);
  instance.editor.addEventListener('drop', event => event.preventDefault());
}

function state() {
  if (!current) return;
  const dirty = changed();
  $('#status').textContent = current.stale ? 'Source changed' : dirty ? 'Unsaved changes' : current.draft ? 'Draft saved' : current.sha ? 'Published' : 'New';
  $('[data-action=save]').disabled = !dirty || current.stale;
  const revert = $('[data-action=revert]');
  revert.hidden = !dirty;
  try {
    if (hosted) return;
    if (dirty) sessionStorage.setItem(current.id, JSON.stringify({ values, sha: current.sha, revision: current.revision }));
    else sessionStorage.removeItem(current.id);
  } catch { /* The private draft store works without session storage. */ }
}
function edit() {
  const isFilm = kind === 'films', installation = kind === 'installations', post = kind === 'posts';
  const images = fields().filter(f => f.type === 'image' && !f.options.multiple).map(f => field(f.name)).join('');
  const detail = installation ? ['title','description'] : post ? ['title','description','date','tags','navlogo'] :
    isFilm ? ['title','artistStatement','youtubeId'] : ['name','url','tier','year'];
  const gallery = installation ? `<section class="panel"><h2>Gallery</h2>
    ${(values.galleryImages || []).map((path, i) => `<div class="inline gallery"><img src="${src(path)}" alt="Image ${i + 1}">
      ${i ? button('earlier:' + i,'↑','quiet','Move image '+ (i+1) +' earlier') : ''}
      ${button('unpick:' + i, 'Remove', 'quiet', 'Remove image '+(i+1))}</div>`).join('')}
    ${button('pick:galleryImages', 'Add image', 'secondary')}</section>` : '';
  const screenings = installation ? `<section class="panel"><h2>Screenings</h2>${field('showAllFilms')}
    <div class="film-list" ${values.showAllFilms ? 'hidden' : ''}><label class="field">Filter films<input type="search" data-filter></label>
    <div class="screenings">${collection('films').filter(i => i.sha).map(i => i.data.title).sort().map(t =>
    `<label class="toggle"><input type="checkbox" name="filmsScreened" value="${esc(t)}" ${values.filmsScreened?.includes(t) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</div></div></section>` : '';
  const article = post ? `<section class="panel"><h2>Post text</h2><p>Galleries and embedded code stay in place. ${hosted ? 'Preview shows the editable text.' : 'Preview the page to see the complete layout.'}</p>
    ${values.body.map((_, i) => `<div class="rich prose" data-rich="body" data-index="${i}"></div>`).join('')}</section>` : '';
  app.innerHTML = `<a class="back" href="#${kind}">${back} All ${kind}</a>
    <div class="heading edit">
      <div><span class="eyebrow">${names[kind]} / <span id="status"></span></span>
        <h1>${esc(title(getValues(current)))}</h1></div>
      <div class="inline actions">${button('revert', 'Undo edits', 'quiet')}
      ${button('preview', eye + ' Preview', 'secondary')}${button('save', 'Save draft', 'primary')}</div>
    </div>
    ${current.stale ? `<p class="warning">The source changed since this draft was saved. ${button('compare', 'Compare versions')}</p>` : ''}
    <form id="editor" class="columns ${kind}">
      <div class="stack">
        <section class="panel"><h2>${names[kind]} details</h2>
          ${detail.map(key => field(key)).join('')}</section>
        ${article}${screenings}${gallery}
        ${isFilm || installation ? `<section class="panel"><div class="subhead"><h2>Filmmakers</h2>${button('add', plus + ' Add', 'secondary', 'Add filmmaker')}</div>
          ${authors()}</section>` : ''}
      </div>
      <aside class="stack">
        <section class="panel"><h2>${kind === 'sponsors' ? 'Sponsor artwork' : 'Artwork'}</h2>${images}</section>
        ${isFilm || installation ? `<section class="panel"><h2>Festival</h2>${field('year')}${field('backgroundcolor')}${field('navlogo')}</section>` : ''}
        <section class="panel notes"><h2>${hosted ? 'Publication' : 'Local review'}</h2>
          <p>${hosted ? 'Save a private draft. Review it before publishing to the festival website.' : 'Drafts and test publications stay on this computer.'}</p>
          ${current.error ? '<p role="alert">Publication stopped. Review the source and media before trying again.</p>' : ''}
          ${current.draft ? button('discard', 'Discard draft', 'secondary') :
            current.canRestore ? button('restore', 'Restore previous version', 'secondary') : ''}</section>
      </aside>
    </form>`;
  for (const root of app.querySelectorAll('[data-rich]')) richText(root);
  const video = $('[name=youtubeId]');
  if (video) {
    const refresh = () => syncVideoField(video, $('[data-video]'), 'youtube', 'Use a YouTube link or an 11-character ID.');
    refresh();
    video.oninput = refresh;
  }
  if (current.pending) {
    $('#editor').inert = true;
    $('.actions').innerHTML = '<p role="status">Publishing · reload to check progress</p>';
    return;
  }
  $('#editor').onsubmit = event => event.preventDefault();
  $('#editor').oninput = ({ target }) => {
    if (target.hasAttribute('data-filter')) {
      const term = target.value.trim().toLowerCase();
      for (const box of app.querySelectorAll('[name=filmsScreened]')) {
        box.closest('label').hidden = !box.checked && !box.value.toLowerCase().includes(term);
      }
      return;
    }
    const key = target.name || target.dataset.custom;
    if (target.type === 'color') {
      const hex = $('[data-custom=backgroundcolor]');
      hex.value = target.value.slice(1);
      hex.dispatchEvent(new Event('input',{bubbles:true}));
      return;
    }
    if (!key) return;
    const data = owner(target);
    if (key === 'showAllFilms') {
      data[key] = target.checked;
      $('.film-list').hidden = target.checked;
    } else if (key === 'filmsScreened') {
      data[key] = (data[key] || []).filter(t => t !== target.value);
      if (target.checked) data[key].push(target.value);
    } else if (key === 'year') {
      data.year = Array.from(app.querySelectorAll('[name=year]:checked'), input => input.value);
    } else if (key === 'date') {
      const stamp = target.value.replace('T',' ');
      data.date = stamp.length === 16 ? stamp + ':00' : stamp;
    } else if (target.matches('select') && target.closest('.field').querySelector('[data-custom]')) {
      const input = target.closest('.field').querySelector('[data-custom]');
      const custom = target.value === '__other__';
      input.closest('.custom-value').hidden = input.disabled = !custom;
      input.required = custom;
      data[key] = custom ? input.value : target.value;
      if (custom) input.focus();
    } else {
      if (target.dataset.custom === 'backgroundcolor' && target.validity.valid) $('[type=color]').value = '#'+target.value;
      const row = target.closest('[data-author]');
      const base = row ? getValues(current).authors?.[Number(row.dataset.author)] : getValues(current);
      if (!target.value && base?.[key] == null) {
        if (base?.[key] === null) data[key] = null;
        else delete data[key];
      } else data[key] = target.value;
    }
    state();
  };
  state();
}

function openDialog(title, content, css = '') {
  modal.className = css;
  modal.innerHTML = `<div class="subhead"><h2 id="modal-title">${esc(title)}</h2>${button('close', close, 'quiet', 'Close')}</div>${content}`;
  if (!modal.open) modal.showModal();
}
function pick(key) {
  folder = fields().find(f => f.name === key).options.path;
  const paths = catalog.media.filter(path => path.startsWith('/img/' + folder + '/'));
  if (typeof values[key] === 'string' && values[key] && !paths.includes(values[key])) paths.unshift(values[key]);
  openDialog('Choose an image', `<div class="subhead"><p>PNG, JPG or WebP · up to 8 MB</p>
    <label class="button secondary">Upload<input type="file" class="visually-hidden" accept="image/jpeg,image/png,image/webp"></label></div>
    <div class="choices ${kind}">${paths.map((path, i) => `<button data-action="use:${i}" class="image">
      <img loading="lazy" src="${src(path)}" alt="${esc(path.split('/').pop())}"></button>`).join('')}</div>`);
  const select = path => {
    if (key === 'galleryImages') values[key] = [...new Set([...(values[key] || []), path])];
    else values[key] = path;
    modal.close();
    edit();
    $('[data-action="pick:'+key+'"]')?.focus();
  };
  modal.onclick = event => {
    const action = event.target.closest('button')?.dataset.action;
    if (action?.startsWith('use:')) select(paths[Number(action.slice(4))]);
  };
  modal.querySelector('input').onchange = event => task(async () => {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) throw new Error('Choose a file under 8 MB.');
    const { image } = await api('upload', file);
    if (!catalog.media.includes(image)) catalog.media.unshift(image);
    select(image);
  });
}
function comparison(old, next, label = hosted ? 'Published source' : 'Local copy') {
  return `<div class="comparison">${[old, next].map((data, i) =>
    `<div><h3>${i ? 'Your draft' : label}</h3><pre>${esc(typeof data === 'string' ? data : JSON.stringify(data, null, 2))}</pre></div>`).join('')}</div>`;
}
function compare() {
  const saved = current.draft?.sha === current.sha;
  const reload = saved ? button('reload', 'Load saved draft', 'secondary') : button('discard', 'Reload original', 'secondary');
  openDialog('Source changed', `<p>Review the differences. Reloading replaces your edits in this tab. Close this window to keep editing.</p>
    ${saved ? comparison(current.draft.values, values, 'Saved draft') : comparison(current.data, values)}
    <div class="inline">${reload}${button('resolve', 'Use my version as draft', 'primary')}</div>`);
}

async function save(resolve = false) {
  if (!$('#editor').reportValidity()) throw new Error('Check the required fields.');
  if (!current.sha && !current.draft) {
    const slug = cleanId(title(values));
    if (!slug || slug === 'new' || slug.length > 125) throw new Error('Choose a more specific name.');
    if (catalog.items.some(item => item.id === kind + '/' + slug)) throw new Error('This name is already in use.');
    current.id = kind + '/' + slug;
  }
  if (hosted && catalog.discarded[current.id]) current.revision = catalog.discarded[current.id];
  const result = await send(resolve ? 'resolve' : 'save', { data: values });
  current = hosted ? { ...current, ...result, stale:false, error:false } : result;
  if (location.hash !== '#' + current.id) {
    try { sessionStorage.removeItem(kind + '/new'); } catch {}
    history.replaceState(null, '', '#' + current.id);
  }
  values = structuredClone(getValues(current));
  baseline = JSON.stringify(values);
  edit();
  notify(current.draft ? (hosted ? 'Private draft saved.' : 'Draft saved on this computer.') : 'No content changes.');
}
async function preview() {
  if (current.stale) return compare();
  if (changed()) await save();
  if (!current.draft && !current.sha) throw new Error('Add content first.');
  const info = hosted ? { pages:[['Editorial preview']], original:current.data, source:values,
    ...current.draft ? await send('preview') : {} } : await send('preview');
  if (hosted && current.sha && ['films','installations'].includes(kind) && values.title !== current.data.title) {
    info.warning = 'Changing the public title needs a redirect and reference review. Keep the current title to publish.';
  }
  const changes = fields().filter(f => JSON.stringify(current.data[f.name]) !== JSON.stringify(values[f.name]));
  openDialog(title(values), `<div class="preview-bar">
      <select aria-label="Preview page" id="view">${info.pages.map(([label], i) => option(String(i), label)).join('')}</select>
      ${button('size', 'Phone view', 'secondary')}
      ${changes.length ? button('diff', 'Review changes (' + changes.length + ')', 'secondary') : ''}
      ${current.draft && !info.warning ? button('publish', hosted ? 'Publish' : 'Publish locally', 'primary') : ''}</div>
      ${info.warning ? `<p class="warning">${esc(info.warning)}</p>` : ''}
      <div id="diff" hidden><p>Changed fields · ${changes.map(f => esc(f.label)).join(', ')}</p>${comparison(info.original, info.source)}</div>
      <div class="stage"><iframe title="Rendered festival page" sandbox="allow-scripts"></iframe></div>`, 'preview');
  modal.dataset.key = info.key;
  const view = $('#view');
  if (hosted) {
    const frame = $('iframe');
    frame.setAttribute('sandbox','');
    const image = values.image || values.heroImage || values.logo;
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><style>body{max-width:780px;margin:auto;padding:32px;color:#211c1c;background:#f4f3ef;font:18px/1.5 system-ui;overflow-wrap:anywhere}img{max-width:100%;max-height:400px;display:block;margin:auto}small{font:13px monospace}h1{line-height:1.1}</style>
      <small>Editorial preview · Final layout and embeds are checked during publication.</small>
      <h1>${esc(title(values))}</h1>${image ? `<img src="${src(image)}" alt="">` : ''}
      <p>${esc(values.tier || values.date || values.year?.join(' · '))}</p>
      ${sanitizeClipboardHtml(values.artistStatement || values.description || '')}
      ${(values.authors || []).map(a => `<h3>${esc(a.name)}</h3>${sanitizeClipboardHtml(a.bio || '')}`).join('')}
      ${(values.body || []).map(line => sanitizeClipboardHtml(markdownToEditorHtml(line))).join('')}
      <p>${esc(values.showAllFilms ? 'All selected films' : values.filmsScreened?.join(' · '))}</p>
      ${(values.galleryImages || []).map(path => `<img src="${src(path)}" alt="">`).join('')}`;
    return;
  }
  view.onchange = () => $('iframe').src = 'view/' + info.key + '/' + view.value;
  view.onchange();
}

async function dispatch(action, value) {
  const i = Number(value);
  switch (action) {
    case 'close': return modal.close();
    case 'pick': return pick(value);
    case 'unpick': values.galleryImages.splice(i, 1); break;
    case 'earlier': values.galleryImages.splice(i - 1, 0, values.galleryImages.splice(i, 1)[0]); break;
    case 'remove': values[value] = ''; break;
    case 'add': (values.authors ||= []).push({ name: '' }); break;
    case 'delete':
      if (!confirm('Remove this filmmaker from the draft?')) return;
      values.authors.splice(i, 1);
      break;
    case 'up': case 'down': {
      const list = values.authors;
      list.splice(i + (action === 'up' ? -1 : 1), 0, list.splice(i, 1)[0]);
      break;
    }
    case 'revert': values = JSON.parse(baseline); break;
    case 'save': return save();
    case 'compare': return compare();
    case 'resolve': modal.close(); return save(true);
    case 'preview': return preview();
    case 'reload':
      modal.close();
      reset();
      return load();
    case 'discard':
      if (!confirm('Discard this draft and reload the published version?')) return;
      await send('discard');
      modal.close();
      reset();
      if (!current.sha) history.replaceState(null, '', '#' + kind);
      return load();
    case 'restore':
      if (!guard.confirmTransition(message)) return;
      await send('restore');
      reset();
      return load();
    case 'size':
      $('[data-action=size]').textContent = $('.stage').classList.toggle('phone') ? 'Desktop view' : 'Phone view';
      return;
    case 'diff':
      $('#diff').hidden = !$('#diff').hidden;
      $('.stage').hidden = !$('#diff').hidden;
      $('[data-action=diff]').textContent = $('#diff').hidden ? 'Review changes' : 'Show page';
      return;
    case 'publish':
      if (!confirm(hosted ? 'Publish this reviewed draft to the festival website and public repository?' : 'Commit this reviewed draft to the isolated local copy? The live website will not change.')) return;
      current = await send('publish', { key: modal.dataset.key });
      modal.close();
      notify(hosted ? 'Queued for publication. You can close this page.' : 'Published locally · ' + current.commit);
      reset();
      return load();
    default: return;
  }
  edit();
  if (action === 'remove') $('[data-action="pick:'+value+'"]')?.focus();
  if (action === 'earlier' || action === 'unpick') {
    const at = action === 'earlier' ? i-1 : Math.min(i,values.galleryImages.length-1);
    ($('[data-action="unpick:'+at+'"]') || $('[data-action="pick:galleryImages"]'))?.focus();
  }
  if (['up','down','delete'].includes(action)) {
    const at = action === 'delete' ? Math.min(i,values.authors.length-1) : i+(action === 'up' ? -1 : 1);
    ($('[data-author="'+at+'"] input') || $('[data-action=add]'))?.focus();
  }
  if (action === 'add') app.querySelector('[data-author]:last-child input')?.focus();
}

function reset() {
  baseline = undefined;
  values = undefined;
  try { sessionStorage.removeItem(current.id); } catch {}
}
async function load() {
  const [type, slug] = location.hash.slice(1).split('/');
  kind = Object.hasOwn(names, type) ? type : 'films';
  catalog = await (hosted ? liveCatalog() : api('catalog'));
  current = null;
  values = baseline = undefined;
  if (!slug) library();
  else {
    const id = kind + '/' + slug;
    current = catalog.items.find(item => item.id === id);
    if (!current && slug === 'new') {
      const data = Object.fromEntries(fields().filter(f => f.default !== undefined).map(f => [f.name, f.default]));
      if (kind === 'posts') data.body = [''];
      if (kind === 'films' || kind === 'installations') data.authors = [{ name: '' }];
      current = { id, data, sha: null, revision: null };
    }
    if (!current) { location.hash = kind; return; }
    values = structuredClone(getValues(current));
    baseline = JSON.stringify(values);
    try {
      const recent = !hosted && JSON.parse(sessionStorage.getItem(id));
      if (recent && recent.sha === current.sha && recent.revision === current.revision) {
        values = recent.values;
        notify('Recovered unsaved edits from this tab.');
      }
    } catch {}
    edit();
  }
  document.title = (current ? title(values) : labels[kind]) + ' · Fronteras';
  scrollTo(0, 0);
}
async function task(fn) {
  if (busy) return;
  busy = true;
  app.inert = true;
  const wait = setTimeout(() => notify('Preparing review…'), 360);
  try { await fn(); }
  catch (error) {
    modal.close();
    if (error.status === 409 && current) {
      const latest = (await (hosted ? liveCatalog() : api('catalog'))).items.find(item => item.id === current.id);
      if (latest && (latest.sha !== current.sha || latest.revision !== current.revision)) {
        current = { ...latest, stale: true };
        edit();
        compare();
        return;
      }
    }
    notify(error.message, true);
  } finally {
    clearTimeout(wait);
    if (notice.textContent === 'Preparing review…') notice.hidden = true;
    app.inert = false;
    busy = false;
  }
}

document.addEventListener('click', event => {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action) task(() => dispatch(...action.split(':')));
});
modal.onclose = () => {
  // A conflict can open a comparison before the preview's queued close event.
  if (modal.open) return;
  modal.onclick = null;
  modal.replaceChildren();
};
window.onhashchange = event => {
  if (busy || !guard.confirmTransition(message)) return history.replaceState(null, '', event.oldURL);
  if (changed()) reset();
  task(load);
};
task(load);
