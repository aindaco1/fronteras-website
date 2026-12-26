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
  const message = JSON.parse(jobs[0].payload);
  assert.equal(message.subject,'Fronteras sponsorship inquiry');
  for (const body of [message.text,message.html]) {
    assert.match(body,/Example Company/);
    assert.ok(body.includes(sent.answers.email));
    assert.ok(body.includes(receipts[0].id));
    assert.doesNotMatch(body,/Message!|festival@|submissionKey/);
  }
  assert.equal(message.reply_to,sent.answers.email);
  assert.equal(message.headers['Auto-Submitted'],'auto-generated');
  assert.match(message.html,/Fronteras/);
  assert.ok(message.html.includes(receipts[0].id));
  assert.ok(message.html.includes('href="'+env.SITE_BASE+'/admin/forms/"'));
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

test('individual recipients stay private, withdrawn recipients cancel and the inbox stays distinct',async t=>{
  const {db,request,sent,env}=await fixture(t);
  const {draft}=await (await request('admin')).json();
  assert.deepEqual(draft.recipients,['alonso@dustwave.xyz']);
  const publish=(revision,recipients)=>request('admin',{operation:'publish',revision,draft:{...draft,recipients}});
  assert.equal((await publish(1,['invalid'])).status,422);
  assert.equal((await publish(1,['Guest@example.test','guest@example.test','team@example.test'])).status,200);
  assert.doesNotMatch(JSON.stringify(await (await request('sponsor')).json()),/recipients|example.test/);
  const data={...sent,version:2};
  const {id}=await (await request('sponsor',data)).json();
  assert.equal((await (await request('sponsor',data)).json()).id,id);
  const jobs=(await db.prepare('SELECT * FROM sponsor_mail').all()).results;
  assert.equal(jobs.length,2);
  for (const job of jobs) assert.deepEqual(JSON.parse(job.payload).to,[job.recipient]);
  assert.equal((await (await request('admin/entries')).json()).entries.length,1);
  assert.equal((await publish(2,['team@example.test'])).status,200);
  const accepted=[];
  await dispatch({...env,MODE:'production',FORM_EMAILS_ENABLED:'true',RESEND_API_KEY:'fixture'},async(url,init)=>{
    accepted.push(JSON.parse(init.body).to);return Response.json({id:'simulated'});
  });
  assert.deepEqual(accepted,[['team@example.test']]);
  assert.equal((await publish(3,[])).status,200);
  assert.ok((await request('sponsor',{...sent,version:4,submissionKey:crypto.randomUUID()})).ok);
  assert.equal(await db.prepare('SELECT count(*) n FROM sponsor_mail').first('n'),2);
  assert.equal((await (await request('admin/entries')).json()).entries.length,2);
});

test('old versions resolve their checkbox privately and respect revoked festival access',async t=>{
  const {db,request,sent,env}=await fixture(t);
  const {draft}=await (await request('admin')).json();
  const original=JSON.stringify({...draft,notify:true,recipients:[]});
  await db.prepare('UPDATE sponsor_versions SET definition=? WHERE version=1').bind(original).run();
  await db.prepare('UPDATE sponsor_form SET draft=?').bind(original).run();
  assert.deepEqual((await (await request('admin')).json()).draft.recipients,[env.FORM_TO]);
  assert.deepEqual((await (await request('admin/versions/1')).json()).recipients,[env.FORM_TO]);
  assert.doesNotMatch(JSON.stringify(await (await request('sponsor')).json()),/notify|recipients|festival@/);
  assert.equal((await request('sponsor',sent)).status,201);
  assert.equal(await db.prepare('SELECT recipient FROM sponsor_mail').first('recipient'),env.FORM_TO);
  await dispatch({...env,MODE:'production',ADMIN_EMAILS:'',FORM_EMAILS_ENABLED:'true',RESEND_API_KEY:'fixture'},
    async()=>assert.fail('former admin should not receive queued mail'));
  assert.equal(await db.prepare('SELECT state FROM sponsor_mail').first('state'),'cancelled');
  assert.equal(await db.prepare('SELECT definition FROM sponsor_versions').first('definition'),original);
});

test('the previous sponsor opt-in and pending mail survive migration',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {readFile}=await import('node:fs/promises');
  const {starter,withRecipients}=await import('../src/model.js');
  const old={...starter(),recipients:[],notify:true};
  const legacy={ADMIN_EMAILS:'team@example.test',FORM_TO:'team@example.test'};
  assert.deepEqual(withRecipients(old,legacy).recipients,['team@example.test']);
  assert.deepEqual(withRecipients(old,{...legacy,ADMIN_EMAILS:'new@example.test'}).recipients,[]);
  assert.deepEqual(withRecipients({...old,notify:false},{}).recipients,[]);
  const db=new DatabaseSync(':memory:');
  try {
    const migration=name=>readFile(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8');
    db.exec(await migration('0001_sponsor'));
    db.exec("INSERT INTO sponsor_versions VALUES(1,'{}',1); INSERT INTO sponsor_entries VALUES('e',1,'{}',1,2,'key','fp',NULL)");
    db.exec("INSERT INTO sponsor_mail VALUES('j','e','a@example.test','{}','sending',2,1,3,'lease','provider')");
    const saved=db.prepare('SELECT * FROM sponsor_mail').get();
    db.exec(await migration('0002_recipients'));
    assert.deepEqual(db.prepare('SELECT * FROM sponsor_mail').get(),saved);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    db.exec("INSERT INTO sponsor_mail(id,entry,recipient,payload,due) VALUES('k','e','b@example.test','{}',3)");
    db.exec("DELETE FROM sponsor_entries");
    assert.equal(db.prepare('SELECT count(*) n FROM sponsor_mail').get().n,0);
  } finally { db.close(); }
});

test('only selected answers enter sponsor mail, with original wording and escaped HTML',async t=>{
  const {db,request,sent}=await fixture(t);
  const {draft}=await (await request('admin')).json();
  assert.deepEqual(draft.include,['name','email','message']);
  const answers={...sent.answers,message:'Hello & thanks\n<script>hi</script>'};
  const publish=(revision,include)=>request('admin',{operation:'publish',revision,draft:{...draft,include}});
  assert.equal((await publish(1,['token'])).status,422);
  draft.fields[2].label.en='How can we help?';
  for(const [revision,include] of [[1,['message']],[2,[]]]) {
    assert.ok((await publish(revision,include)).ok);
    const response=await request('sponsor',{...sent,version:revision+1,submissionKey:crypto.randomUUID(),answers});
    const {id}=await response.json();
    const job=await db.prepare('SELECT payload FROM sponsor_mail WHERE entry=?').bind(id).first();
    const payload=JSON.parse(job.payload);
    assert.equal(payload.reply_to,answers.email);
    for(const part of [payload.text,payload.html]){
      assert.doesNotMatch(part,/Example Company|test@example/);
      assert.equal(part.includes('How can we help?'),include.length>0);
      assert.equal(part.includes('thanks'),include.length>0);
    }
    if(include.length){
      assert.ok(payload.text.includes(answers.message));
      assert.match(payload.html,/Hello &amp; thanks<br>&lt;script&gt;hi&lt;\/script&gt;/);
      assert.doesNotMatch(payload.html,/<script>/);
    }
  }
});

test('sponsor upgrade preserves existing versions and skips unreviewed recipients and drafts',async t=>{
  const {db,request}=await fixture(t);
  const {draft}=await (await request('admin')).json();
  const old=JSON.stringify({...draft,include:[]});
  const {readFile}=await import('node:fs/promises');
  const sql=await readFile(new URL('../migrations/0003_email_fields.sql',import.meta.url),'utf8');
  const migrate=()=>db.batch(sql.split(';').filter(s=>s.trim()).map(s=>db.prepare(s)));
  const save=async (value,active=value)=>{
    await db.prepare('UPDATE sponsor_form SET draft=?').bind(value).run();
    await db.prepare('UPDATE sponsor_versions SET definition=? WHERE version=1').bind(active).run();
  };
  await save(JSON.stringify({...draft,include:[],recipients:['team@example.test']}));
  await migrate();
  await save(old,JSON.stringify(draft));
  await migrate();
  assert.equal(await db.prepare('SELECT live FROM sponsor_form').first('live'),1);
  await save(old);
  await migrate();
  await migrate();
  assert.equal(await db.prepare('SELECT live FROM sponsor_form').first('live'),2);
  assert.equal(await db.prepare('SELECT definition FROM sponsor_versions WHERE version=1').first('definition'),old);
  assert.deepEqual((await (await request('admin')).json()).draft,draft);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM sponsor_audit WHERE actor='migration'").first('n'),1);
});
