import { createOutboxJobId, outboxRetryDelayMs } from '@dustwave/worker-core/outbox';
import { classifyResendFailure } from '@dustwave/worker-core/resend';
import { renderNoticeHtml } from '@dustwave/worker-core/email-notice';
import { prepareResendEmail } from '@dustwave/worker-core/email';
import { readBoundedJson } from '@dustwave/worker-core/response-body';
import { project, withRecipients } from './model.js';
import { local, requireCondition } from './access.js';

const brand = {
  name: 'Fronteras', display: 'italic', canvas: '#f7f7f7',
  surface: '#191917', ink: '#ffffff', accent: '#39ff14'
};

export function configured(env) {
  return Boolean(env.FORM_FROM);
}

export async function notices(env, entry, form, values, now) {
  if (!form.recipients.length) return [];
  requireCondition(configured(env), 'mail_unavailable', 503);
  const detail = project(form).fields
    .filter(field => form.include.includes(field.id) && values[field.id])
    .map(field => ({ label: field.label, value: values[field.id] }));
  const href = env.SITE_BASE + '/admin/forms/';
  const html = renderNoticeHtml(brand, { heading: 'Sponsorship inquiry', blocks: [
    ...detail, { label: 'Reference', value: entry },
    { label: 'Open sponsor inbox', href }
  ] });
  const text = ['New sponsorship inquiry. Reference ' + entry,
    ...detail.map(field => field.label + '\n' + field.value), href].join('\n\n');
  const message = prepareResendEmail({
    from: env.FORM_FROM, subject: 'Fronteras sponsorship inquiry', text, html
  }, { replyTo: values.email });
  return Promise.all(form.recipients.map(async recipient => {
    const id = await createOutboxJobId({ kind: 'sponsor-notice', dedupeKey: entry + '/' + recipient });
    return env.FORMS_DB.prepare(`INSERT INTO sponsor_mail(id,entry,recipient,payload,due)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sponsor_entries WHERE id=?)`)
      .bind(id, entry, recipient, JSON.stringify({ ...message, to: [recipient] }), now, entry);
  }));
}

// Lease each attempt. Always reuse the original body and provider key, including after timeouts.
export async function dispatch(env, send = fetch) {
  if (local(env) || env.FORM_EMAILS_ENABLED !== 'true' || !env.RESEND_API_KEY) return;
  const db = env.FORMS_DB;
  for (let i = 0; i < 5; i++) {
    const now = Date.now(), lease = crypto.randomUUID();
    const job = await db.prepare(`UPDATE sponsor_mail SET lease=?, state='sending', due=?,
      attempts=attempts+1, first_attempt=coalesce(first_attempt,?)
      WHERE id=(SELECT id FROM sponsor_mail WHERE state IN ('pending','sending') AND due<=? ORDER BY due LIMIT 1)
      RETURNING *`).bind(lease, now + 60000, now, now).first();
    if (!job) return;
    const finish = (state, due = 0, provider = null) => db.prepare(`UPDATE sponsor_mail SET
      state=?,due=?,provider_id=?,lease=NULL WHERE id=? AND lease=?`).bind(state,due,provider,job.id,lease).run();
    const active = await db.prepare(`SELECT v.definition FROM sponsor_entries e, sponsor_form f
      JOIN sponsor_versions v ON v.version=f.live WHERE e.id=? AND e.expires>?`).bind(job.entry,now).first();
    const current = active && withRecipients(JSON.parse(active.definition),env);
    if (!configured(env) || !current?.recipients.includes(job.recipient)) {
      await finish('cancelled');
      continue;
    }
    if (now - job.first_attempt >= 23 * 3600000 || job.attempts > 8) {
      await finish('uncertain');
      continue;
    }
    const response = await send('https://api.resend.com/emails', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      body: job.payload, headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json', 'Idempotency-Key': job.id }
    }).catch(() => null);
    const result = response && await readBoundedJson(response, 16384).catch(() => null);
    if (response?.ok && typeof result?.id === 'string' && result.id) {
      await finish('accepted', 0, result.id);
      continue;
    }
    const error = !response || response.ok ? { retryable:true, ambiguous:true } :
      classifyResendFailure(response.status, {retryAfter: response.headers.get('Retry-After')});
    const retry = error.retryable && job.attempts < 8 && response?.status !== 409;
    await finish(retry ? 'pending' : error.ambiguous || job.attempts > 1 ? 'uncertain' : 'failed',
      now + outboxRetryDelayMs(error, job.attempts));
    if (retry) return;
  }
}
