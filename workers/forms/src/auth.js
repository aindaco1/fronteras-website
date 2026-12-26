import {siteAdmin} from '@dustwave/worker-core/passwordless';
import {verifyTurnstile} from '@dustwave/worker-core/turnstile';
import {sha256Hex} from '@dustwave/worker-core/crypto';
import {renderNoticeHtml} from '@dustwave/worker-core/email-notice';
const brand={name:'Fronteras',display:'italic',canvas:'#f7f7f7',surface:'#191917',ink:'#ffffff',accent:'#39ff14'};

const owners=env=>[env.FESTIVAL_OWNER].filter(Boolean).map(v=>v.trim().toLowerCase());
export function sessions(env){
  const db=env.FORMS_DB;
  return siteAdmin({cookie:'__Host-fronteras_admin',origin:env.SITE_BASE,linkSeconds:900,sessionSeconds:43200,
    owners:owners(env),hasGrant:async email=>!!await db.prepare('SELECT 1 FROM site_grants WHERE email=?').bind(email).first(),
    store:{
      save:(key,row)=>db.prepare('INSERT INTO site_sessions(hash,email,csrf,expires) VALUES(?,?,?,?)').bind(key,row.email,row.csrf,row.expires).run(),
      get:key=>db.prepare('SELECT * FROM site_sessions WHERE hash=?').bind(key).first(),
      remove:key=>db.prepare('DELETE FROM site_sessions WHERE hash=? RETURNING *').bind(key).first()
    },
      list:async()=>(await db.prepare('SELECT email FROM site_grants ORDER BY email').all()).results.map(r=>r.email),
      add:(email,actor)=>db.prepare('INSERT OR IGNORE INTO site_grants VALUES(?,?,?)').bind(email,actor,Date.now()).run(),
      remove:email=>db.batch([
        db.prepare('DELETE FROM site_grants WHERE email=?').bind(email),
        db.prepare('DELETE FROM site_sessions WHERE email=?').bind(email)
      ]),
    site:env.SITE_BASE,siteKey:env.TURNSTILE_SITE_KEY,
    challenge:async (request,proof)=>(await verifyTurnstile(request,env,proof,{action:'fronteras_admin',expectedHostname:new URL(env.SITE_BASE).hostname})).ok,
    send:(email,token)=>sendLink(env,email,token),
    limit:async (request,kind,address)=>{
      const window=Math.floor(Date.now()/900000);
      const key=await sha256Hex([kind,window,address||request.headers.get('CF-Connecting-IP')||'unknown'].join(':'));
      const hits=await db.prepare(`INSERT INTO site_limits VALUES(?,1,?) ON CONFLICT(bucket)
        DO UPDATE SET hits=hits+1 RETURNING hits`).bind(key,(window+1)*900000).first('hits');
      return hits<=({address:4,start:12,exchange:20})[kind];
    }});
}

export async function cleanSessions(env){
  const db=env.FORMS_DB;
  await db.batch(['site_sessions','site_limits'].map(name=>db.prepare('DELETE FROM '+name+' WHERE expires<=?').bind(Date.now())));
}
async function sendLink(env,email,token){
  const href=env.SITE_BASE+'/admin/enter/#magic-link='+token;
  const subject='Sign in to '+brand.name;
  const note='Use this link once within 15 minutes. If you didn’t request it, ignore this email.';
  const text=subject+'\n\n'+href+'\n\n'+note;
  const html=renderNoticeHtml(brand,{heading:'Website sign-in',blocks:[{label:'Open dashboard',href},note]});
  const response=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({from:env.FORM_FROM,to:[email],subject,text,html})});
  if(!response.ok || !(await response.json()).id)throw Error('Sign-in mail unavailable');
}
export function account(request,env,ctx){
  // Same-origin browsers omit Origin on the public site-key GET.
  if(request.method==='GET'&&new URL(request.url).pathname==='/v1/admin/auth/start')
    return Response.json({siteKey:env.TURNSTILE_SITE_KEY},{headers:{'Cache-Control':'no-store'}});
  return sessions(env).handle(request,task=>ctx.waitUntil(task));
}
