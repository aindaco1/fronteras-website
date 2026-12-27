import { add, render } from './sponsor-fields.js';
import { createEmailList } from './email-list.js';
import { localizeForm, maxFields, recipientAddress, recipientLimit } from './contract.js';

const root = document.querySelector('[data-workspace]');
const status = document.querySelector('.sponsor-admin [role=status]');
const endpoint = '/api/forms/admin';
let dirty = false;

async function request(path = '', body) {
  const response = await fetch(path === '/review' ? '/api/forms/review' : endpoint + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
    ...(body ? { headers: { 'Content-Type': 'application/json','x-dustwave-csrf': document.querySelector('meta[name=csrf]')?.content||'' }, body: JSON.stringify(body) } : {})
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || 'unavailable');
  }
  return response.json();
}

function message(text) {
  status.textContent = text;
  status.focus();
}
function failure(error) {
  const messages = {
    unauthorized: 'Sign in with an authorized festival account.',
    form_changed: 'Someone else edited this form. Copy your changes and reload before publishing.',
    invalid_form: 'Check the field labels, button and confirmation text.',
    mail_unavailable: 'Configure a festival sender before enabling notices.'
  };
  message(messages[error.message] || 'Unable to confirm the change. Reload to check the saved version.');
}
function action(parent, text, task) {
  const button = add(parent, 'button', text);
  button.type = 'button';
  if (text === 'Publish' || text === 'Open local admin') button.className = 'primary';
  button.onclick = async () => {
    root.inert = true;
    try { await task(); } catch (error) { failure(error); }
    finally { root.inert = false; }
  };
  return button;
}

async function inbox(parent, before) {
  const page = await request('/entries' + (before ? '?before=' + before : ''));
  if (!page.entries.length && !before) add(parent,'p','No inquiries yet.');
  for (const entry of page.entries) {
    const card = add(parent, 'details');
    const label = new Date(entry.created).toLocaleString() + ' · v' + entry.version + ' · ' + (entry.state || 'Inbox only');
    add(card, 'summary', label);
    card.ontoggle = async () => {
      if (!card.open || card.querySelector('dl')) return;
      try {
        const { fields, answers, mail } = await request('/entries/' + entry.id);
        const list = add(card, 'dl');
        for (const field of fields) {
          add(list, 'dt', field.label);
          add(list, 'dd', answers[field.id] || '—');
        }
        for (const job of mail) add(card,'p',job.recipient + ' · ' + job.state);
        add(card, 'small', 'Reference ' + entry.id);
      } catch { message('Unable to open this inquiry. Check your access or refresh the inbox.'); }
    };
  }
  if (page.next) {
    const more = action(parent,'Earlier inquiries',async () => {
      await inbox(parent,page.next);
      more.remove();
    });
  }
}

async function dashboard() {
  const state = await request();
  let draft = state.draft;
  dirty = false;
  root.replaceChildren();
  const summary = state.live ? (state.paused ? 'Paused' : 'Published') + ' · v' + state.live : 'Unpublished';
  status.textContent = summary + (state.preview ? ' · Local review only. No email is sent.' : '');
  const inboxPane = add(root,'section');
  inboxPane.className='panel';
  const inboxHeading=add(inboxPane,'div');
  inboxHeading.className='subhead';
  add(inboxHeading,'h2','Inbox');
  add(inboxPane,'p','Responses expire after 90 days.');
  const entries = add(inboxPane,'div');
  const refresh = () => { entries.replaceChildren(); return inbox(entries); };
  action(inboxHeading,'Refresh inbox',refresh);
  await refresh();

  const section = add(root,'section');
  section.className='panel';
  const heading = add(section,'div');
  heading.className='subhead';
  add(heading,'h2','Edit form');
  const bar = add(heading,'div');
  bar.className='inline';
  const columns = add(section,'div');
  columns.className = 'sponsor-columns';
  const editor = add(columns,'div');
  const preview = add(columns,'aside');
  preview.className = 'sponsor-preview';
  add(preview,'h3','Preview');
  const sample = add(preview,'div');
  const redraw = () => render(sample, localizeForm(draft,'en'), true);
  function changed() {
    dirty = true;
    status.textContent = summary + ' · Unsaved draft';
    redraw();
  }
  function edit(parent, text, obj, prop, max) {
    const label = add(parent,'label',text);
    const control = add(label,max > 160 ? 'textarea' : 'input');
    control.value = obj[prop];
    control.maxLength = max;
    control.oninput = () => { obj[prop] = control.value; changed(); };
  }
  function flag(parent, text, checked, set) {
    const label = add(parent,'label');
    const input = add(label,'input');
    input.type = 'checkbox';
    input.checked = checked;
    label.append(' ' + text);
    input.onchange = () => { set(input.checked); changed(); };
  }
  async function save(operation) {
    const writing = ['publish','save'].includes(operation);
    if (writing && !editor.querySelector('.admin-email-list').validate()) return message('Check the notification addresses.');
    if (!writing && dirty) return message('Save the draft before changing availability.');
    if (operation !== 'save' && !confirm({
      publish:'Publish these fields on the sponsor page and open intake? ' + (draft.recipients.join(', ') || 'Inbox only'),
      pause:'Pause new inquiries?', resume:'Reopen the current published version?'
    }[operation])) return;
    await request('',{operation,revision:state.revision,...(writing ? {draft} : {})});
    await dashboard();
    message(operation === 'save' ? 'Draft saved. The public page is unchanged.' :
      'Updated. ' + status.textContent);
  }
  action(bar,'Save draft',() => save('save'));
  action(bar,'Publish',() => save('publish'));
  if (state.live) action(bar,state.paused ? 'Resume' : 'Pause',() => save(state.paused ? 'resume' : 'pause'));
  if (state.versions.length) {
    const choices = add(bar,'select');
    choices.setAttribute('aria-label','Version history');
    state.versions.forEach(({ version }) => choices.add(new Option('Version ' + version,version)));
    action(bar,'Restore as draft',async () => {
      if (!confirm('Replace your current draft with the selected version?')) return;
      draft = await request('/versions/' + choices.value);
      drawEditor();
      await save('save');
    });
  }
  function drawEditor() {
    editor.replaceChildren(createEmailList(document, {
      id:'form-recipients', label:'Send submissions to', values:draft.recipients,
      hint:'Enter up to five addresses. Each gets the selected answers and a protected inbox link. Replies go to the visitor. Leave empty for inbox only.',
      error:'Enter up to five valid email addresses.', removeLabel:address=>'Remove ' + address,
      limit:recipientLimit, normalize:recipientAddress, onChange:values=>{ draft.recipients=values; changed(); }
    }));
    edit(editor,'Optional heading',draft.title,'en',140);
    edit(editor,'Introduction',draft.intro,'en',1000);
    draft.fields.forEach((field,index) => {
      const box = add(editor,'fieldset');
      const fixed = !field.id.startsWith('f_');
      add(box,'legend',fixed ? field.id + (field.required ? ' · required' : ' · optional') : 'Question ' + (index + 1));
      edit(box,'Label',field.label,'en',140);
      edit(box,'Placeholder',field.placeholder,'en',160);
      edit(box,'Help text',field.help,'en',400);
      const exclude = () => { draft.include = draft.include.filter(id => id !== field.id); };
      flag(box,'Include in email',draft.include.includes(field.id),checked => {
        if (checked) draft.include.push(field.id);
        else exclude();
      });
      if (!fixed) {
        flag(box,'Required',field.required,checked => { field.required = checked; });
        action(box,'Remove field',() => { exclude(); draft.fields.splice(index,1); drawEditor(); changed(); });
      }
    });
    for (const [type,title,max] of [['text','Add question',500],['textarea','Add long answer',5000]]) {
      action(editor,title,() => {
        draft.fields.push({id:'f_' + crypto.randomUUID(),type,required:false,max,autocomplete:'off',
          label:{en:''},help:{en:''},placeholder:{en:''}});
        drawEditor();changed();
        editor.querySelector('fieldset:last-of-type input').focus();
      }).disabled = draft.fields.length >= maxFields;
    }
    edit(editor,'Send button',draft.submit,'en',60);
    edit(editor,'Confirmation',draft.sent,'en',1000);
    redraw();
  }
  drawEditor();
}

window.addEventListener('beforeunload', event => {
  if (dirty) { event.preventDefault(); event.returnValue = ''; }
});
dashboard().catch(error => {
  if (location.hostname === '127.0.0.1' && error.message === 'unauthorized') {
    status.textContent = 'Temporary festival inbox. Use sample data only.';
    action(root,'Open local admin',async () => { await request('/review',{});await dashboard(); });
  } else failure(error);
});
