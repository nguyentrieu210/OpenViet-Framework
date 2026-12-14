import {assistantPayload,relayWeb} from './attachments.mjs';
// Public text gateway. The private 9Router dashboard and its master credential stay on loopback.
import { createServer } from 'node:http';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const providers = new Map([
  ['openrouter','https://openrouter.ai/api/v1/chat/completions'],
  ['openai','https://api.openai.com/v1/chat/completions'],
  ['gemini','https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'],
  ['deepseek','https://api.deepseek.com/chat/completions'],
  ['groq','https://api.groq.com/openai/v1/chat/completions'],
  ['mistral','https://api.mistral.ai/v1/chat/completions'],
]);
const FREE = 'openviet-free';
const LIMIT = 100;
const router = 'http://127.0.0.1:20128/v1/';
const access = 'http://127.0.0.1:29442/api/ai/access';
const date = new Intl.DateTimeFormat('sv-SE',{ timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit' });
function fail(status,code) {throw Object.assign(new Error(code),{status,code});}
async function json(stream,limit) {
  let n=0;
  const chunks=[];
  for await(const chunk of stream){ n+=chunk.length; if(n>limit)fail(413,'size_limit');chunks.push(chunk); }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail(400,'invalid_json');}
}
function payload(value,personal) {
  const {messages,model,stream,max_tokens}=value||{};
  if((stream!==undefined&&typeof stream!=='boolean') || !Array.isArray(messages) || !messages.length || messages.length>20 ||
    messages.some(m=>!m||!['system','user','assistant'].includes(m.role)||typeof m.content!=='string'||!m.content.trim()) ||
    messages.reduce((n,m)=>n+m.content.length,0)>16000 || messages.at(-1).role!=='user')fail(400,'invalid_text_request');
  if(personal ? typeof model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_./:+-]{0,149}$/.test(model) : model!==FREE)fail(400,'invalid_model');
  return {model, messages:messages.map(({role,content})=>({role,content})),stream:stream===true,
    max_tokens:Number.isInteger(max_tokens)&&max_tokens>0?Math.min(max_tokens,1024):1024};
}

// Memory is available only to signed-in members. Never use the global quota
// identity alone as a storage key, or accept a client-selected tenant.
function memoryStore(db,key) {
  if(!key)return;
  if(key.length!==32)throw Error('Invalid memory key');
  db.exec('CREATE TABLE IF NOT EXISTS assistant_memory (scope TEXT PRIMARY KEY, revision TEXT NOT NULL, data BLOB NOT NULL)');
  const get=db.prepare('SELECT revision,data FROM assistant_memory WHERE scope=?');
  const create=db.prepare('INSERT OR IGNORE INTO assistant_memory(scope,revision,data) VALUES (?,?,?)');
  const update=db.prepare('UPDATE assistant_memory SET revision=?,data=? WHERE scope=? AND revision=?');
  const remove=db.prepare('DELETE FROM assistant_memory WHERE scope=? AND revision=?');
  const valid=(s,max)=>typeof s==='string' && s.trim() && s.length<=max;
  const empty={notes:[],history:[],saveHistory:false,revision:''};
  return (scope,input)=>{
    if(!input){
      const row=get.get(scope);
      if(!row)return empty;
      const {revision,data}=row;
      const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
      cipher.setAAD(Buffer.from(scope+revision));
      cipher.setAuthTag(data.subarray(12,28));
      return {...JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString()),revision};
    }
    const {revision:old,notes,saveHistory,history,archive=[]}=input;
    if(typeof old!=='string'||typeof saveHistory!=='boolean'||!Array.isArray(notes)||notes.length>10||
      !notes.every(note=>valid(note,300))||!Array.isArray(history)||history.length>(saveHistory?8:0)||
      !history.every(turn=>valid(turn?.text,6000)&&valid(turn?.message,12000)))fail(400,'invalid_memory');
    const clean={notes,saveHistory,history:history.map(({text,message})=>({text,message}))};
    if(!Array.isArray(archive)||archive.length>(saveHistory?8:0))fail(400,'invalid_memory');
    if(archive.length)clean.archive=archive.map(thread=>{
      if(!valid(thread?.title,100)||!Array.isArray(thread.turns)||!thread.turns.length||thread.turns.length>8||
        thread.turns.some(t=>!valid(t?.text,6000)||!valid(t?.message,12000)))fail(400,'invalid_memory');
      return {title:thread.title,turns:thread.turns.map(({text,message})=>({text,message}))};
    });
    const bytes=Buffer.from(JSON.stringify(clean));
    if(bytes.length>340000)fail(413,'size_limit');
    if(!notes.length&&!saveHistory){
      if(old?!remove.run(scope,old).changes:get.get(scope))fail(409,'memory_conflict');
      return empty;
    }
    const revision=randomUUID(), iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(scope+revision));
    const encrypted=Buffer.concat([cipher.update(bytes),cipher.final()]);
    const data=Buffer.concat([iv,cipher.getAuthTag(),encrypted]);
    if(!(old?update.run(revision,data,scope,old):create.run(scope,revision,data)).changes)fail(409,'memory_conflict');
    return {...clean,revision};
  };
}

// Only a signed-in first-party client can request a plan. Never forward provider
// metadata, reasoning, tool IDs, arbitrary arguments or credentials to the browser.
const definitions={
  work_summary:'Summarize my assigned work and deadlines',
  unread_notifications:'Count my unread notifications',
  list_layers:'List visible GIS layers and loaded feature counts',
  read_selection:'Show attributes of the selected GIS feature',
  find_features:'Search loaded visible GIS features for a literal name or identifier from the request',
};
function toolsFor(map){
  const names=Object.keys(definitions).slice(0,map?5:2);
  return [{type:'function',function:{name:'propose_steps',
    description:'Immediately prepare ONE local preview of ALL requested steps. The UI asks for confirmation. '+names.map(n=>n+': '+definitions[n]).join('. '),
    parameters:{type:'object',properties:{
      steps:{type:'array',items:{type:'string',enum:names},minItems:1,maxItems:names.length},
      ...(map?{query:{type:'string',description:'Only for find_features. Literal search term.',maxLength:120}}:{}),
    },required:['steps'],additionalProperties:false},
  }}];
}
function proposalFor(calls,body){
  const tool=body.tools?.[0]?.function,call=calls.get(0);
  if(!tool||calls.size!==1||call?.name!==tool.name)throw Error();
  const allowed=tool.parameters.properties.steps.items.enum;
  const args=JSON.parse(call.args);
  if(!Array.isArray(args?.steps)||args.steps.length<1||args.steps.length>allowed.length||
     new Set(args.steps).size!==args.steps.length||Object.keys(args).some(k=>!['steps','query'].includes(k)))throw Error();
  if(!args.steps.includes('find_features')&&args.query)throw Error();
  return args.steps.map(name=>{
    if(!allowed.includes(name))throw Error();
    if(name!=='find_features')return {name};
    const q=args.query;
    if(typeof q!=='string'||!q.trim()||q.length>120||/[\x00-\x1f]/.test(q))throw Error();
    return {name,query:q.trim()};
  });
}
async function relay(response,body,start,emit){
  let size=0,buffer='',text='',started=false;
  const calls=new Map(),decoder=new TextDecoder();
  let finished=false;
  function complete(){
    if(calls.size){
      const proposal=proposalFor(calls,body);
      if(!started)start();
      emit({proposal});
    }else if(!text.trim())throw Error();
  }
  for await(const chunk of response.body){
    if((size+=chunk.length)>512000)throw Error();
    buffer+=decoder.decode(chunk,{stream:true});
    const lines=buffer.split('\n');
    buffer=lines.pop();
    for(const line of lines){
      if(!line.startsWith('data:'))continue;
      const raw=line.slice(5).trim();
      if(raw==='[DONE]')return complete();
      const data=JSON.parse(raw);
      if(data.error)throw Error();
      const choice=data.choices?.[0],delta=choice?.delta;
      if(choice?.finish_reason==='stop'||choice?.finish_reason==='tool_calls')finished=true;
      if(choice?.finish_reason==='length'||choice?.finish_reason==='content_filter')throw Error();
      for(const call of delta?.tool_calls??[]){
        const i=call.index;
        if(!body.tools||!Number.isInteger(i)||i<0||i>=5)throw Error();
        const entry=calls.get(i)??{name:'',args:''};
        entry.name+=call.function?.name??'';
        entry.args+=call.function?.arguments??'';
        if(entry.args.length>1000||entry.name.length>40)throw Error();
        calls.set(i,entry);
      }
      const part=delta?.content;
      if(typeof part==='string'&&part&&!calls.size){
        text+=part;
        if(text.length>64000)throw Error();
        if(!started){start();started=true;}
        emit({object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:{content:part},finish_reason:null}]});
      }
    }
  }
  if(finished&&!buffer.trim())return complete();
  throw Error();
}

export function gateway({database,key,http=fetch,now=()=>new Date(),freeModel='',memoryKey}) {
  // Without instructions some providers inject their own CLI persona and model name.
  const instructions=[
    'Bạn là OpenViệt AI, trợ lý trò chuyện trong OpenViệt Framework. Trả lời bằng ngôn ngữ của người dùng.',
    'Bạn chỉ nhận được tin nhắn trong cuộc trò chuyện. Không tự nhận có quyền truy cập máy tính hoặc dữ liệu ứng dụng.',
    freeModel ? `Khi được hỏi về mô hình, nêu tên mô hình được cấu hình cho cuộc trò chuyện này là ${freeModel}.`
      : 'Không có thông tin xác nhận phiên bản mô hình. Nếu được hỏi, nói rõ điều này và không đoán.',
  ].join(' ');
  const db=new DatabaseSync(database);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS daily (account TEXT, day TEXT, used INTEGER NOT NULL, PRIMARY KEY (account,day))');
  const count=db.prepare('SELECT used FROM daily WHERE account=? AND day=?');
  const memory=memoryStore(db,memoryKey);
  const reserve=db.prepare('INSERT INTO daily VALUES(?,?,1) ON CONFLICT(account,day) DO UPDATE SET used=used+1 WHERE used<? RETURNING used');
  const refund=db.prepare('UPDATE daily SET used=used-1 WHERE account=? AND day=? AND used>0');
  db.prepare("DELETE FROM daily WHERE day<date('now','-35 days')").run();
  let cached;
  const settings=(auth,ms)=>({redirect:'error',signal:AbortSignal.timeout(ms),headers:{authorization:auth,'content-type':'application/json'}});
  async function available(){
    if(cached?.expires>Date.now())return cached.ok;
    try {
      const res=await http(router+'models',settings('Bearer '+key,5000));
      const ok=res.ok && (await json(res.body,4*1024*1024)).data?.some(m=>m.id===FREE)===true;
      cached={ok,expires:Date.now()+15000};
      return ok;
    } catch {return false;}
  }
  const server=createServer({requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
    const send=(status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(data));};
    try {
      const path=req.method+' '+req.url;
      const personal=path==='POST /router/personal';
      const assistant=path==='POST /router/assistant';
      if(!assistant&&!['GET /router/v1/models','GET /router/account','POST /router/v1/chat/completions','POST /router/personal','GET /router/memory','PUT /router/memory'].includes(path))fail(404,'not_found');
      const auth=req.headers.authorization||'';
      if(!/^Bearer [^\s]+$/.test(auth))fail(401,'login_required');
      const verification=await http(access,settings(auth,10000));
      if(!verification.ok) {await verification.body?.cancel();fail(verification.status>=500?503:401,'access_denied');}
      const {account,external,issued}=await json(verification.body,4096);
      if(!/^[a-f0-9]{64}$/.test(account)||typeof external!=='boolean')fail(403,'access_denied');
      if(req.url==='/router/memory'){
        if(external)fail(403,'framework_login_required');
        if(!memory)fail(503,'memory_unavailable');
        const me=await http('http://127.0.0.1:29442/api/auth/me',settings(auth,10000));
        if(!me.ok){await me.body?.cancel();fail(403,'access_denied');}
        const {tenant_id,user_id,can_access_workbench}=await json(me.body,65536);
        if(!tenant_id||!user_id||can_access_workbench!==true)fail(403,'access_denied');
        const scope=JSON.stringify([account,tenant_id,user_id]);
        if(req.method==='GET')return send(200,memory(scope));
        if(!req.headers['content-type']?.startsWith('application/json'))fail(415,'json_required');
        const value=await json(req,350000);
        if(!value||typeof value!=='object')fail(400,'invalid_memory');
        return send(200,memory(scope,value));
      }
      const day=date.format(now());
      const remaining=()=>LIMIT-(count.get(account,day)?.used||0);
      if(path==='GET /router/account')return send(200,{limit:LIMIT,remaining:remaining(),day,issued,ready:await available(),model:FREE,providers:[...providers.keys()]});
      if(path==='GET /router/v1/models')return send(200,{object:'list',data:await available()?[{id:FREE,object:'model',owned_by:'openviet'}]:[]});
      if(!req.headers['content-type']?.startsWith('application/json'))fail(415,'json_required');
      if(assistant&&external)fail(403,'framework_login_required');
      const input=await json(req,assistant?6*1024*1024:70000);
      const body=assistant?assistantPayload(input,FREE):payload(input,personal);
      const web=assistant&&input.kind==='web';
      if(body.stream&&external)fail(400,'invalid_text_request');
      let endpoint=router+(web?'responses':'chat/completions'), credential=key;
      if(personal){
        if(external)fail(403,'framework_login_required');
        endpoint=providers.get(input.provider);
        credential=input.api_key;
        if(!endpoint || typeof credential!=='string'|| !/^[!-~]{8,1024}$/.test(credential))fail(400,'invalid_personal_provider');
      }else{
        if(!await available())fail(503,'free_provider_pending');
        if(!assistant&&!body.messages.some(m=>m.role==='system'))body.messages.unshift({role:'system',content:instructions});
        if(!assistant&&body.stream&&input.assistant===true){
          body.tools=toolsFor(input.map===true);
          body.tool_choice='auto';
          body.messages[0]={role:'system',content:instructions+' Khi người dùng cần dữ liệu cá nhân hoặc bản đồ hiện tại, gọi propose_steps ngay một lần với tất cả bước cần thiết. Không hỏi lại, không viết văn bản khi gọi. Giao diện tự hiển thị xác nhận. Không bịa kết quả. Trả lời bình thường cho câu hỏi khác.'};
        }
        if(!reserve.get(account,day,LIMIT))fail(429,'daily_limit');
      }
      let answer;
      const interrupted=new AbortController();
      res.once('close',()=>interrupted.abort());
      try{
        const opts=settings('Bearer '+credential,75000);
        const result=await http(endpoint,{...opts,signal:AbortSignal.any([opts.signal,interrupted.signal]),method:'POST',body:JSON.stringify(body)});
        if(!result.ok){await result.body?.cancel();fail(502,personal?'check_provider':'provider_unavailable');}
        if(body.stream&&result.headers.get('content-type')?.includes('text/event-stream')){
          const start=()=>{
            if(res.destroyed)throw Error();
            if(!personal)res.setHeader('X-RateLimit-Remaining',remaining());
            res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'private, no-store, no-transform','x-accel-buffering':'no'});
          };
          const emit=event=>res.write('data: '+JSON.stringify(event)+'\n\n');
          if(web)await relayWeb(result,start,emit);
          else await relay(result,body,start,emit);
          return res.end('data: [DONE]\n\n');
        }
        if(web)throw Error();
        const data=await json(result.body,512000);
        answer=data?.choices?.[0]?.message?.content;
        if(typeof answer!=='string'||!answer.trim()||answer.length>64000)fail(502,'empty_response');
      }catch{
        if(res.headersSent)return res.end('data: {"error":{"code":"stream_interrupted"}}\n\n');
        if(!personal)refund.run(account,day);
        fail(502,personal?'check_provider':'provider_unavailable');
      }
      if(!personal)res.setHeader('X-RateLimit-Remaining',remaining());
      send(200,{id:'chatcmpl-'+crypto.randomUUID(),object:'chat.completion',created:Math.floor(Date.now()/1000),model:body.model,
        choices:[{index:0,message:{role:'assistant',content:answer},finish_reason:'stop'}]});
    }catch(e){
      const known=Number.isInteger(e.status)&&e.status>=400&&e.status<=599;
      send(known?e.status:503,{error:{code:known?e.code:'unavailable',message:known?e.code:'Gateway unavailable'}});
    }
  });
  server.on('close',()=>db.close());
  return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const key=readFileSync(process.env.CREDENTIALS_DIRECTORY+'/router.key','utf8').trim();
  if(!key)throw Error('No router credential');
  const memoryKey=process.env.OV_AI_MEMORY==='1'?readFileSync(process.env.CREDENTIALS_DIRECTORY+'/memory.key'):undefined;
  gateway({key,database:process.env.STATE_DIRECTORY+'/quota.sqlite',freeModel:process.env.OV_AI_FREE_MODEL?.trim(),memoryKey}).listen(29458,'127.0.0.1');
}
