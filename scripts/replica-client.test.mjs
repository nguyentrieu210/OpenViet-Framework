import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connect} from '../crates/engine/src/bin/ovf_cli_app/client.mjs';

const pair=['https://first.invalid','https://second.invalid'];
const id='12345678-0000-4000-8000-123456789012';

test('replica selection refuses credentials, untrusted protocols or too many peers',()=>{
  for(const urls of [[],[...pair,...pair,...pair],['https://user:pw@example.invalid'],[...pair,'http://other.invalid']]){
    assert.throws(()=>connect(urls,'test'),TypeError);
  }
});
test('transport and gateway retries keep the same body and key and select the healthy origin',async t=>{
  const seen=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    seen.push([url.hostname,options.method,options.body,options.headers['Idempotency-Key']]);
    assert.equal(options.redirect,'error');
    return url.hostname==='first.invalid'?new Response('Unavailable',{status:503}):Response.json({id});
  });
  const tickets=connect(pair,'test')('Ticket');
  await tickets.create({subject:'book'},'stable');
  await tickets.get(id);
  assert.deepEqual(seen.map(s=>s[0]),['first.invalid','second.invalid','second.invalid']);
  assert.deepEqual(seen[0].slice(1),seen[1].slice(1));
  assert.equal(seen[0][3],'stable');
});
test('authorization, concurrency and non-idempotent operations never advance to a peer',async t=>{
  let status=403;
  const fetch=t.mock.method(globalThis,'fetch',async ()=>Response.json({error:'fixture'},{status}));
  const api=connect(pair,'test')('Ticket');
  await assert.rejects(api.list(),{status});
  status=409;
  await assert.rejects(api.create({}),{status});
  status=502;
  for(const action of [()=>api.update(id,1,{}),()=>api.submit(id,1),()=>api.workflow(id,1,'send'),
    ()=>api.deleteDraft(id,1),()=>api.amend(id,1),()=>api.cancel(id,1)]){
    await assert.rejects(action(),{status});
  }
  assert.equal(fetch.mock.callCount(),8);
  for(const call of fetch.mock.calls) assert.equal(call.arguments[0].hostname,'first.invalid');
});
