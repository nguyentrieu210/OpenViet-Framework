import type {Algorithm,GisLayer,GisClient,GisScope,Job} from './api';
import {compatible,title} from './processing';
import {prepare} from './processingQueue';

export type Link={type:'layer'|'step';id:string};
export type Step={id:string;algorithm:string;name:string;a:Link;b?:Link;parameters:Record<string,unknown>;x:number;y:number};
export type Model={id:string;name:string;revision:number;graph:{version:1;nodes:Step[]}};
const uuid=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function planSteps(nodes:Step[],algorithms:Algorithm[],layers:GisLayer[]){
  const byId=new Map(nodes.map(n=>[n.id,n])),visiting=new Set<string>(),order:Step[]=[];
  if(!nodes.length||byId.size!==nodes.length||nodes.length>12)throw Error('Mô hình cần từ 1 đến 12 bước riêng biệt.');
  const visit=(n:Step)=>{
    if(visiting.has(n.id))throw Error('Liên kết tạo vòng lặp tại '+n.name+'.');
    if(order.includes(n))return;
    visiting.add(n.id);
    const a=algorithms.find(item=>item.id===n.algorithm);
    if(!a||!title(a.id,'')||a.pair!==!!n.b)throw Error('Thiếu công cụ hoặc đầu vào tại '+n.name+'.');
    if(!n.name.trim()||n.name.trim().length>120)throw Error('Đặt tên kết quả cho từng bước.');
    for(const p of a.params){
      const v=n.parameters[p.key];
      if(v==null&&p.nullable)continue;
      if((p.type==='string'?typeof v!=='string'||!v.trim():typeof v!=='number'||!Number.isFinite(v)||
        p.type==='integer'&&!Number.isInteger(v)||v<(p.min??-Infinity)||v>(p.max??Infinity))||
        p.choices&&!p.choices.includes(v as string|number))throw Error('Kiểm tra '+p.key+' tại '+n.name+'.');
    }
    if(n.b?.id===n.a.id&&n.b.type===n.a.type)throw Error('Chọn hai nguồn khác nhau.');
    for(const r of [n.a,n.b]){
      if(!r)continue;
      if(r.type==='step'){
        const dep=byId.get(r.id);
        if(!dep)throw Error('Liên kết đến bước đã gỡ.');
        visit(dep);
      }else{
        const l=layers.find(l=>l.id===r.id);
        if(!l?.processable||!l.readable||l.featureCount==null)throw Error('Thiếu lớp hoặc quyền xử lý tại '+n.name+'.');
        const first=n.a.type==='layer'?layers.find(x=>x.id===n.a.id):undefined;
        if((r===n.a||first)&&!compatible(a.id,l,r===n.a?undefined:first))throw Error('Lớp không phù hợp tại '+n.name+'.');
      }
    }
    visiting.delete(n.id);order.push(n);
  };
  nodes.forEach(visit);
  return order;
}
function signature(l:GisLayer){return [l.id,l.sourceId,l.contentRevision,l.schemaRevision].join('/')}
type Run={graph:string;operations:string[];sent:number;requests:string[];results:string[]};
async function digest(value:unknown){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
function restore(raw:string|null,graph:string,steps:Step[]):Run{
  if(raw===null)return {graph,operations:steps.map(()=>crypto.randomUUID()),sent:0,requests:[],results:[]};
  const r:unknown=JSON.parse(raw);
  if(!record(r)||r.graph!==graph||!Array.isArray(r.operations)||r.operations.length!==steps.length||
    !r.operations.every(uuid)||new Set(r.operations).size!==steps.length||typeof r.sent!=='number'||
    !Number.isSafeInteger(r.sent)||r.sent>steps.length||!Array.isArray(r.requests)||r.requests.length!==r.sent||
    !r.requests.every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))||!Array.isArray(r.results)||
    r.results.length>r.sent||r.sent-r.results.length>1||!r.results.every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))
    throw Error('Mô hình, phiên bản nguồn hoặc nhật ký đã đổi. Đối chiếu lịch sử trước khi bắt đầu lượt mới.');
  return {graph,operations:r.operations,sent:r.sent,requests:r.requests,results:r.results};
}
type Options={model:Model;gis:Pick<GisClient,'models'|'catalog'|'processReceipt'|'process'>;scope:GisScope;
  algorithms:Algorithm[];layers:GisLayer[];storage:Storage;key:string;signal:AbortSignal;
  progress:(id:string,state:string)=>void;stop:()=>boolean};

// Never re-resolve a step to a layer by name. A prior receipt and its exact
// source revision are required before feeding any intermediate into a branch.
export async function executeModel(o:Options){
  const {gis,scope,signal,storage,key,progress,model}=o;
  const steps=planSteps(model.graph.nodes,o.algorithms,o.layers);
  const inputs=steps.flatMap(n=>[n.a,n.b]).filter((r):r is Link=>r?.type==='layer');
  const pin=await digest([model,inputs.map(r=>signature(o.layers.find(l=>l.id===r.id)!))]);
  const run=restore(storage.getItem(key),pin,steps);
  const outputs=new Map<string,Job>();
  const persist=()=>storage.setItem(key,JSON.stringify(run));
  for(const [i,n] of steps.entries()){
    if(o.stop())return false;
    progress(n.id,'Đang kiểm tra');
    const project=await gis.catalog(scope,signal);
    const current=(await gis.models(scope,signal)).find(m=>m.id===model.id);
    if(!project.edit||JSON.stringify(current)!==JSON.stringify(model))throw Error('Quyền hoặc phiên bản mô hình đã đổi. Mở lại mô hình.');
    function source(ref:Link){
      const job=ref.type==='step'?outputs.get(ref.id):undefined;
      const layer=project.layers.find(l=>l.id===(ref.type==='step'?job?.output:ref.id));
      if(!layer||!layer.readable||!layer.processable||
        (job?layer.sourceId!==job.source||layer.contentRevision!==job.version:
          signature(layer)!==signature(o.layers.find(l=>l.id===ref.id)!)))throw Error('Nguồn đã đổi hoặc mất quyền tại '+n.name+'.');
      return layer;
    }
    const plan=await prepare({input:source(n.a),overlay:n.b?source(n.b):undefined,algorithm:o.algorithms.find(a=>a.id===n.algorithm)!,
      parameters:n.parameters,name:n.name,operation:run.operations[i]});
    signal.throwIfAborted();
    if(o.stop())return false;
    if(i<run.sent&&run.requests[i]!==plan.digest)throw Error('Nguồn yêu cầu đã đổi tại '+n.name+'.');
    let job=i<run.sent?await gis.processReceipt(scope,plan,signal):undefined;
    if(!job){
      if(i<run.results.length)throw Error('Không tìm thấy biên nhận cũ trong 50 tác vụ gần nhất. Kiểm tra lịch sử.');
      if(o.stop())return false;
      run.sent=i+1;run.requests[i]=plan.digest;persist();
      progress(n.id,'Đang chạy');
      job=await gis.process(scope,plan,signal);
    }
    if(job.status!=='succeeded'||!job.output){
      progress(n.id,job.status==='running'||job.status==='queued'?'Đang chờ':'Chưa hoàn tất');
      throw Error('Xem lịch sử tác vụ của '+n.name+' rồi tiếp tục cùng lượt.');
    }
    const result=await digest([job.id,job.output,job.source,job.version,plan.digest]);
    if(run.results[i]&&run.results[i]!==result)throw Error('Kết quả cũ không khớp tại '+n.name+'.');
    run.results[i]=result;persist();
    outputs.set(n.id,job);progress(n.id,'Đã tạo');
  }
  storage.removeItem(key);return true;
}
