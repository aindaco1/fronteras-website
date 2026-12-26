export function add(parent, tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

export function render(root, view, preview = false) {
  root.replaceChildren();
  const form = add(root, preview ? 'div' : 'form');
  if (!preview) form.method = 'post';
  if (view.title) add(form, 'h3', view.title);
  if (view.intro) add(form, 'p', view.intro);
  for (const field of view.fields) {
    const label = add(form, 'label', field.label + (field.required ? ' *' : ''));
    const input = add(label, field.type === 'textarea' ? 'textarea' : 'input');
    if (field.type !== 'textarea') input.type = field.type;
    input.name = field.id;
    input.autocomplete = field.autocomplete;
    input.maxLength = field.max;
    input.required = field.required;
    input.placeholder = field.placeholder;
    input.disabled = preview;
    if (field.help) {
      const help = add(form, 'p', field.help);
      help.id = field.id + '-help';
      input.setAttribute('aria-describedby', help.id);
    }
  }
  add(form, 'p', view.privacy);
  const challenge = add(form, 'div');
  challenge.className = 'sponsor-verification';
  const submit = add(form, 'button', view.submit);
  submit.type = preview ? 'button' : 'submit';
  submit.disabled = true;
  submit.className = 'sponsor-primary';
  return { form, challenge, submit };
}
