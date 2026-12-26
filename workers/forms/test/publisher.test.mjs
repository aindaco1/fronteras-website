import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair, exportPKCS8, jwtVerify} from 'jose';
import {notifyPublisher} from '../src/publisher.js';

test('only the Fronteras repository receives an empty wake-up event',async()=>{
  const {privateKey,publicKey}=await generateKeyPair('RS256',{extractable:true});
  const env={PUBLISHING_APP:JSON.stringify({id:1,installation:2,key:await exportPKCS8(privateKey)})};
  const calls=[];
  const post=async(url,request)=>{
    calls.push(url);
    assert.equal(request.redirect,'manual');
    const data=JSON.parse(request.body);
    if(calls.length===1){
      await jwtVerify(request.headers.Authorization.slice(7),publicKey,{issuer:'1'});
      assert.deepEqual(data,{repository_ids:[608136986],permissions:{contents:'write'}});
      return Response.json({token:'test'});
    }
    assert.equal(request.headers.Authorization,'Bearer test');
    assert.deepEqual(data,{event_type:'festival-approved'});
    return new Response(null,{status:204});
  };
  assert.equal(await notifyPublisher(env,post),true);
  assert.deepEqual(calls,['https://api.github.com/app/installations/2/access_tokens','https://api.github.com/repos/aindaco1/fronteras-website/dispatches']);
  assert.equal(await notifyPublisher({},post),false);
  assert.equal(await notifyPublisher(env,async()=>new Response(null,{status:503})),false);
});
