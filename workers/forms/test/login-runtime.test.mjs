import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

// Let workerd construct the actual outbound Requests. Stub only the network.
test('the deployed login handler reaches Resend after verification',async t=>{
  const {outputFiles}=await build({
    stdin:{resolveDir:fileURLToPath(new URL('../src/',import.meta.url)),contents:`
      import {account} from './auth.js';
      export default {async fetch(request,env){
        const tasks=[];
        const response=await account(request,env,{waitUntil:task=>tasks.push(task)});
        await Promise.all(tasks);
        return response;
      }};`},
    bundle:true,write:false,format:'esm',platform:'browser'
  });
  const origin='https://festival.example.test';
  const owner='owner@example.test';
  const sent=[];
  const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,workers:[{
    name:'festival-login',modules:true,script:outputFiles[0].text,compatibilityDate:'2026-09-07',
    d1Databases:['FORMS_DB'],bindings:{SITE_BASE:origin,FESTIVAL_OWNER:owner,
      TURNSTILE_SITE_KEY:'test',TURNSTILE_SECRET_KEY:'test',FORM_FROM:'sender@example.test',RESEND_API_KEY:'test'},
    outboundService:async request=>{
      if(request.url==='https://challenges.cloudflare.com/turnstile/v0/siteverify')
        return Response.json({success:true,action:'fronteras_admin',hostname:new URL(origin).hostname});
      sent.push({url:request.url,method:request.method,body:await request.json()});
      return Response.json({id:'accepted'});
    }
  }]}));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('FORMS_DB');
  const sql=readFileSync(new URL('../migrations/0005_admin.sql',import.meta.url),'utf8');
  await db.batch(sql.split(';').filter(s=>s.trim()).map(s=>db.prepare(s)));
  const response=await mf.dispatchFetch(origin+'/v1/admin/auth/start',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({email:owner,turnstileToken:'fixture'})
  });
  assert.equal(response.status,200);
  assert.equal(sent.length,1);
  assert.equal(sent[0].url,'https://api.resend.com/emails');
  assert.equal(sent[0].method,'POST');
  assert.deepEqual(sent[0].body.to,[owner]);
  assert.ok(sent[0].body.text.includes(origin+'/admin/enter/#magic-link='));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM site_sessions WHERE csrf IS NULL').first('n'),1);
});
