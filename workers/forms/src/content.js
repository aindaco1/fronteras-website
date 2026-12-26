import { notifyPublisher } from './publisher.js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { sha256BytesHex } from '@dustwave/worker-core/crypto';
import { readBoundedBytes } from '@dustwave/worker-core/response-body';
import { authorize, local, requireCondition as require, body } from './access.js';

const json = value => Response.json(value, { headers: { 'Cache-Control':'private, no-store' } });
const identifier = /^(films|sponsors|installations|posts)\/[a-z0-9][\w-]{0,124}$/;
const imagePath = /^\/img\/(films|sponsors|sketches|installations|blog)\/[a-f0-9]{64}\.(jpeg|png|webp)$/;
const conflict = 'The draft changed. Reload and review the current version.';
const issuer = 'https://token.actions.githubusercontent.com';
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'));

async function workflow(request, env) {
  const auth = request.headers.get('Authorization');
  require(auth?.startsWith('Bearer '), 'unauthorized', 401);
  const verified = await jwtVerify(auth.slice(7), keys, { issuer, audience:env.SITE_BASE + '/api/forms/publications',
    algorithms:['RS256'], requiredClaims:['exp','sub','repository_id','workflow_ref','ref','event_name'] }).catch(() => null);
  const c = verified?.payload;
  require(c?.repository_id === '608136986' && c.ref === 'refs/heads/main' &&
    c.workflow_ref === 'aindaco1/fronteras-website/.github/workflows/content.yml@refs/heads/main' &&
    (['schedule','workflow_dispatch'].includes(c.event_name) ||
      (c.event_name==='repository_dispatch' && c.actor==='fronteras-festival-publishing[bot]')), 'unauthorized', 403);
}

const record = row => ({ id:row.id, revision:row.revision, sha:row.sha, state:row.state, updatedAt:row.updated,
  values:JSON.parse(row.data), commit:row.commit_id, digest:row.digest });

async function mutate(db, statement, actor, action, revision) {
  const log = db.prepare(`INSERT INTO content_log(record,revision,actor,action,created)
    SELECT id,revision,?,?,? FROM content_drafts WHERE revision=? AND changes()=1`)
    .bind(actor,action,Date.now(),revision);
  const [result] = await db.batch([statement,log]);
  require(result.meta.changes === 1,conflict,409);
}

export async function finish(db,{revision,commit,digest}) {
  require(typeof revision === 'string' && (commit === null ||
    (/^[a-f0-9]{40}$/.test(commit) && /^[a-f0-9]{64}$/.test(digest))), 'Invalid receipt.',422);
  const state = commit ? 'committed' : 'failed';
  await mutate(db,db.prepare(`UPDATE content_drafts SET state=?,commit_id=?,digest=?,updated=?
    WHERE revision=? AND state='queued'`).bind(state,commit,digest || null,Date.now(),revision),'workflow',state,revision);
  return json({ok:true});
}

async function image(db, path) {
  require(imagePath.test(path), 'Unknown image.',404);
  const {results} = await db.prepare('SELECT bytes FROM content_images WHERE path=? ORDER BY part').bind(path).all();
  require(results.length,'Image unavailable.',404);
  return new Response(new Blob(results.map(row => new Uint8Array(row.bytes))), {headers:{
    'Content-Type':'image/' + path.split('.').at(-1), 'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff', 'Content-Security-Policy':"default-src 'none'; sandbox"
  }});
}

async function upload(request, db) {
  const folder = request.headers.get('X-Folder');
  require(['films','sponsors','sketches','installations','blog'].includes(folder), 'Choose an image folder.',422);
  const bytes = await readBoundedBytes(request,8*1024*1024).catch(() => null);
  require(bytes?.length, 'Choose an image under 8 MB.',413);
  const signature = String.fromCharCode(...bytes.slice(0,12));
  const type = signature.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : signature.startsWith('\xff\xd8\xff') ? 'jpeg' :
    /^RIFF....WEBP/s.test(signature) ? 'webp' : null;
  require(type, 'Choose a PNG, JPEG or WebP image.',422);
  const path = '/img/' + folder + '/' + await sha256BytesHex(bytes) + '.' + type;
  const parts = [];
  const chunk = 512*1024;
  for (let a=0; a<bytes.length; a+=chunk) {
    parts.push(db.prepare(`INSERT INTO content_images(path,part,bytes,created) VALUES(?,?,?,?)
      ON CONFLICT(path,part) DO UPDATE SET created=excluded.created`)
      .bind(path,a/chunk,bytes.slice(a,a+chunk),Date.now()));
  }
  await db.batch(parts);
  return json({ image:path });
}

// Only the main-branch publisher can read approved jobs. No Git credential is stored here.
export async function publications(request,env,url) {
  await workflow(request,env);
  const db = env.FORMS_DB;
  if (request.method === 'POST') return finish(db,await body(request,1024));
  if (url.searchParams.has('path')) return image(db,url.searchParams.get('path'));
  const row = await db.prepare("SELECT * FROM content_drafts WHERE state='queued' ORDER BY updated LIMIT 1").first();
  return json(row ? record(row) : null);
}

export async function content(request,env,url) {
  const actor = await authorize(request,env);
  if(local(env))require((env.CONTENT_PUBLISHERS || '').split(',').map(s => s.trim().toLowerCase()).includes(actor),'forbidden',403);
  const db = env.FORMS_DB;
  const name = url.pathname.slice('/api/forms/admin/content/'.length);
  if (request.method === 'GET') {
    if (name === 'image') return image(db,url.searchParams.get('path'));
    require(name === 'drafts','not_found',404);
    const {results} = await db.prepare('SELECT * FROM content_drafts').all();
    return json(results.map(record));
  }
  const now = Date.now();
  const count = await db.prepare('SELECT COUNT(*) AS n FROM content_log WHERE actor=? AND created>?').bind(actor,now-60000).first('n');
  require(count<60,'Please wait a moment.',429);
  if (name === 'upload') {
    await db.prepare("INSERT INTO content_log(record,revision,actor,action,created) VALUES('media',?,?,'upload',?)")
      .bind(crypto.randomUUID(),actor,now).run();
    return upload(request,db);
  }
  require(name === 'record','not_found',404);
  const {id,op,revision,sha,data,key} = await body(request,128*1024);
  require(typeof id === 'string' && identifier.test(id) && (sha === null || /^[0-9a-f]{64}$/.test(sha)), 'Invalid record.',422);
  const current = await db.prepare('SELECT * FROM content_drafts WHERE id=?').bind(id).first();
  require((current?.revision ?? null) === revision && current?.state !== 'queued',conflict,409);
  if (op === 'save' || op === 'resolve' || op === 'discard') {
    const rev = crypto.randomUUID();
    const discard = op === 'discard';
    require(discard || (data && typeof data === 'object' && !Array.isArray(data)), 'Invalid values.',422);
    const state = discard ? 'discarded' : 'draft';
    await mutate(db,db.prepare(`INSERT INTO content_drafts(id,revision,sha,state,data,updated) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,sha=excluded.sha,state=excluded.state,
      data=excluded.data,updated=excluded.updated,preview=NULL,reviewer=NULL,commit_id=NULL,digest=NULL
      WHERE content_drafts.revision=? AND content_drafts.state<>'queued'`)
      .bind(id,rev,sha,state,JSON.stringify(discard ? {} : data),now,revision),actor,op,rev);
    return json({id,revision:rev,sha,draft:discard ? null : {sha,values:data}});
  }
  require(current?.sha === sha && ['draft','failed'].includes(current.state),conflict,409);
  if (op === 'preview') {
    const token = crypto.randomUUID();
    await mutate(db,db.prepare(`UPDATE content_drafts SET preview=?,reviewer=?,until_ms=?
      WHERE revision=? AND state IN ('draft','failed')`).bind(token,actor,now+900000,revision),actor,op,revision);
    return json({key:token});
  }
  require(op === 'publish' && typeof key === 'string','Preview the latest draft first.',409);
  await mutate(db,db.prepare(`UPDATE content_drafts SET state='queued',updated=?,preview=NULL
    WHERE revision=? AND preview=? AND reviewer=? AND until_ms>? AND state IN ('draft','failed')`)
    .bind(now,revision,key,actor,now),actor,op,revision);
  const notified=await notifyPublisher(env);
  return json({id,pending:true,notified});
}
