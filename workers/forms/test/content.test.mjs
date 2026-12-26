import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preview } from '../preview.mjs';
import app from '../src/index.js';
import { finish } from '../src/content.js';

test('a review grants one exact publication with no access to form entries', async t => {
  const {origin,env,db,dispose} = await preview(18818);
  t.after(dispose);
  const call = (path, value, headers, config = env) => app.fetch(new Request(origin + '/api/forms/' + path, {
    method: value ? 'POST' : 'GET', body: JSON.stringify(value), headers: {
      Origin:origin, Cookie:'fronteras_review=' + env.REVIEW_SESSION, 'Content-Type':'application/json', ...headers
    }
  }),config);
  const list = 'admin/content/drafts', route = 'admin/content/record';
  const input = {id:'films/new-film',sha:null,revision:null,op:'save',data:{title:'Test'}};
  assert.equal((await call(list,undefined,{Cookie:''})).status,401);
  assert.equal((await call(route,input,{Origin:'https://example.org'})).status,403);
  assert.equal((await call(route,input,{}, {...env,CONTENT_PUBLISHERS:''})).status,403);
  assert.equal((await call('publications')).status,401);
  assert.equal((await call(route,{...input,id:'films/../../bad'})).status,422);
  const saved = await (await call(route,input)).json();
  assert.ok(saved.revision);
  assert.equal((await call(route,input)).status,409);
  const revision = saved.revision;
  assert.equal((await call(route,{...input,revision,op:'publish'})).status,409);
  const {key} = await (await call(route,{...input,revision,op:'preview'})).json();
  assert.ok(key);
  const approve = {...input,revision,op:'publish',key};
  assert.equal((await call(route,approve)).status,200);
  assert.equal((await call(route,approve)).status,409);
  assert.equal((await call(route,{...input,revision,op:'discard'})).status,409);
  assert.equal((await db.prepare('SELECT count(*) n FROM sponsor_entries').first()).n,0);
  await finish(db,{revision,commit:'a'.repeat(40),digest:'c'.repeat(64)});
  const records = await (await call(list)).json();
  assert.equal(records[0].commit,'a'.repeat(40));
  assert.equal(records[0].state,'committed');
  assert.equal((await call('sponsor')).status,200);
});
