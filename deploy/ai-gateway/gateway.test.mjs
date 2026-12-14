import test from 'node:test';
import assert from 'node:assert/strict';
import {gateway} from './gateway.mjs';

test('Shared quota, restricted personal endpoints, rollback, midnight in Vietnam',async t=>{
  let now=new Date('2026-12-14T16:59:59Z'), fail=true;
  const http=async (url,{headers,body})=>{
    if(url.endsWith('/access'))return Response.json({account:'a'.repeat(64),external:headers.authorization==='Bearer external',issued:true});
    if(url.endsWith('/models'))return Response.json({data:[{id:'openviet-free'}]});
    assert(!body.includes('api_key'));
    if(url.startsWith('https://')){
      assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(headers.authorization,'Bearer personal-key');
    }else{
      assert.equal(headers.authorization,'Bearer internal-key');
      if(fail)return new Response('secret upstream error',{status:500});
    }
    return Response.json({choices:[{message:{content:'Đã nhận'}}]});
  };
  const s=gateway({database:':memory:',key:'internal-key',http,now:()=>now});
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));t.after(()=>s.close());
  const base='http://127.0.0.1:'+s.address().port+'/router/';
  const ask=(token='external',personal=false,provider='openrouter')=>fetch(base+(personal?'personal':'v1/chat/completions'),{method:'POST',
    headers:{authorization:'Bearer '+token,'content-type':'application/json'},
    body:JSON.stringify({model:personal?'org/model':'openviet-free',messages:[{role:'user',content:'Xin chào'}],provider,api_key:'personal-key'})});
  assert.equal((await fetch(base+'v1/models')).status,401);
  const failed=await ask();assert.equal(failed.status,502);assert(!(await failed.text()).includes('secret'));
  fail=false;
  const results=await Promise.all(Array.from({length:14},(_,i)=>ask(i%2?'external':'framework')));
  assert.equal(results.filter(r=>r.ok).length,10);
  assert.equal(results.filter(r=>r.status===429).length,4);
  assert.equal((await ask('external',true)).status,403);
  assert.equal((await ask('framework',true,'http://invalid')).status,400);
  assert.equal((await ask('framework',true)).status,200);
  assert.equal((await ask('rotated')).status,429);
  now=new Date('2026-12-14T17:00:00Z');
  assert.equal((await ask()).status,200);
});
