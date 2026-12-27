import { mountAccessibleTabs } from '/admin/forms/content/tabs.js';
import { mountUnsavedChangesGuard } from '/admin/forms/content/unsaved-changes.js';
import { add, render } from './sponsor-fields.js';
import { createEmailList } from './email-list.js';
import { localizeForm, maxFields, recipientAddress, recipientLimit } from './contract.js';

const root = document.querySelector('[data-workspace]');
const find = selector => root.querySelector(selector);
const status = document.querySelector('.sponsor-admin [role=status]');
const endpoint = '/api/forms/admin';
let dirty = false;
mountUnsavedChangesGuard({ hasUnsavedChanges: () => dirty });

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
function buttonFor(parent, text, task, style = '') {
  const button = add(parent, 'button', text);
  button.type = 'button';
  button.className = style;
  button.onclick = task;
  return button;
}

function action(parent, text, task, style) {
  const button = buttonFor(parent, text, async () => {
    button.disabled = true;
    root.inert = true;
    try { await task(); } catch (error) { failure(error); }
    finally { root.inert = false; button.disabled = false; }
  }, style);
  return button;
}

async function inbox(parent, before) {
  const page = await request('/entries' + (before ? '?before=' + before : ''));
  if (!before) parent.replaceChildren();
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
  await loadEditor();
  const entries = find('[data-entries]');
  async function refresh() {
    refreshButton.disabled = true;
    entries.textContent = 'Loading inquiries…';
    try {
      await inbox(entries);
    } catch {
      entries.textContent = 'Unable to load inquiries. Refresh the inbox to try again.';
    } finally { refreshButton.disabled = false; }
  }
  const refreshButton = buttonFor(find('[data-refresh]'),'Refresh inbox',refresh);
  find('.sponsor-preview').open = !matchMedia('(max-width: 685px)').matches;

  // Existing email links use the bare path for the inbox. The Forms link opens #edit.
  const current = () => location.hash === '#edit' ? 'edit' : 'inbox';
  const tabs = mountAccessibleTabs(root, {
    initialTab: current(), storage: null,
    onSelect(name) {
      if (name !== current()) location.hash = name;
      if (name === 'inbox' && !entries.hasChildNodes()) refresh();
    }
  });
  window.addEventListener('hashchange', () => tabs.select(current()));
  root.hidden = false;
}

async function loadEditor() {
  const state = await request();
  const draft = state.draft;
  // Email inclusion is a set. Rechecking a field may change its position only.
  const snapshot = () => JSON.stringify({...draft, include:[...draft.include].sort()});
  const baseline = snapshot();
  const summary = state.live ? (state.paused ? 'Paused' : 'Published') + ' · v' + state.live : 'Unpublished';
  const bar = find('.actions');
  bar.replaceChildren();
  const editor = find('[data-details]');
  const questions = find('[data-questions]');
  const redraw = () => render(find('[data-sample]'), localizeForm(draft,'en'), true);
  function changed() {
    dirty = snapshot() !== baseline;
    saveButton.disabled = !dirty;
    status.textContent = summary + (dirty ? ' · Unsaved draft' : state.preview ? ' · No email is sent' : '');
    redraw();
  }
  function edit(parent, text, obj, prop, max) {
    const label = add(parent,'label',text);
    label.className = 'field';
    const control = add(label,max > 160 ? 'textarea' : 'input');
    if (max > 160) control.rows = max >= 400 ? 3 : 2;
    control.value = obj[prop];
    control.maxLength = max;
    control.oninput = () => { obj[prop] = control.value; changed(); };
  }
  function flag(parent, text, checked, set) {
    const label = add(parent,'label');
    label.className = 'toggle';
    const input = add(label,'input');
    input.type = 'checkbox';
    input.checked = checked;
    label.append(' ' + text);
    input.onchange = () => { set(input.checked); changed(); };
  }
  async function save(operation, restored) {
    const writing = ['publish','save'].includes(operation);
    if (writing && !restored && !recipients.validate()) return message('Check the notification addresses.');
    if (!writing && dirty) return message('Save the draft before changing availability.');
    if (operation !== 'save' && !confirm({
      publish:'Publish these fields on the sponsor page and open intake? ' + (draft.recipients.join(', ') || 'Inbox only'),
      pause:'Pause new inquiries?', resume:'Reopen the current published version?'
    }[operation])) return;
    await request('',{operation,revision:state.revision,...(writing ? {draft:restored || draft} : {})});
    await loadEditor();
    message(operation === 'save' ? 'Draft saved. The public page is unchanged.' :
      'Updated. ' + status.textContent);
  }
  if (state.live) action(bar,state.paused ? 'Resume' : 'Pause',() => save(state.paused ? 'resume' : 'pause'),'quiet');
  const saveButton = action(bar,'Save draft',() => save('save'));
  action(bar,'Publish',() => save('publish'),'primary');
  const versions = find('.versions .inline');
  versions.replaceChildren();
  find('.versions').hidden = !state.versions.length;
  if (state.versions.length) {
    const choices = add(versions,'select');
    choices.setAttribute('aria-label','Version history');
    state.versions.forEach(({ version }) => choices.add(new Option('Version ' + version,version)));
    action(versions,'Restore as draft',async () => {
      if (!confirm('Replace your current draft with the selected version?')) return;
      await save('save',await request('/versions/' + choices.value));
    });
  }
  const recipients = createEmailList(document, {
    id:'form-recipients', label:'Send submissions to', values:draft.recipients,
    hint:'Up to five recipients get the selected answers and an inbox link. Leave blank for inbox only. Replies go to the visitor.',
    error:'Enter up to five valid email addresses.', removeLabel:address=>'Remove ' + address,
    limit:recipientLimit, normalize:recipientAddress, onChange:values=>{ draft.recipients=values; changed(); }
  });
  recipients.querySelector('input').placeholder = 'Add email address';
  editor.replaceChildren(recipients);
  const details = add(editor,'div');
  details.className = 'pair';
  edit(details,'Optional heading',draft.title,'en',140);
  edit(details,'Send button',draft.submit,'en',60);
  edit(details,'Introduction',draft.intro,'en',1000);
  edit(details,'Confirmation',draft.sent,'en',1000);

  function drawQuestions() {
    questions.replaceChildren();
    draft.fields.forEach((field,index) => {
      const box = add(questions,'fieldset');
      const fixed = !field.id.startsWith('f_');
      const name = field.id[0].toUpperCase() + field.id.slice(1);
      add(box,'legend',fixed ? name + (field.required ? ' · required' : ' · optional') : 'Question ' + (index + 1));
      const row = add(box,'div');
      row.className = 'question-fields';
      edit(row,'Label',field.label,'en',140);
      edit(row,'Placeholder',field.placeholder,'en',160);
      edit(row,'Help text',field.help,'en',400);
      const options = add(box,'div');
      options.className = 'inline';
      const exclude = () => { draft.include = draft.include.filter(id => id !== field.id); };
      flag(options,'Include in email',draft.include.includes(field.id),checked => {
        if (checked) draft.include.push(field.id);
        else exclude();
      });
      if (!fixed) {
        flag(options,'Required',field.required,checked => { field.required = checked; });
        const remove = buttonFor(options,'Remove field',() => {
          exclude();
          draft.fields.splice(index,1);
          drawQuestions();
          changed();
          questions.querySelector('.add-question').focus();
        },'quiet');
        remove.setAttribute('aria-label','Remove question ' + (index + 1));
      }
    });
    const buttons = add(questions,'div');
    buttons.className = 'inline';
    for (const [type,title,max] of [['text','Add question',500],['textarea','Add long answer',5000]]) {
      const button = buttonFor(buttons,title,() => {
        draft.fields.push({id:'f_' + crypto.randomUUID(),type,required:false,max,autocomplete:'off',
          label:{en:''},help:{en:''},placeholder:{en:''}});
        drawQuestions();
        changed();
        questions.querySelector('fieldset:last-of-type input').focus();
      },'add-question');
      button.disabled = draft.fields.length >= maxFields;
    }
  }
  drawQuestions();
  changed();
}

dashboard().catch(error => {
  if (location.hostname === '127.0.0.1' && error.message === 'unauthorized') {
    status.textContent = 'Temporary festival inbox. Use sample data only.';
    const open = action(root.parentElement,'Open local admin',async () => {
      await request('/review',{});
      await dashboard();
      open.remove();
    },'primary');
  } else failure(error);
});
