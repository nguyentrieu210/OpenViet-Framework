import {useEffect,useRef,useState,type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {GisError,type Algorithm,type GisLayer,type GisScope,type Job,type Parameter} from './api';
import {caption,compatible,fields,parameters,title} from './processing';
import {useGis} from './projectModel';
import {describe} from './useProject';
import {normalizeSearchText} from '../registries';
import './processing.css';

type Props={scope:GisScope;expire:()=>void};
const states={queued:'Đang chờ',running:'Đang chạy',succeeded:'Hoàn tất',failed:'Thất bại',cancelled:'Đã hủy'};
const options:Record<string,string>={intersects:'Giao nhau',within:'Nằm trong',contains:'Chứa',touches:'Tiếp xúc',
  overlaps:'Chồng lấn',crosses:'Cắt qua',equals:'Trùng nhau',left:'Giữ tất cả',inner:'Chỉ giữ dòng khớp',
  all:'Mọi kết quả',first:'Kết quả đầu',distance_band:'Theo khoảng cách',k_nearest:'Láng giềng gần nhất'};
function describeLayer(layer:GisLayer){
  return layer.name+' · '+layer.geometryType+' · EPSG:'+layer.nativeCrs;
}
function Param({a,p,layer,weight,setWeight}:{a:Algorithm;p:Parameter;layer:GisLayer;weight:string;setWeight:(s:string)=>void}){
  if(a.id==='hotspot'&&((weight==='k_nearest'&&p.key==='distance')||(weight==='distance_band'&&p.key==='neighbours')))return null;
  const required=!p.nullable||p.key==='distance';
  const name='param-'+p.key;
  const initial=p.initial??(p.key==='distance_meters'?'100':'');
  const field=['field','group_by_field'].includes(p.key);
  return <label>{caption(p,layer)}
    {p.choices||field?<select name={name} required={required} defaultValue={initial}
      onChange={e=>{if(p.key==='weights')setWeight(e.target.value)}}>
      {!initial&&<option value="">{required?'Chọn…':'Tất cả'}</option>}
      {field?fields(layer,a).map(f=><option key={f.id} value={f.id}>{f.name}</option>):
        p.choices?.map(c=><option key={c} value={c}>{p.key==='target_srid'?'EPSG:'+c:options[c]??c}</option>)}
    </select>:p.type==='string'?<input name={name} required={required} defaultValue={initial} minLength={p.min} maxLength={p.max}/>:
      <input name={name} type="number" required={required} min={p.min} max={p.max} defaultValue={initial} step={p.type==='integer'?1:'any'}/>}
  </label>;
}

export function ProjectProcessing(props:Props){
  const m=useGis();
  const [visible,show]=useState(false);
  const last=useRef({key:'',id:''});
  return <div className="ovg-project-tools">
    <button type="button" disabled={m.loading||m.busy||!!m.doc.pending||m.doc.working} onClick={()=>show(true)}>Công cụ PostGIS</button>
    {visible&&createPortal(<Toolbox last={last} {...props} close={()=>show(false)}/>,document.body)}
  </div>;
}
export function Toolbox({scope,expire,close,last}:Props&{close:()=>void;last:{current:{key:string;id:string}}}){
  const m=useGis();
  const {gis}=m;
  const dialog=useRef<HTMLDialogElement>(null);
  const controller=useRef<AbortController|null>(null);
  const [list,setList]=useState<Algorithm[]>([]);
  const [jobs,setJobs]=useState<Job[]>([]);
  const [history,showHistory]=useState(false);
  const [recent,onlyRecent]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,warn]=useState('');
  const [query,search]=useState('');
  const [current,select]=useState('');
  const [source,choose]=useState(m.layer?.meta.id);
  const [weight,setWeight]=useState('distance_band');
  const matches=list.filter(a=>normalizeSearchText(title(a.id)+' '+a.id+' '+a.name).includes(normalizeSearchText(query)));
  const a=matches.find(item=>item.id===current)??matches[0];
  const layers=m.layers.map(l=>l.meta);
  const inputs=a?layers.filter(l=>compatible(a.id,l)):[];
  const input=inputs.find(l=>l.id===source)??inputs[0];
  const overlays=a&&input&&a.pair?layers.filter(l=>compatible(a.id,l,input)):[];
  const locked=!m.doc.allowed||m.busy||m.loading||!!m.doc.pending||m.doc.working;
  async function run(task:(s:AbortSignal)=>Promise<void>,write=false){
    if(controller.current)return;
    const c=new AbortController();
    controller.current=c;setBusy(true);warn('');
    try{await task(c.signal)}
    catch(e){
      if(c.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){expire();return}
      warn((e instanceof GisError&&e.status===403?'Không có quyền thực hiện thao tác này.':describe(e))+
        (write?' Kiểm tra lịch sử trước khi chạy lại.':''));
    }finally{if(controller.current===c){controller.current=null;setBusy(false)}}
  }
  function load(history:boolean){
    showHistory(history);
    void run(async signal=>{
      if(history){
        const data=await gis.jobs(scope,signal);
        if(signal.aborted)return;
        setJobs(data);onlyRecent(false);
        if(!locked&&data.some(j=>j.output&&!layers.some(l=>l.id===j.output)))m.refresh();
      }else{
        const data=await gis.algorithms(scope,signal);
        if(!signal.aborted)setList(data);
      }
    });
  }
  useEffect(()=>{
    const el=dialog.current!;el.showModal();load(false);
    return ()=>{controller.current?.abort();controller.current=null;el.close()};
  },[]);
  useEffect(()=>setWeight('distance_band'),[a?.id,input?.id]);
  function receipt(job:Job,signal:AbortSignal){
    if(signal.aborted)return;
    setJobs(old=>[job,...old.filter(j=>j.id!==job.id)].slice(0,50));
    onlyRecent(true);showHistory(true);
    if(job.status==='succeeded')m.refresh();
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!a||!input||locked||busy)return;
    const data=new FormData(e.currentTarget);
    const overlay=overlays.find(l=>l.id===data.get('overlay'));
    const plan={algorithm:a,input,overlay,parameters:parameters(a,data),name:String(data.get('output')).trim()};
    if(!plan.name){warn('Nhập tên lớp kết quả.');return}
    const key=JSON.stringify([plan.algorithm.id,input.id,input.contentRevision,input.schemaRevision,
      overlay?.id,overlay?.contentRevision,overlay?.schemaRevision,plan.parameters,plan.name]);
    if(last.current.key!==key)last.current={key,id:crypto.randomUUID()};
    const operation=last.current.id;
    void run(async signal=>{
      const job=await gis.process(scope,{...plan,operation},signal);
      if(!signal.aborted)last.current.key='';
      receipt(job,signal);
    },true);
  }
  function change(job:Job,action:'cancel'|'retry'){
    if(locked||busy)return;
    void run(async signal=>receipt(await gis.changeJob(scope,job,action,signal),signal),true);
  }
  return <dialog className="ovg-create ovg-process" aria-label="Hộp công cụ PostGIS" ref={dialog} onCancel={e=>{e.preventDefault();close()}}>
    <header><h2>Phân tích không gian</h2>
      <button disabled={busy} aria-pressed={!history} onClick={()=>load(false)}>Công cụ ({list.length})</button>
      <button disabled={busy} aria-pressed={history} onClick={()=>load(true)}>Lịch sử</button>
      <button aria-label="Đóng" onClick={close}>✕</button></header>
    {error&&<p role="alert">{error}</p>}
    {busy&&<div role="status">Đang xử lý trên máy chủ…</div>}
    {history?<section>
      <div className="ovg-create-actions"><small>{recent?'Kết quả vừa nhận · Làm mới để xem lịch sử':'50 tác vụ gần nhất'}</small><button disabled={busy||m.loading} onClick={()=>load(true)}>Làm mới</button></div>
      {!busy&&!error&&!jobs.length&&<small>Chưa có tác vụ.</small>}
      {jobs.map(j=><article key={j.id}>
        <div><strong>{j.name}</strong><small>{title(j.algorithm)} · {new Date(j.at).toLocaleString('vi-VN')}</small></div>
        <span>{states[j.status]}{j.count!==null?' · '+j.count+' đối tượng':''}{j.error?' · '+j.error:''}</span>
        {j.output&&<button disabled={m.loading||!layers.some(l=>l.id===j.output&&l.readable)} onClick={()=>{m.activate(j.output!);m.open('map');close()}}>Xem lớp</button>}
        {!locked&&!j.output&&j.error!=='RECOVERY_QUARANTINED'&&(j.status==='running'||j.status==='queued'?<button disabled={busy} onClick={()=>change(j,'cancel')}>Hủy</button>:
          <button disabled={busy} onClick={()=>change(j,'retry')}>Chạy lại</button>)}
      </article>)}
    </section>:<main>
      <aside><input type="search" aria-label="Tìm công cụ" placeholder="Tìm công cụ…" value={query} onChange={e=>search(e.target.value)}/>
        <div>{matches.map(item=><button key={item.id} title={item.name} aria-pressed={item===a} onClick={()=>select(item.id)}>{title(item.id,item.name)}</button>)}</div>
      </aside>
      {!a?<section>{busy?'':'Không có công cụ phù hợp.'}</section>:<form key={a.id} onSubmit={submit}>
        <div><h2>{title(a.id,a.name)}</h2><small>{a.name} · {a.provider}</small></div>
        {!input?<small>Chưa có lớp dữ liệu phù hợp trong dự án.</small>:<>
          <fieldset disabled={busy||locked}>
            <label>Lớp đầu vào<select value={input.id} onChange={e=>choose(e.target.value)}>
              {inputs.map(l=><option value={l.id} key={l.id}>{describeLayer(l)}</option>)}</select></label>
            <small>Toàn lớp · {input.featureCount?.toLocaleString('vi-VN')} đối tượng, kể cả phần chưa tải.</small>
            {a.pair&&<label>Lớp thứ hai<select key={input.id} name="overlay" required>
              {!overlays.length&&<option value="">Cần lớp phù hợp cùng hệ tọa độ</option>}
              {overlays.map(l=><option value={l.id} key={l.id}>{describeLayer(l)}</option>)}</select></label>}
            {a.params.map(p=><Param key={input.id+p.key} a={a} p={p} layer={input} weight={weight} setWeight={setWeight}/>)}
            <label>Tên lớp kết quả<input key={input.id} name="output" required maxLength={120} defaultValue={(title(a.id,a.name)+' · '+input.name).slice(0,120)}/></label>
          </fieldset>
          <div className="ovg-create-actions"><small>{m.doc.allowed?'Giữ nguyên lớp gốc':'Cần quyền sửa dự án'}</small>
            <button type="submit" disabled={locked||busy||a.pair&&!overlays.length}>Chạy và tạo lớp</button></div>
        </>}
      </form>}
    </main>}
  </dialog>;
}
