import test from 'node:test';
import assert from 'node:assert/strict';
import {gateway} from './gateway.mjs';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('Encrypted memory survives restart, isolates memberships and rejects untrusted writes',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ov-memory-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const database=join(dir,'test.sqlite'),memoryKey=randomBytes(32);
  const http=async(url,{headers})=>{
    const token=headers.authorization.slice(7);
    if(url.endsWith('/access'))return Response.json({account:(token==='other'?'b':'a').repeat(64),external:token==='external'});
    assert(url.endsWith('/auth/me'));
    return Response.json({tenant_id:token==='tenant2'?'beta':'alpha',user_id:'u',can_access_workbench:token!=='denied'});
  };
  async function start(){
    const server=gateway({database,memoryKey,key:'fixture',http});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return server;
  }
  let s=await start();
  const request=(token,input)=>fetch('http://127.0.0.1:'+s.address().port+'/router/memory',{
    method:input?'PUT':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(input)});
  const read=async token=>(await request(token)).json();
  const empty={notes:[],history:[],saveHistory:false,revision:''};
  const draft={...empty,notes:['private fixture'],saveHistory:true,history:[{text:'Question',message:'Answer'}],
    archive:[{title:'archive title',turns:[{text:'Earlier',message:'Earlier reply'}]}]};
  const close=()=>new Promise(resolve=>s.close(resolve));
  try {
    assert.equal((await request('external')).status,403);
    assert.equal((await request('external',draft)).status,403);
    assert.equal((await request('denied')).status,403);
    assert.equal((await request('member',{...draft,saveHistory:false})).status,400);
    assert.equal((await request('member',{...draft,notes:['a'.repeat(301)]})).status,400);
    assert.equal((await request('member',{...draft,archive:Array(9).fill(draft.archive[0])})).status,400);
    assert.equal((await request('member',draft)).status,200);
    assert.equal((await request('member',draft)).status,409);
    assert.deepEqual(await read('tenant2'),empty);
    assert.deepEqual(await read('other'),empty);
    await close();
    assert(!readFileSync(database).includes('private fixture'));
    assert(!readFileSync(database).includes('Earlier reply'));
    s=await start();
    const saved=await read('member');
    assert.deepEqual({...saved,revision:''},draft);
    assert.equal((await request('member',{...empty,revision:saved.revision})).status,200);
    assert.deepEqual(await read('member'),empty);
    assert.equal((await request('member',saved)).status,409);
  } finally {await close();}
});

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


test('Streams sanitized text, handles upstream stop without DONE, limits proposed steps and refunds invalid plans',async t=>{
  let events;
  const http=async(url,{body})=>{
    if(url.endsWith('/access'))return Response.json({account:'a'.repeat(64),external:false});
    if(url.endsWith('/models'))return Response.json({data:[{id:'openviet-free'}]});
    const req=JSON.parse(body);
    assert.equal(req.stream,true);
    assert.equal(req.tools[0].function.name,'propose_steps');
    const data=events.map(([delta,finish_reason])=>'data: '+JSON.stringify({id:'upstream-secret',choices:[{delta,finish_reason}]})+'\r\n\r\n').join('');
    const bytes=new TextEncoder().encode(data);
    return new Response(new ReadableStream({start(controller){
      for(let i=0;i<bytes.length;i+=7)controller.enqueue(bytes.slice(i,i+7));
      controller.close();
    }}),{headers:{'content-type':'text/event-stream'}});
  };
  const s=gateway({database:':memory:',key:'private',http});
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));t.after(()=>s.close());
  const ask=(map=false)=>fetch('http://127.0.0.1:'+s.address().port+'/router/v1/chat/completions',{
    method:'POST',headers:{authorization:'Bearer fixture','content-type':'application/json'},
    body:JSON.stringify({model:'openviet-free',messages:[{role:'user',content:'Hello'}],stream:true,map,assistant:true})});
  events=[[{content:'Việt',reasoning:'secret'}],[{},'stop']];
  const first=await ask();
  assert.equal(first.headers.get('x-accel-buffering'),'no');
  const text=await first.text();
  assert.match(text,/Việt/);assert.match(text,/\[DONE\]/);assert.doesNotMatch(text,/secret/);
  const plan=steps=>[[{tool_calls:[{index:0,function:{name:'propose_steps',arguments:'{"steps":'}}]}],
    [{tool_calls:[{index:0,function:{arguments:JSON.stringify(steps)+'}'}}]},'tool_calls']];
  events=plan(['list_layers']);
  assert.equal((await ask()).status,502);
  events=plan(['delete_document']);
  assert.equal((await ask(true)).status,502);
  events=plan(['list_layers','read_selection']);
  const valid=await ask(true);
  assert.equal(valid.headers.get('x-ratelimit-remaining'),'98');
  assert.match(await valid.text(),/proposal.*list_layers.*read_selection/);
  events=[[{content:'partial'}]];
  const partial=await (await ask()).text();
  assert.match(partial,/stream_interrupted/);
  assert.doesNotMatch(partial,/\[DONE\]/);
});


test('Shared attachments require a member and charge the same daily quota, without accepting URLs or provider overrides',async t=>{
  const calls=[];
  const http=async(url,{headers,body})=>{
    if(url.endsWith('/access'))return Response.json({account:'d'.repeat(64),external:headers.authorization==='Bearer external'});
    if(url.endsWith('/models'))return Response.json({data:[{id:'openviet-free'}]});
    assert.equal(headers.authorization,'Bearer internal');
    const req=JSON.parse(body);calls.push(req);
    if(url.endsWith('/responses')){
      const events=[{type:'response.web_search_call.completed'},{type:'response.output_text.delta',delta:'OK'},
        {type:'response.output_text.annotation.added',annotation:{type:'url_citation',url:'javascript:invalid'}},
        {type:'response.output_text.annotation.added',annotation:{type:'url_citation',url:'https://example.org/',title:'sample'}},
        {type:'response.completed'}];
      return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
    }
    return Response.json({choices:[{message:{content:'OK'}}]});
  };
  const s=gateway({database:':memory:',key:'internal',http});
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));t.after(()=>s.close());
  const ask=(input,token='member')=>fetch('http://127.0.0.1:'+s.address().port+'/router/assistant',{
    method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
    body:JSON.stringify({prompt:'test',...input})});
  const file={kind:'file',excerpt:'123'};
  assert.equal((await ask(file,'external')).status,403);
  assert.equal((await ask({...file,model:'other'})).status,400);
  assert.equal((await ask({kind:'web',images:[]})).status,400);
  assert.equal((await ask({kind:'image',images:[{mime:'image/png',data:'https://example.org/image.png'}]})).status,400);
  const pic={mime:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='};
  assert.equal((await ask({kind:'image',images:[pic,pic,pic,pic]})).status,400);
  assert.equal(calls.length,0);
  const r=await ask({kind:'image',images:[pic]});
  assert.equal(r.headers.get('x-ratelimit-remaining'),'99');
  assert.equal(calls[0].messages.at(-1).content[1].image_url.url,'data:image/png;base64,'+pic.data);
  assert.equal((await ask(file)).headers.get('x-ratelimit-remaining'),'98');
  const web=await ask({kind:'web'});
  assert.equal(web.headers.get('x-ratelimit-remaining'),'97');
  const events=await web.text();
  assert.match(events,/https:\/\/example.org/);
  assert.doesNotMatch(events,/javascript/);
});
