import {useEffect,useRef,useState} from 'react';
import type {Algorithm,GisScope} from './api';
import {GisError} from './api';
import {useGis} from './projectModel';
import {title,caption} from './processing';
import {executeModel,planSteps,type Link,type Model,type Step} from './processingModel';
import type {Line} from './processingQueue';

const blank=():Model=>({id:'',name:'Mô hình mới',revision:0,graph:{version:1,nodes:[]}});
const ref=(r:Link)=>r.type+'/'+r.id;
const readable=(e:unknown)=>e instanceof Error?e.message:'Không thể tải mô hình.';
function fromBatch(batch:Line[]){
  const model=blank();
  model.graph.nodes=batch.map(({request:r},i)=>({
    id:crypto.randomUUID(),name:r.name,algorithm:r.algorithm.id,parameters:r.parameters,
    a:{type:'layer',id:r.input.id},b:r.overlay?{type:'layer',id:r.overlay.id}:undefined,
    x:30,y:40+i*90
  }));
  return model;
}
type Props={scope:GisScope;algorithms:Algorithm[];batch:Line[];locked:boolean;
  run:(task:(s:AbortSignal)=>Promise<void>)=>Promise<void>;busy:boolean;dirty:(changed:boolean)=>void};

export function ProcessingModeler({scope,algorithms,batch,locked,run,busy,dirty}:Props){
  const m=useGis();
  const inputs=m.layers.map(l=>l.meta).filter(l=>l.readable&&l.processable);
  const [models,list]=useState<Model[]>([]);
  const [model,set]=useState(()=>fromBatch(batch));
  const [selected,select]=useState('');
  const [message,note]=useState('');
  const [report,progress]=useState<Record<string,string>>({});
  const [running,mark]=useState(false);
  const [pending,resume]=useState(false);
  const stop=useRef(false);
  const nodes=model.graph.nodes;
  const active=nodes.find(n=>n.id===selected)??nodes[0];
  const algo=algorithms.find(a=>a.id===active?.algorithm);
  const key=m.reviewKey+':processing:model:v1:'+model.id;
  const different=!model.id?nodes.length>0:JSON.stringify(models.find(v=>v.id===model.id))!==JSON.stringify(model);
  useEffect(()=>{dirty(different)},[different,dirty]);
  useEffect(()=>{void run(async signal=>{
    const all=await m.gis.models(scope,signal);
    if(!signal.aborted)list(all);
  })},[]);
  useEffect(()=>{
    try{resume(!!model.id&&sessionStorage.getItem(key)!==null)}catch{note('Cần bật bộ nhớ phiên để đối soát mô hình.')}
  },[key,model.id]);
  let problem='',steps:Step[]=[];
  try{steps=planSteps(nodes,algorithms,inputs)}catch(e){problem=readable(e)}
  const depth=new Map<string,number>();
  for(const n of steps)depth.set(n.id,1+Math.max(0,...[n.a,n.b].map(r=>r?.type==='step'?depth.get(r.id)??0:0)));
  const grid=steps.map((n,i)=>({n,x:12+155*((depth.get(n.id)??1)-1),y:10+52*steps.slice(0,i).filter(s=>depth.get(s.id)===depth.get(n.id)).length}));
  function update(next:Model){set(next);note('');progress({})}
  function patch(node:Step,values:Partial<Step>){
    update({...model,graph:{version:1,nodes:nodes.map(n=>n===node?{...n,...values}:n)}});
  }
  function open(id:string){
    if(different&&!window.confirm('Bỏ thay đổi chưa lưu của mô hình này?'))return;
    const v=models.find(v=>v.id===id)??blank();
    update(v);select('');
  }
  const refs:Link[]=[...inputs.map(l=>({type:'layer' as const,id:l.id})),...nodes.map(n=>({type:'step' as const,id:n.id}))];
  const name=(r:Link)=>r.type==='layer'?inputs.find(l=>l.id===r.id)?.name??'Lớp không khả dụng':
    'Bước '+(nodes.findIndex(n=>n.id===r.id)+1)+' · '+(nodes.find(n=>n.id===r.id)?.name??'Đã gỡ');
  function add(id:string){
    const a=algorithms.find(a=>a.id===id);
    if(!a||!refs.length||nodes.length>=12)return;
    const first:Link=active?{type:'step',id:active.id}:refs[0];
    const node:Step={id:crypto.randomUUID(),name:title(a.id)+' '+(nodes.length+1),algorithm:a.id,
      a:first,b:a.pair?refs.find(r=>ref(r)!==ref(first)):undefined,
      parameters:Object.fromEntries(a.params.map(p=>[p.key,p.initial==null?(p.key==='distance_meters'?100:null):p.type==='string'?p.initial:Number(p.initial)])),
      x:active?Math.min(active.x+230,5000):30,y:40+nodes.length*90};
    update({...model,graph:{version:1,nodes:[...nodes,node]}});select(node.id);
  }
  function save(copy:boolean){
    if(problem||locked||busy)return;
    void run(async signal=>{
      note('');
      try{
        const next=await m.gis.saveModel(scope,{...model,id:copy?'':model.id},signal);
        if(signal.aborted)return;
        list(v=>[next,...v.filter(a=>a.id!==next.id)]);update(next);note('Đã lưu phiên bản '+next.revision);
      }catch(e){
        if(e instanceof GisError&&(e.status===409||!e.status)){
          list(await m.gis.models(scope,signal));
          note(e.status===409?'Phiên bản đã đổi. Chọn Mở lại hoặc lưu thành bản sao.':'Chưa rõ kết quả lưu. Kiểm tra danh sách trước khi lưu tiếp.');
        }else throw e;
      }
    });
  }
  function execute(){
    if(!m.reviewKey||!model.id||busy||different||locked||problem)return;
    if(!window.confirm((pending?'Tiếp tục':'Chạy')+' '+model.name+' · '+steps.length+' bước trên toàn lớp? Các lớp đã tạo vẫn được giữ nếu dừng.'))return;
    stop.current=false;progress({});note('');mark(true);
    void run(async signal=>{
      try{
        const ok=await executeModel({gis:m.gis,scope,model,layers:inputs,algorithms,signal,key,storage:sessionStorage,
          stop:()=>stop.current,progress:(id,state)=>progress(v=>({...v,[id]:state}))});
        note(ok?'Hoàn tất '+steps.length+' bước.':'Đã dừng giữa các bước.');
      }finally{
        mark(false);
        if(!signal.aborted){m.refresh();resume(sessionStorage.getItem(key)!==null)}
      }
    });
  }
  return <section className="ovg-model" aria-label="Mô hình xử lý">
    <div className="ovg-model-bar">
      <select disabled={busy} aria-label="Mở mô hình" value={model.id} onChange={e=>open(e.target.value)}>
        <option value="">Mô hình mới</option>
        {models.map(v=><option key={v.id} value={v.id}>{v.name} · v{v.revision}</option>)}
      </select>
      {model.id&&<button disabled={busy} onClick={()=>open(model.id)}>Mở lại</button>}
      <input disabled={busy||locked} aria-label="Tên mô hình" maxLength={120} value={model.name} onChange={e=>update({...model,name:e.target.value})}/>
      <button disabled={busy||locked||!!problem||!model.name.trim()||!different||pending} onClick={()=>save(false)}>Lưu mô hình</button>
      {model.id&&<button disabled={busy||locked||!!problem||!model.name.trim()} onClick={()=>save(true)}>Lưu bản sao</button>}
    </div>
    {grid.length>1&&<div className="ovg-model-graph" aria-label="Sơ đồ các nhánh">
      <svg width={Math.max(...grid.map(p=>p.x))+138} height={Math.max(...grid.map(p=>p.y))+44}>
        {grid.flatMap(({n,x,y})=>[n.a,n.b].map(r=>{
          const p=r?.type==='step'?grid.find(g=>g.n.id===r.id):undefined;
          return p&&<path key={n.id+p.n.id} d={`M${p.x+126},${p.y+16} H${x-15} V${y+16} H${x} m-5,-4 l5,4 -5,4`} fill="none" stroke="currentColor"/>;
        }))}
        {grid.map(({n,x,y})=><g key={n.id} transform={'translate('+x+' '+y+')'} onClick={()=>!busy&&select(n.id)}>
          <title>{n.name}</title>
          <rect width="126" height="32" rx="4" stroke={n===active?'var(--ov-action)':'var(--border-subtle)'} fill="var(--surface-primary,Canvas)"/>
          <text x="8" y="20" fontSize="12" fill="currentColor">{nodes.indexOf(n)+1} · {n.name.length>13?n.name.slice(0,12)+'…':n.name}</text>
        </g>)}
      </svg>
    </div>}
    <div className="ovg-model-grid">
      <div>
        <select aria-label="Thêm bước" value="" disabled={busy||locked||nodes.length>=12||!refs.length} onChange={e=>add(e.target.value)}>
          <option disabled value="">+ Thêm bước · {nodes.length}/12</option>
          {algorithms.filter(a=>title(a.id,'')).map(a=><option key={a.id} value={a.id}>{title(a.id)}</option>)}
        </select>
        {!nodes.length&&<small>Chọn công cụ để thêm bước đầu tiên hoặc ghép các tác vụ từ Lô.</small>}
        <ol>{nodes.map((n,i)=><li key={n.id}>
          <button disabled={busy} aria-pressed={n===active} onClick={()=>select(n.id)}>
            <small>{[n.a,n.b].map(r=>r&&name(r)).filter(Boolean).join(' + ')}</small>
            <strong>{i+1} · {n.name}</strong><small>{title(n.algorithm)} {report[n.id]&&' · '+report[n.id]}</small>
          </button>
        </li>)}</ol>
      </div>
      {active&&algo&&<fieldset disabled={busy||locked}>
        <label>Đầu ra<input value={active.name} maxLength={120} onChange={e=>patch(active,{name:e.target.value})}/></label>
        {(['a','b'] as const).map(k=>k==='b'&&!algo.pair?null:<label key={k}>{k==='a'?'Nguồn A':'Nguồn B'}
          <select value={active[k]?ref(active[k]!):''} onChange={e=>patch(active,{[k]:refs.find(r=>ref(r)===e.target.value)})}>
            <option disabled value="">Chọn đầu vào</option>
            {refs.filter(r=>r.type==='layer'||r.id!==active.id).map(r=><option key={ref(r)} value={ref(r)}>{name(r)}</option>)}
          </select></label>)}
        {algo.params.map(p=>{
          const value=String(active.parameters[p.key]??'');
          const change=(s:string)=>patch(active,{parameters:{...active.parameters,[p.key]:s===''?null:p.type==='string'?s:Number(s)}});
          const layer=active.a.type==='layer'&&inputs.find(l=>l.id===active.a.id);
          return <label key={p.key}>{layer?caption(p,layer):p.key}
            {p.choices?<select value={value} onChange={e=>change(e.target.value)}><option value="">Chọn…</option>
              {p.choices.map(v=><option key={v}>{v}</option>)}</select>:
              <input type={p.type==='string'?'text':'number'} min={p.min} max={p.max} step={p.type==='integer'?1:'any'} value={value} onChange={e=>change(e.target.value)}/>}
          </label>;
        })}
        <button disabled={nodes.some(n=>[n.a,n.b].some(r=>r?.type==='step'&&r.id===active.id))}
          onClick={()=>update({...model,graph:{version:1,nodes:nodes.filter(n=>n!==active)}})}>Gỡ bước</button>
      </fieldset>}
    </div>
    {message&&<small role="status">{message}</small>}
    <div className="ovg-create-actions">
      <small>{problem||'Thứ tự chạy · '+steps.map(n=>nodes.indexOf(n)+1).join(' → ')}{different?' · Chưa lưu':''}</small>
      {pending&&!busy&&<button onClick={()=>{
        if(window.confirm('Đã kiểm tra lịch sử? Bỏ nhật ký sẽ mất khả năng tiếp tục lượt này. Các lớp đã tạo vẫn còn.')){
          sessionStorage.removeItem(key);resume(false);progress({});
        }
      }}>Bỏ lượt dở</button>}
      {running?<button onClick={()=>{stop.current=true;note('Đang chờ bước hiện tại hoàn tất…')}}>Dừng sau bước này</button>:
        <button disabled={busy||locked||!!problem||different||!model.id||!m.reviewKey} onClick={execute}>{pending?'Tiếp tục mô hình':'Chạy mô hình'}</button>}
    </div>
  </section>;
}
