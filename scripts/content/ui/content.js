import { mountRichTextEditor } from './editor.js';
import { escapeEditorHtml as esc } from './editor-codec.js';
import { mountUnsavedChangesGuard } from './unsaved-changes.js';

const $ = selector => document.querySelector(selector);
const app = $('#app');
const modal = $('dialog');
const notice = $('#notice');
const names = { films: 'Film', sponsors: 'Sponsor' };
const labels = { films: 'Films', sponsors: 'Sponsors' };
const filters = { films: {}, sponsors: {} };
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
const flag = item => item.stale ? 'Conflict' : item.draft ? 'Draft' : 'Published';

function notify(text, error = false) {
  clearTimeout(timer);
  notice.textContent = text;
  notice.classList.toggle('error', error);
  notice.hidden = false;
  timer = setTimeout(() => notice.hidden = true, error ? 8500 : 3000);
}
async function api(endpoint, body) {
  const upload = body instanceof File;
  const result = await fetch(endpoint, body ? {
    method: 'POST', headers: upload ? { 'X-Collection': kind } : { 'Content-Type': 'application/json' },
    body: upload ? body : JSON.stringify(body)
  } : { cache: 'no-store' });
  const response = await result.json();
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
      <label class="search">${find}<input type="search" id="search" aria-label="Search" value="${esc(f.query)}" placeholder="Search ${kind === 'films' ? 'films or filmmakers' : 'sponsors'}"></label>
      <select id="years" aria-label="Filter by year">${option('', 'All years', f.year)}${['2025','2023'].map(y => option(y, y, f.year)).join('')}</select>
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
      return (!year || data.year.includes(year)) && text.toLowerCase().includes(q.trim().toLowerCase());
    }).sort((a, b) => {
      const x = getValues(a), y = getValues(b);
      const rank = sort === 'tier' ? tiers.indexOf(x.tier) - tiers.indexOf(y.tier) :
        sort === 'drafts' ? Number(!!b.draft) - Number(!!a.draft) : 0;
      return rank || title(x).localeCompare(title(y), 'en', { numeric: true, ignorePunctuation: true }) * (sort === 'desc' ? -1 : 1);
    });
    $('#count').textContent = items.length + ' of ' + collection(kind).length;
    $('.cards').innerHTML = items.map(item => {
      const data = getValues(item);
      const byline = data.tier || data.authors?.map(a => a.name).join(', ');
      return `<a class="card" href="#${item.id}">
        <div class="image"><img src="${esc(data.image || data.logo)}" alt="">
          ${item.draft ? `<span class="badge">${flag(item)}</span>` : ''}</div>
        <div class="info"><div class="meta"><span>${data.year.join(' · ')}</span>${arrow}</div>
        <h2>${esc(title(data))}</h2><p>${esc(byline)}</p></div></a>`;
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
    ${value ? `<img class="picked ${name}" src="${esc(value)}" alt="${label}">` : ''}
    <div class="inline">${button('pick:' + name, (value ? 'Change' : 'Choose') + ' image', 'secondary', 'Choose ' + label)}
    ${!def.required && value ? button('remove:' + name, 'Remove', 'quiet') : ''}</div></div>`;
  const control = def.type === 'select' ? `<select name="${name}">${def.options.values.map(v =>
    option(v, v[0].toUpperCase() + v.slice(1), value)).join('')}${def.options.values.includes(value) ? '' : option(value, value || 'Choose…', value)}${def.options.creatable ? option('custom', 'Custom hex color…') : ''}</select>` :
    `<input name="${name}" type="${name === 'url' ? 'url' : 'text'}" ${def.required ? 'required' : ''} value="${esc(value)}"
      ${name === 'youtubeId' ? 'placeholder="11-character ID"' : name === 'instagram' ? 'placeholder="Without @"' : ''}>`;
  return `<label class="field">${label}${control}</label>`;
}

function authors() {
  const definitions = fields().find(f => f.name === 'authors').fields;
  return (values.authors || []).map((row, i, list) => `<section data-author="${i}">
    <div class="subhead"><h3>Filmmaker ${i + 1}</h3><div class="inline">
      ${i ? button('up:' + i, '↑', 'quiet', 'Move filmmaker up') : ''}
      ${i + 1 < list.length ? button('down:' + i, '↓', 'quiet', 'Move filmmaker down') : ''}
      ${button('delete:' + i, close, 'quiet', 'Remove filmmaker')}</div></div>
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
  const original = data[key];
  let initial;
  const instance = mountRichTextEditor(root, {
    label: key === 'bio' ? 'Bio' : 'Artist Statement',
    onChange({ html }) {
      if (initial === undefined) return;
      if (html === initial) {
        if (original === undefined) delete data[key];
        else data[key] = original;
      } else data[key] = html;
      state();
    }
  });
  const text = original || '';
  instance.setHtml(/<[a-z]+[\s>]/i.test(text) ? text : esc(text).replaceAll('\n','<br>'));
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
    if (dirty) sessionStorage.setItem(current.id, JSON.stringify({ values, sha: current.sha, revision: current.revision }));
    else sessionStorage.removeItem(current.id);
  } catch { /* The private draft store works without session storage. */ }
}
function edit() {
  const isFilm = kind === 'films';
  const images = isFilm ? field('image') + field('laurelImage') : field('logo');
  app.innerHTML = `<a class="back" href="#${kind}">${back} All ${kind}</a>
    <div class="heading edit">
      <div><span class="eyebrow">${names[kind]} / <span id="status"></span></span>
        <h1>${esc(title(getValues(current)))}</h1></div>
      <div class="inline actions">${button('revert', 'Undo edits', 'quiet')}
      ${button('preview', eye + ' Preview', 'secondary')}${button('save', 'Save draft', 'primary')}</div>
    </div>
    ${current.stale ? `<p class="warning">The local copy changed since this draft was saved. ${button('compare', 'Compare versions')}</p>` : ''}
    <form id="editor" class="columns ${kind}">
      <div class="stack">
        <section class="panel"><h2>${names[kind]} details</h2>
          ${isFilm ? field('title') + field('artistStatement') + field('youtubeId') :
            field('name') + field('url') + field('tier') + field('year')}</section>
        ${isFilm ? `<section class="panel"><div class="subhead"><h2>Filmmakers</h2>${button('add', plus + ' Add', 'secondary', 'Add filmmaker')}</div>
          ${authors()}</section>` : ''}
      </div>
      <aside class="stack">
        <section class="panel"><h2>${isFilm ? 'Artwork' : 'Sponsor artwork'}</h2>${images}</section>
        ${isFilm ? `<section class="panel"><h2>Festival</h2>${field('year')}${field('backgroundcolor')}${field('navlogo')}</section>` : ''}
        <section class="panel notes"><h2>Local review</h2><p>Drafts and test publications stay on this computer.</p>
          ${current.draft ? button('discard', 'Discard draft', 'secondary') :
            current.canRestore ? button('restore', 'Restore previous version', 'secondary') : ''}</section>
      </aside>
    </form>`;
  for (const root of app.querySelectorAll('[data-rich]')) richText(root);
  $('#editor').onsubmit = event => event.preventDefault();
  $('#editor').oninput = ({ target }) => {
    const key = target.name;
    if (!key) return;
    const data = owner(target);
    if (key === 'year') {
      data.year = Array.from(app.querySelectorAll('[name=year]:checked'), input => input.value);
    } else if (key === 'backgroundcolor' && target.value === 'custom') {
      const color = prompt('Custom color (6 hex digits)', 'f5f5f5');
      if (color && /^[0-9a-f]{6}$/i.test(color)) data[key] = color;
      edit();
    } else {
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
  const paths = catalog.media.filter(path => path.startsWith('/img/' + kind + '/'));
  if (values[key] && !paths.includes(values[key])) paths.unshift(values[key]);
  openDialog('Choose an image', `<div class="subhead"><p>PNG, JPG or WebP · up to 8 MB</p>
    <label class="button secondary">Upload<input type="file" class="visually-hidden" accept="image/jpeg,image/png,image/webp"></label></div>
    <div class="choices ${kind}">${paths.map((path, i) => `<button data-action="use:${i}" class="image">
      <img src="${esc(path)}" alt="${esc(path.split('/').pop())}"></button>`).join('')}</div>`);
  const select = path => {
    values[key] = path;
    modal.close();
    edit();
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
function comparison(old, next, label = 'Local copy') {
  return `<div class="comparison">${[old, next].map((data, i) =>
    `<div><h3>${i ? 'Your draft' : label}</h3><pre>${esc(typeof data === 'string' ? data : JSON.stringify(data, null, 2))}</pre></div>`).join('')}</div>`;
}
function compare() {
  const saved = current.draft?.sha === current.sha;
  const reload = saved ? button('reload', 'Load saved draft', 'secondary') : button('discard', 'Reload local copy', 'secondary');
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
  current = await send(resolve ? 'resolve' : 'save', { data: values });
  if (location.hash !== '#' + current.id) {
    try { sessionStorage.removeItem(kind + '/new'); } catch {}
    history.replaceState(null, '', '#' + current.id);
  }
  values = structuredClone(getValues(current));
  baseline = JSON.stringify(values);
  edit();
  notify(current.draft ? 'Draft saved on this computer.' : 'No content changes.');
}
async function preview() {
  if (current.stale) return compare();
  if (changed()) await save();
  if (!current.draft && !current.sha) throw new Error('Add content first.');
  const info = await send('preview');
  const changes = fields().filter(f => JSON.stringify(current.data[f.name]) !== JSON.stringify(values[f.name]));
  openDialog(title(values), `<div class="preview-bar">
      <select aria-label="Preview page" id="view">${info.pages.map(([label], i) => option(String(i), label)).join('')}</select>
      ${button('size', 'Phone view', 'secondary')}
      ${changes.length ? button('diff', 'Review changes (' + changes.length + ')', 'secondary') : ''}
      ${current.draft && !info.warning ? button('publish', 'Publish locally', 'primary') : ''}</div>
      ${info.warning ? `<p class="warning">${esc(info.warning)}</p>` : ''}
      <div id="diff" hidden><p>Changed fields · ${changes.map(f => esc(f.label)).join(', ')}</p>${comparison(info.original, info.source)}</div>
      <div class="stage"><iframe title="Rendered festival page" sandbox="allow-scripts"></iframe></div>`, 'preview');
  modal.dataset.key = info.key;
  const view = $('#view');
  view.onchange = () => $('iframe').src = 'view/' + info.key + '/' + view.value;
  view.onchange();
}

async function dispatch(action, value) {
  const i = Number(value);
  switch (action) {
    case 'close': return modal.close();
    case 'pick': return pick(value);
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
      if (!confirm('Discard this draft and reload the local copy?')) return;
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
      if (!confirm('Commit this reviewed draft to the isolated local copy? The live website will not change.')) return;
      current = await send('publish', { key: modal.dataset.key });
      modal.close();
      notify('Published locally · ' + current.commit);
      reset();
      return load();
    default: return;
  }
  edit();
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
  catalog = await api('catalog');
  current = null;
  values = baseline = undefined;
  if (!slug) library();
  else {
    const id = kind + '/' + slug;
    current = catalog.items.find(item => item.id === id);
    if (!current && slug === 'new') {
      const data = Object.fromEntries(fields().filter(f => f.default !== undefined).map(f => [f.name, f.default]));
      if (kind === 'films') data.authors = [{ name: '' }];
      current = { id, data, sha: null, revision: null };
    }
    if (!current) { location.hash = kind; return; }
    values = structuredClone(getValues(current));
    baseline = JSON.stringify(values);
    try {
      const recent = JSON.parse(sessionStorage.getItem(id));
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
  const wait = setTimeout(() => notify('Preparing local review…'), 360);
  try { await fn(); }
  catch (error) {
    modal.close();
    if (error.status === 409 && current) {
      const latest = (await api('catalog')).items.find(item => item.id === current.id);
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
    if (notice.textContent === 'Preparing local review…') notice.hidden = true;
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
