import { account, cleanSessions, sessions } from './auth.js';
import { sha256Hex } from '@dustwave/worker-core/crypto';
import { stableOutboxStringify } from '@dustwave/worker-core/outbox';
import { verifyTurnstile } from '@dustwave/worker-core/turnstile';
import { validateAnswers } from '../../../shared/dust-wave-platform/packages/form-core/src/contract.js';
import { valid, starter, project, withRecipients } from './model.js';
import { FormError, body, authorize, requireCondition, local, limit } from './access.js';
import { configured, notices, dispatch } from './mail.js';

import { content, publications } from "./content.js";

const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: {
  'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers
} });
const action = 'sponsor';
const uuid = /^[a-f0-9-]{36}$/;
const retention = 90 * 86400000;

export async function edit(env, actor, data) {
  const db = env.FORMS_DB, { revision, operation } = data;
  const draft = withRecipients(data.draft,env);
  requireCondition(Number.isSafeInteger(revision) && ['save','publish','pause','resume'].includes(operation), 'invalid_operation');
  const publish = operation === 'publish', save = publish || operation === 'save';
  if (save) {
    requireCondition(draft && valid(draft, publish), 'invalid_form', 422);
    if (publish && draft.recipients.length) requireCondition(configured(env), 'mail_unavailable', 422);
  }
  const proof = crypto.randomUUID(), now = Date.now();
  const next = revision + 1;
  const batch = [db.prepare(`UPDATE sponsor_form SET revision=?,mutation=?,
    draft=coalesce(?,draft), live=coalesce(?,live), paused=coalesce(?,paused)
    WHERE id=1 AND revision=? AND (? OR live IS NOT NULL)`).bind(next, proof,
    save ? JSON.stringify(draft) : null, publish ? next : null,
    operation === 'save' ? null : Number(operation === 'pause'), revision, Number(save))];
  if (publish) batch.push(db.prepare(`INSERT INTO sponsor_versions(version,definition,created)
    SELECT live,draft,? FROM sponsor_form WHERE mutation=?`).bind(now,proof));
  batch.push(db.prepare(`INSERT INTO sponsor_audit(revision,actor,action,created)
    SELECT revision,?,?,? FROM sponsor_form WHERE mutation=?`).bind(actor,operation,now,proof));
  const [result] = await db.batch(batch);
  requireCondition(result.meta.changes, 'form_changed', 409);
  return json({ revision: next });
}

async function admin(request, env, url) {
  const actor = await authorize(request, env);
  const db = env.FORMS_DB;
  const path = url.pathname.slice('/api/forms/admin'.length);
  if (!path && request.method === 'POST') return edit(env, actor, await body(request, 60000));
  requireCondition(request.method === 'GET', 'method_not_allowed', 405);
  if (!path) {
    const state = await db.prepare('SELECT revision,live,draft,paused FROM sponsor_form').first();
    const versions = await db.prepare('SELECT version FROM sponsor_versions ORDER BY version DESC LIMIT 50').all();
    return json({ ...state, draft: state.draft ? withRecipients(JSON.parse(state.draft),env) : starter(), versions: versions.results,
      preview: local(env) });
  }
  if (/^\/versions\/\d+$/.test(path)) {
    const row = await db.prepare('SELECT definition FROM sponsor_versions WHERE version=?').bind(Number(path.split('/').at(-1))).first();
    requireCondition(row, 'not_found', 404);
    return json(withRecipients(JSON.parse(row.definition),env));
  }
  if (path === '/entries') {
    const before = Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
    requireCondition(Number.isSafeInteger(before), 'invalid_cursor');
    const rows = await db.prepare(`SELECT e.rowid AS cursor,e.id,e.created,e.version,
      (SELECT group_concat(DISTINCT state) FROM sponsor_mail WHERE entry=e.id) AS state
      FROM sponsor_entries e
      WHERE e.expires>? AND e.rowid<? ORDER BY e.rowid DESC LIMIT 26`).bind(Date.now(),before).all();
    return json({ entries: rows.results.slice(0,25), next: rows.results.length > 25 ? rows.results[24].cursor : null });
  }
  const id = path.slice('/entries/'.length);
  requireCondition(path.startsWith('/entries/') && uuid.test(id), 'not_found', 404);
  const row = await db.prepare(`SELECT e.answers,v.definition FROM sponsor_entries e
    JOIN sponsor_versions v ON v.version=e.version WHERE e.id=? AND e.expires>?`).bind(id,Date.now()).first();
  requireCondition(row, 'not_found', 404);
  const mail = await db.prepare('SELECT recipient,state FROM sponsor_mail WHERE entry=?').bind(id).all();
  return json({ fields: project(JSON.parse(row.definition)).fields, answers: JSON.parse(row.answers), mail:mail.results });
}

async function publicForm(request, env) {
  const db = env.FORMS_DB;
  const state = await db.prepare(`SELECT live,paused,definition FROM sponsor_form
    JOIN sponsor_versions ON version=live WHERE id=1`).first();
  requireCondition(state && !state.paused, 'closed', 410);
  const form = withRecipients(JSON.parse(state.definition),env);
  requireCondition(form, 'unavailable', 503);
  const simulate = local(env);
  requireCondition(simulate || (env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY), 'unavailable', 503);
  if (request.method === 'GET') return json({ ...project(form), action, simulate,
    siteKey: env.TURNSTILE_SITE_KEY || '', version: state.live });

  await limit(request, db);
  const data = await body(request, 32768);
  const { submissionKey, answers, version, token } = data;
  requireCondition(typeof submissionKey === 'string' && uuid.test(submissionKey) && Number.isSafeInteger(version) &&
    typeof token === 'string' && answers && !Array.isArray(answers) && typeof answers === 'object' &&
    Object.values(answers).every(value => typeof value === 'string') &&
    Object.keys(data).every(key => ['submissionKey','answers','version','token'].includes(key)), 'invalid_fields', 422);
  const hash = await sha256Hex(submissionKey);
  const fingerprint = await sha256Hex(stableOutboxStringify({version,answers}));
  async function receipt() {
    const existing = await db.prepare('SELECT id,fingerprint FROM sponsor_entries WHERE key_hash=?').bind(hash).first();
    if (!existing) return null;
    requireCondition(existing.fingerprint === fingerprint, 'key_changed', 409);
    return json({ ok: true, id: existing.id });
  }
  const previous = await receipt();
  if (previous) return previous;
  requireCondition(version === state.live, 'form_changed', 409);
  const { invalid, values } = validateAnswers(form.fields, answers);
  if (invalid.length) return json({ error: 'invalid_fields', fields: invalid }, 422);
  if (!simulate) {
    const result = await verifyTurnstile(request, env, token, {
      action, expectedHostname: new URL(env.SITE_BASE).hostname
    });
    if (!result.ok) return await receipt() || json({ error: result.code }, result.status);
  }
  const id = crypto.randomUUID(), now = Date.now();
  const batch = [db.prepare(`INSERT INTO sponsor_entries(id,version,answers,created,expires,key_hash,fingerprint,challenge)
    SELECT ?,?,?,?,?,?,?,? FROM sponsor_form WHERE live=? AND paused=0 ON CONFLICT DO NOTHING`)
    .bind(id,version,JSON.stringify(values),now,now+retention,hash,fingerprint,
      simulate ? null : await sha256Hex(token.trim()),version)];
  batch.push(...await notices(env,id,form,values,now));
  const [insert] = await db.batch(batch);
  if (!insert.meta.changes) return await receipt() || json({ error: 'form_changed' }, 409);
  return json({ ok: true, id }, 201);
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  requireCondition(url.origin === env.SITE_BASE, 'wrong_site', 403);
  if (!url.pathname.startsWith('/api/forms/')) {
    if (local(env) && env.ASSETS) return env.ASSETS.fetch(request);
    return json({ error: 'not_found' }, 404);
  }
  requireCondition(['GET','POST'].includes(request.method), 'method_not_allowed', 405);
  if (url.pathname === '/api/forms/publications') return publications(request,env,url);
  if (request.method === 'POST') requireCondition(request.headers.get('Origin') === env.SITE_BASE, 'origin', 403);
  if (url.pathname === '/api/forms/review' && local(env) && request.method === 'POST' && env.REVIEW_SESSION) {
    return json({ ok:true }, 200, {'Set-Cookie':'fronteras_review=' + env.REVIEW_SESSION +
      '; HttpOnly; SameSite=Strict; Path=/api/forms/admin'});
  }
  if (url.pathname.startsWith('/api/forms/admin/content/')) return content(request,env,url);
  if (/^\/api\/forms\/admin(?:\/|$)/.test(url.pathname)) return admin(request,env,url);
  requireCondition(url.pathname === '/api/forms/sponsor', 'not_found', 404);
  const response = await publicForm(request,env);
  if (response.status === 201) ctx?.waitUntil(dispatch(env));
  return response;
}

export async function cleanup(env, now = Date.now()) {
  const db = env.FORMS_DB;
  await db.batch([
    db.prepare('DELETE FROM sponsor_entries WHERE id IN (SELECT id FROM sponsor_entries WHERE expires<=? LIMIT 250)').bind(now),
    db.prepare('UPDATE sponsor_entries SET challenge=NULL WHERE challenge IS NOT NULL AND created<?').bind(now-600000),
    db.prepare(`DELETE FROM content_images WHERE created<? AND NOT EXISTS
      (SELECT 1 FROM content_drafts WHERE state IN ('draft','queued','failed') AND instr(data,content_images.path)>0)`)
      .bind(now-7*86400000),
    db.prepare('DELETE FROM sponsor_limits WHERE expires<=?').bind(now)
  ]);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url=new URL(request.url);
      if(!local(env) && url.origin===env.SITE_BASE){
        if(url.pathname.startsWith('/v1/admin/'))return await account(request,env,ctx);
        if(/^\/admin\/forms(?:\/|$)/.test(url.pathname)){
          if(!['GET','HEAD'].includes(request.method))return json({error:'method'},405);
          const identity=await sessions(env).authorize(request);
          if(!identity)return request.headers.get('Accept')?.includes('text/html')?
            Response.redirect(env.SITE_BASE+'/admin/',302):json({error:'unauthorized'},401);
          const asset=await fetch(new Request(url,{method:request.method,redirect:'manual'}));
          const headers=new Headers(asset.headers);
          headers.set('Cache-Control','private, no-store');
          headers.set('Referrer-Policy','no-referrer');
          headers.set('X-Frame-Options','DENY');
          if(request.method==='GET'&&asset.ok&&headers.get('Content-Type')?.includes('text/html')){
            for(const h of ['etag','content-length','content-encoding','last-modified'])headers.delete(h);
            const head=`<meta name="csrf" content="${identity.csrfToken}"><link rel="stylesheet" href="/admin/account.css"><script type="module" src="/admin/entry.js"></script>`;
            return new Response((await asset.text()).replace('</head>',head+'</head>'),{headers});
          }
          return new Response(asset.body,{headers,status:asset.status});
        }
      }
      return await route(request, env, ctx);
    }
    catch (error) {
      return error instanceof FormError
        ? json({ error: error.message }, error.status) : json({ error: 'unavailable' }, 503);
    }
  },
  async scheduled(event, env) {
    await cleanup(env);
    if(!local(env))await cleanSessions(env);
    await dispatch(env);
  }
};
