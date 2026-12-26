import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preview } from '../preview.mjs';
import app, { cleanup } from '../src/index.js';
import { dispatch } from '../src/mail.js';

async function fixture(t) {
  const { origin, env, db, dispose } = await preview(18808);
  t.after(dispose);
  const request = (path, data, options = {}) => app.fetch(new Request((options.base || origin) + '/api/forms/' + path, {
    headers: { 'Content-Type': 'application/json', Origin: origin,
      Cookie: 'fronteras_review=' + env.REVIEW_SESSION, ...options.headers },
    method: data ? 'POST' : 'GET', body: JSON.stringify(data)
  }),options.env || env);
  const sent = { submissionKey: crypto.randomUUID(), version: 1, token: 'test',
    answers: { name: 'Example Company', email: 'test@example.test' } };
  return { db, request, sent, env };
}

test('isolated inbox, private projections, optional message and atomic retries', async t => {
  const {db,request,sent,env} = await fixture(t);
  for (const path of ['admin','admin/entries','admin/versions/1']) {
    const denied = await request(path,undefined,{headers:{Cookie:''}});
    assert.equal(denied.status,401);
    assert.match(denied.headers.get('cache-control'),/no-store/);
  }
  const view = await (await request('sponsor')).json();
  assert.equal(view.fields.length,3);
  assert.deepEqual(view.fields.map(f=>f.required),[true,true,false]);
  assert.ok(!JSON.stringify(view).includes('festival@'));
  assert.equal((await request('sponsor',sent,{headers:{Origin:'https://elsewhere.test'}})).status,403);
  assert.equal((await request('sponsor',{...sent,recipient:'other@example.test'})).status,422);
  for (const invalid of [{name:''},{email:'not-an-email'},{message:'x'.repeat(5001)},{message:['a']},{extra:'x'}]) {
    assert.equal((await request('sponsor',{...sent,answers:{...sent.answers,...invalid}})).status,422);
  }
  const receipts = await Promise.all([1,2].map(async()=> (await request('sponsor',sent)).json()));
  assert.ok(receipts[0].ok);
  assert.deepEqual(receipts[0],receipts[1]);
  assert.equal((await request('sponsor',{...sent,answers:{...sent.answers,message:'changed'}})).status,409);
  const jobs = (await db.prepare('SELECT * FROM sponsor_mail').all()).results;
  assert.equal(jobs.length,1);
  assert.ok(!JSON.parse(jobs[0].payload).text.includes('Example Company'));
  assert.equal(JSON.parse(jobs[0].payload).reply_to,sent.answers.email);
  const data = await (await request('admin/entries/'+receipts[0].id)).json();
  assert.equal(data.answers.message,'');
  const hosted = {...env,MODE:'production',FORM_EMAILS_ENABLED:'true',RESEND_API_KEY:'fixture'};
  const attempts = [];
  await dispatch(hosted,async (url,init)=>{ attempts.push(init);throw new Error('lost'); });
  await db.prepare('UPDATE sponsor_mail SET due=0').run();
  await dispatch(hosted,async (url,init)=>{ attempts.push(init);return Response.json({id:'accepted'}); });
  assert.equal(attempts.length,2);
  assert.equal(attempts[0].body,attempts[1].body);
  assert.equal(attempts[0].headers['Idempotency-Key'],attempts[1].headers['Idempotency-Key']);
  assert.equal(await db.prepare('SELECT state FROM sponsor_mail').first('state'),'accepted');
  await cleanup(env,Date.now()+91*86400000);
  for(const table of ['sponsor_entries','sponsor_mail'])
    assert.equal(await db.prepare('SELECT count(*) AS n FROM '+table).first('n'),0);
});

test('edits are guarded, old labels survive, paused intake rejects submissions',async t=>{
  const {request,sent}=await fixture(t);
  const {draft,revision}=await (await request('admin')).json();
  const {id}=await (await request('sponsor',sent)).json();
  draft.fields[0].label.en='New label';
  assert.equal((await request('admin',{draft,revision,operation:'save'})).status,200);
  assert.equal((await (await request('sponsor')).json()).fields[0].label,'Name');
  assert.equal((await request('admin',{draft,revision,operation:'publish'})).status,409);
  assert.equal((await request('admin',{draft,revision:2,operation:'publish'})).status,200);
  assert.equal((await (await request('sponsor')).json()).fields[0].label,'New label');
  assert.equal((await (await request('admin/entries/'+id)).json()).fields[0].label,'Name');
  assert.equal((await request('sponsor',{...sent,submissionKey:crypto.randomUUID()})).status,409);
  assert.equal((await request('admin',{operation:'pause',revision:3})).status,200);
  assert.equal((await request('sponsor')).status,410);
  assert.equal((await request('sponsor',sent)).status,410);
  assert.equal((await request('admin',{operation:'resume',revision:4})).status,200);
  assert.equal((await request('sponsor')).status,200);
});

test('hosted verification rejects local sessions, wrong domains, actions and replayed tokens',async t=>{
  const {env,request,sent}=await fixture(t);
  const base='https://festival.example.test';
  const options={base,headers:{Origin:base},env:{...env,SITE_BASE:base,TURNSTILE_SECRET_KEY:'fixture',TURNSTILE_SITE_KEY:'test'}};
  assert.equal((await request('admin',undefined,options)).status,401);
  assert.equal((await request('review',{},options)).status,404);
  assert.equal((await request('sponsor',sent,{...options,base:'https://other.example.test'})).status,403);
  const verify=t.mock.method(globalThis,'fetch');
  for (const [hostname,action,expected] of [['other.test','sponsor',false],['festival.example.test','contact',false],
    ['festival.example.test','sponsor',true],['festival.example.test','sponsor',false]]) {
    verify.mock.mockImplementation(async()=>Response.json({success:true,hostname,action}));
    const response=await request('sponsor',{...sent,submissionKey:crypto.randomUUID()},options);
    assert.equal(response.ok,expected);
  }
});
