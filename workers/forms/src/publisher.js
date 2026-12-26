import { importPKCS8, SignJWT } from 'jose';

// No draft data leaves D1 in the event. The scheduled publisher can recover a missed wake-up.
export async function notifyPublisher(env,send=fetch) {
  if(!env.PUBLISHING_APP)return false;
  try {
    const {id,installation,key}=JSON.parse(env.PUBLISHING_APP);
    const now=Math.floor(Date.now()/1000);
    const jwt=await new SignJWT({}).setProtectedHeader({alg:'RS256'}).setIssuer(String(id))
      .setIssuedAt(now-60).setExpirationTime(now+180).sign(await importPKCS8(key,'RS256'));
    const post=(path,bearer,data)=>send('https://api.github.com/'+path,{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(6000),
      headers:{Authorization:'Bearer '+bearer,Accept:'application/vnd.github+json',
        'Content-Type':'application/json','User-Agent':'Fronteras-Publishing'},
      body:JSON.stringify(data)
    });
    const result=await post('app/installations/'+installation+'/access_tokens',jwt,
      {repository_ids:[608136986],permissions:{contents:'write'}});
    if(!result.ok)return false;
    const {token}=await result.json();
    if (!token)return false;
    return (await post('repos/aindaco1/fronteras-website/dispatches',token,{event_type:'festival-approved'})).status===204;
  } catch { return false; }
}
