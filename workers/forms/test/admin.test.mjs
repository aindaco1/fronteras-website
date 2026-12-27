import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import worker from '../src/index.js';

test('the festival owner can grant and revoke, access is isolated, and Turnstile alone never signs in',async t=>{
  const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,workers:[{
    name:'review-auth',modules:true,script:'export default {fetch(){return new Response()}}',
    compatibilityDate:'2026-08-28',d1Databases:['TEST']
  }]}));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('TEST');
  const sql=['0004_content','0005_admin'].map(name=>readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8')).join('\n');
  await db.batch(sql.split(';').filter(s=>s.trim()).map(s=>db.prepare(s)));
  const origin='https://dashboard.example.test',site=origin;
  const owners=['owner@example.test'];
  let mail,proof=true;
  const tasks=[];
  const env={API_BASE:origin,SITE_BASE:site,FORMS_DB:db,FESTIVAL_OWNER:owners[0],
    FORM_FROM:'sender@example.test',LOGIN_FROM:'sender@example.test',RESEND_API_KEY:'test',
    EMAIL:{send:async payload=>{mail=payload;return {messageId:'mock'};}},
    TURNSTILE_SECRET_KEY:'test',TURNSTILE_SITE_KEY:'public-test',
    };
  const ctx={waitUntil:p=>tasks.push(p)};
  const real=globalThis.fetch;
  t.after(()=>{globalThis.fetch=real;});
  globalThis.fetch=async(url,options)=>{
    if(String(url).includes('siteverify'))return Response.json({success:proof,action:'fronteras_admin',hostname:'dashboard.example.test'});
    if(String(url).includes('api.resend.com')){mail=JSON.parse(options.body);return Response.json({id:'mock'});}
    if(url instanceof Request && url.url===origin+'/admin/forms/content/')return new Response('<head></head>',{headers:{'content-type':'text/html'}});
    throw Error('Unexpected network request');
  };
  const call=(path,data,session={},source=origin)=>worker.fetch(new Request(origin+path,{
    method:data?'POST':'GET',body:JSON.stringify(data),headers:{'Content-Type':'application/json',Origin:source,...session}}),env,ctx);
  const link=async email=>{
    mail=null;
    const r=await call('/v1/admin/auth/start',{email,turnstileToken:'test'},{},site);
    await Promise.all(tasks);
    return r;
  };
  const signIn=async email=>{
    assert.equal((await link(email)).status,200);
    assert.ok(mail.text.includes(origin+'/admin/enter/'));
    assert.ok(mail.html.includes('background-color:#39ff14'));
    assert.equal(mail.html.match(/href="([^"]+)"/g).length,1);
    assert.ok(mail.html.includes('href="'+mail.text.split('\n\n')[1]+'"'));
    assert.ok(mail.html.includes(mail.subject));
    const token=mail.text.match(/#magic-link=(\S+)/)[1];
    const exchange=()=>call('/v1/admin/auth/exchange',{token});
    const res=await exchange();
    assert.equal(res.status,200);
    assert.equal((await exchange()).status,401);
    const cookie=res.headers.get('Set-Cookie');
    assert.ok(cookie.includes('HttpOnly')&&cookie.includes('Secure'));
    return {cookie:cookie.split(';')[0],'x-dustwave-csrf':(await res.json()).csrfToken};
  };
  proof=false;
  assert.equal((await link(owners[0])).status,400);
  assert.equal(mail,null);
  proof=true;
  const user='editor@example.test',path='/v1/admin/users';
  assert.equal((await link(user)).status,200);
  assert.equal(mail,null);
  assert.equal((await call(path)).status,401);
  for(const email of owners){
    const session=await signIn(email);
    const add={op:'add',email:user};
    assert.equal((await call(path,add,{cookie:session.cookie})).status,401);
    assert.equal((await call(path,add,session,'https://example.org')).status,401);
    assert.equal((await call(path,add,session)).status,200);
    const editor=await signIn(user);
    assert.equal((await call(path,add,editor)).status,403);
    const record='/api/forms/admin/content/record', draft={id:'films/preview-test',sha:null,revision:null};
    const saved=await call(record,{...draft,op:'save',data:{title:'Preview test'}},editor);
    assert.equal(saved.status,200);
    draft.revision=(await saved.json()).revision;
    const {key}=await (await call(record,{...draft,op:'preview'},editor)).json();
    assert.equal((await call(record,{...draft,op:'publish',key},editor)).status,200);
    const page=await call('/admin/forms/content/',undefined,editor);
    assert.ok((await page.text()).includes(editor['x-dustwave-csrf']));
    assert.equal((await call(path,{op:'remove',email:user},session)).status,200);
    assert.equal((await call(path,undefined,editor)).status,401);
    assert.equal((await call('/api/forms/admin/content/drafts',undefined,editor)).status,401);
    assert.equal((await call('/v1/admin/logout',{},session)).status,200);
    assert.equal((await call(path,undefined,session)).status,401);
  }
});
