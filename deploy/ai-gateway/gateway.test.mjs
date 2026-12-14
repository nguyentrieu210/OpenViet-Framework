import test from 'node:test';
import assert from 'node:assert/strict';
import {gateway} from './gateway.mjs';

test('Cloud supplies a default identity without overriding custom instructions or personal chat',async t=>{
  const sent=[];
  const http=async (url,{body})=>{
    if(url.endsWith('/access'))return Response.json({account:'c'.repeat(64),external:false,issued:false});
    if(url.endsWith('/models'))return Response.json({data:[{id:'openviet-free'}]});
    sent.push(JSON.parse(body));
    return Response.json({choices:[{message:{content:'OK'}}]});
  };
  const user={role:'user',content:'Bạn là ai?'};
  const system={role:'system',content:'Trả lời bằng JSON.'};
  for(const freeModel of ['gpt-6-luna','']){
    const s=gateway({database:':memory:',key:'internal-key',http,freeModel});
    await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
    t.after(()=>s.close());
    const ask=async(messages,personal=false)=>{
      const res=await fetch('http://127.0.0.1:'+s.address().port+'/router/'+(personal?'personal':'v1/chat/completions'),{
        method:'POST',headers:{authorization:'Bearer framework','content-type':'application/json'},
        body:JSON.stringify({messages,model:personal?'org/model':'openviet-free',provider:'openrouter',api_key:'personal-key'})});
      assert.equal(res.status,200);
      await res.json();
      return sent.shift();
    };
    const chat=await ask([user]);
    assert.equal(chat.model,'openviet-free');
    assert.equal(chat.messages[0].role,'system');
    assert.match(chat.messages[0].content,/OpenViệt AI/);
    assert.match(chat.messages[0].content,freeModel?/gpt-6-luna/:/không đoán/);
    assert.deepEqual(chat.messages.slice(1),[user]);
    assert.deepEqual((await ask([system,user])).messages,[system,user]);
    assert.deepEqual((await ask([user],true)).messages,[user]);
  }
});

test('Shared quota, restricted personal endpoints, rollback, midnight in Vietnam',async t=>{
  let now=new Date('2026-12-14T16:59:59Z'), fail=true;
  const http=async (url,{headers,body})=>{
    if(url.endsWith('/access'))return Response.json({account:(headers.authorization==='Bearer second'?'b':'a').repeat(64),external:headers.authorization==='Bearer external',issued:true});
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
  const quota=async(token='framework')=>{
    const res=await fetch(base+'account',{headers:{authorization:'Bearer '+token}});
    assert.equal(res.status,200);
    const {limit,remaining}=await res.json();
    assert.equal(limit,100);
    return remaining;
  };
  const failed=await ask();assert.equal(failed.status,502);assert(!(await failed.text()).includes('secret'));
  assert.equal(await quota(),100);
  fail=false;
  const first=await ask();
  assert.equal(first.headers.get('X-RateLimit-Remaining'),'99');
  assert.equal(await quota(),99);
  const results=await Promise.all(Array.from({length:103},(_,i)=>ask(i%2?'external':'framework')));
  assert.equal(results.filter(r=>r.ok).length,99);
  assert.equal(results.filter(r=>r.status===429).length,4);
  assert.equal(await quota(),0);
  assert.equal(await quota('second'),100);
  assert.equal((await ask('external',true)).status,403);
  assert.equal((await ask('framework',true,'http://invalid')).status,400);
  assert.equal((await ask('framework',true)).status,200);
  assert.equal((await ask('rotated')).status,429);
  now=new Date('2026-12-14T17:00:00Z');
  assert.equal(await quota(),100);
  assert.equal((await ask()).status,200);
});
