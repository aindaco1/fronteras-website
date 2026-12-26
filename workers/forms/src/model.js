import { definitionIssues, localizeForm, normalizeRecipients } from '../../../shared/dust-wave-platform/packages/form-core/src/contract.js';
import { admins } from './access.js';

const fixed = ['name', 'email', 'message'];
const en = value => ({ en: value });

export function field(type, id, label, placeholder = '') {
  return { id, type, label: en(label), help: en(''), placeholder: en(placeholder),
    max: { text: 500, email: 254, textarea: 5000 }[type],
    required: id === 'name' || id === 'email', autocomplete: ['name', 'email'].includes(id) ? id : 'off' };
}

export function starter() {
  return {
    name: 'Sponsorship', schema: 1, title: en(''), intro: en(''), privacy: en('We keep inquiries for 90 days.'),
    submit: en('Send'), sent: en('Thank you for your interest in sponsoring Fronteras. We’ll be in touch.'),
    fields: [
      field('text', 'name', 'Name', "You or your company's full name ..."),
      field('email', 'email', 'Email', 'Your email address ...'),
      field('textarea', 'message', 'Message!', 'Your message ...')
    ],
    replyTo: 'email', recipients: ['alonso@dustwave.xyz'], include: []
  };
}

// Translate the original opt-in without changing any historical versions.
export function withRecipients(draft, env) {
  if (!draft || typeof draft !== 'object') return null;
  const { notify, ...form } = draft;
  if (notify !== undefined) {
    if (typeof notify !== 'boolean' || !Array.isArray(form.recipients) || form.recipients.length) return null;
    // Legacy notices were approved only for the configured festival admin.
    form.recipients = notify && admins(env).includes(env.FORM_TO) ? [env.FORM_TO] : [];
  }
  const recipients = normalizeRecipients(form.recipients);
  return recipients && { ...form, recipients };
}

export function valid(draft, publishing) {
  if (definitionIssues(draft, { languages: ['en'], allowedIds: fixed, publishing }).length) return false;
  const defaults = starter();
  return draft.schema === 1 && draft.replyTo === 'email' &&
    !draft.include.length && draft.privacy.en === defaults.privacy.en &&
    defaults.fields.every(base => draft.fields.some(f =>
      f.id === base.id && f.type === base.type && f.required === base.required));
}

export const project = draft => localizeForm(draft, 'en');
