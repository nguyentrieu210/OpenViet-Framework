import {LocalGeometry} from './LocalGeometry';
import {useMemo,useEffect,useRef,useState,type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {GisError,type Algorithm,type GisLayer,type GisScope,type Job,type Parameter} from './api';
import {caption,compatible,fields,parameters,title} from './processing';
import {useGis} from './projectModel';
import {describe} from './useProject';
import {normalizeSearchText} from '../registries';
import {alias,append,available,prepare,readLog,remember,reserve,resolveLog,savedIds,type Line} from './processingQueue';
import {ProcessingModeler} from './ProcessingModeler';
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
  return <div className="ovg-project-tools">
    <button type="button" disabled={m.loading||m.busy||!!m.doc.pending||m.doc.working} onClick={()=>show(true)}>Công cụ PostGIS</button>
    {visible&&createPortal(<Toolbox {...props} close={()=>show(false)}/>,document.body)}
  </div>;
}
export function Toolbox({scope,expire,close,openModel}:Props&{close:()=>void;openModel?:boolean}){
  const m=useGis();
  const {gis}=m;
  const dialog=useRef<HTMLDialogElement>(null);
  const controller=useRef<AbortController|null>(null);
  const [list,setList]=useState<Algorithm[]>([]);
  const [jobs,setJobs]=useState<Job[]>([]);
  const [model,modelBatch]=useState<Line[]|null>(null);
  const [changed,markChanged]=useState(false);
  function switchTab(){
    if(changed&&!window.confirm('Bỏ các thay đổi chưa lưu của mô hình?'))return false;
    setLocal(false);markChanged(false);modelBatch(null);return true;
  }
  const [local,setLocal]=useState(false);
  const [history,showHistory]=useState(false);
  const [batch,showBatch]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,warn]=useState('');
  const [query,search]=useState('');
  const [current,select]=useState('');
  const [source,choose]=useState(m.layer?.meta.id);
  const [weight,setWeight]=useState('distance_band');
  const [mode,filter]=useState('all');
  const [rows,replace]=useState<Line[]>([]);
  const [progress,report]=useState('');
  const stop=useRef(false);
  const key=m.reviewKey+':processing:v1';
  const [stars,star]=useState(()=>savedIds(key+':stars'));
  const [recent,used]=useState(()=>savedIds(key+':recent'));
  const [pending,mark]=useState<string[]>([]);
  const logKey=key+':sent';
  const layers=m.layers.map(l=>l.meta);
  const locked=!m.doc.allowed||m.busy||m.loading||!!m.doc.pending||m.doc.working||!!m.doc.dirty;
  const catalog=useMemo(()=>m.doc.allowed?list.map(a=>({a,inputs:available(a,layers)})).filter(r=>r.inputs.length):[],[list,m.layers,m.doc.allowed]);
  const matches=catalog.filter(({a})=>{
    if(mode==='star'&&!stars.includes(a.id)||mode==='recent'&&!recent.includes(a.id))return false;
    const text=normalizeSearchText([title(a.id),alias(a.id),a.id,a.name,a.provider].join(' '));
    return normalizeSearchText(query).split(/\s+/).every(word=>text.includes(word));
  });
  if(mode==='recent')matches.sort((x,y)=>recent.indexOf(x.a.id)-recent.indexOf(y.a.id));
  const match=matches.find(item=>item.a.id===current)??matches[0],a=match?.a;
  const inputs=match?.inputs??[];
  const input=inputs.find(l=>l.id===source)??inputs[0];
  const overlays=a&&input&&a.pair?layers.filter(l=>compatible(a.id,l,input)):[];
  function toggleStar(id:string){
    const next=stars.includes(id)?stars.filter(s=>s!==id):[id,...stars];
    star(next);remember(key+':stars',next);
  }
  function updateLog(){mark(Object.values(readLog(logKey,sessionStorage)))}
  async function run(task:(s:AbortSignal)=>Promise<void>){
    if(controller.current)return;
    const c=new AbortController();
    controller.current=c;setBusy(true);warn('');
    try{await task(c.signal)}
    catch(e){
      if(c.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){expire();return}
      warn(e instanceof GisError?describe(e):e instanceof Error?e.message:'Không thực hiện được tác vụ.');
    }finally{if(controller.current===c){controller.current=null;setBusy(false);report('')}}
  }
  function load(history:boolean,startModel=false){
    if(controller.current)return;
    showHistory(history);showBatch(false);
    void run(async signal=>{
      if(history){
        const data=await gis.jobs(scope,signal);
        if(signal.aborted)return;
        setJobs(data);
        replace(old=>old.map(line=>{
          const job=data.find(j=>j.op===line.request.operation&&line.job?.id===j.id);
          return job?{...line,job}:line;
        }));
        if(!locked&&data.some(j=>j.output&&!layers.some(l=>l.id===j.output)))m.refresh();
      }else{
        const data=await gis.algorithms(scope,signal);
        if(!signal.aborted){
          setList(data);
          if(startModel){
            if(data.length)modelBatch([]);
            else warn('Chưa có thuật toán được cấp cho dự án này.');
          }
        }
      }
      if(!signal.aborted)updateLog();
    });
  }
  useEffect(()=>{
    const el=dialog.current!;el.showModal();load(false,openModel);
    return ()=>{controller.current?.abort();controller.current=null;el.close()};
  },[]);
  useEffect(()=>setWeight('distance_band'),[a?.id,input?.id]);
  function leave(){
    if(controller.current)return;
    if(changed&&!window.confirm('Bỏ các thay đổi chưa lưu của mô hình?'))return;
    if(rows.some(r=>r.state==='draft'||r.state==='rejected')&&!window.confirm('Đóng và bỏ các cấu hình chưa gửi trong lô?'))return;
    close();
  }
  function stage(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!a||!input||locked||busy)return;
    const form=e.currentTarget;
    const data=new FormData(form),overlay=overlays.find(l=>l.id===data.get('overlay'));
    const name=String(data.get('output')??'').trim();
    const addOnly=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='append';
    void run(async signal=>{
      if(!m.reviewKey)throw Error('Thiếu tài khoản để đối soát tác vụ.');
      const prepared=await prepare({algorithm:a,input,overlay,parameters:parameters(a,data),name,operation:crypto.randomUUID()});
      if(signal.aborted)return;
      const old=readLog(logKey,sessionStorage)[prepared.digest];
      const expanded=append(rows,old?{...prepared,operation:old}:prepared);
      if(old)expanded[expanded.length-1].state='unknown';
      replace(expanded);
      if(!addOnly||old)showBatch(true);
    });
  }
  function receive(job:Job){
    setJobs(old=>[job,...old.filter(j=>j.id!==job.id)].slice(0,50));
    used(previous=>{
      const next=[job.algorithm,...previous.filter(id=>id!==job.algorithm)].slice(0,10);
      remember(key+':recent',next);return next;
    });
  }
  function dispatch(lines:Line[],verify=false){
    if(!lines.length||busy||locked)return;
    stop.current=false;
    void run(async signal=>{
      let refresh=false;
      for(const [i,row] of lines.entries()){
        if(signal.aborted||stop.current)break;
        const r=row.request,op=r.operation;
        const update=(patch:Partial<Line>)=>replace(prev=>prev.map(l=>l.request.operation===op?{...l,...patch}:l));
        report((verify?'Đối soát ':'Đang chạy ')+(i+1)+' / '+lines.length+' · '+r.name);
        if(!verify){
          const permitted=catalog.find(item=>item.a.id===r.algorithm.id);
          if(!permitted?.inputs.some(l=>l.id===r.input.id&&l.contentRevision===r.input.contentRevision&&l.schemaRevision===r.input.schemaRevision&&l.sourceId===r.input.sourceId)||
              r.overlay&&!layers.some(l=>l.id===r.overlay!.id&&l.sourceId===r.overlay!.sourceId&&l.contentRevision===r.overlay!.contentRevision&&l.schemaRevision===r.overlay!.schemaRevision&&compatible(r.algorithm.id,l,r.input))){
            update({error:'Nguồn hoặc quyền đã đổi. Hãy cấu hình lại.'});continue;
          }
          reserve(logKey,r,sessionStorage);updateLog();update({state:'unknown',error:undefined});
        }
        try{
          const job=verify?await gis.processReceipt(scope,r,signal):await gis.process(scope,r,signal);
          if(signal.aborted)return;
          if(!job){update({error:'Chưa thấy trong 50 tác vụ gần nhất.'});continue}
          receive(job);update({state:'received',job,error:undefined});
          if(job.status==='succeeded')refresh=true;
          resolveLog(logKey,[op],sessionStorage);updateLog();
        }catch(e){
          if(signal.aborted)return;
          if(e instanceof GisError&&[401,403].includes(e.status))throw e;
          const rejected=!verify&&row.state!=='unknown'&&e instanceof GisError&&[400,409,422].includes(e.status);
          if(rejected){resolveLog(logKey,[op],sessionStorage);updateLog()}
          update({state:rejected?'rejected':'unknown',error:e instanceof GisError?describe(e):'Kiểm tra lịch sử trước khi gửi lại.'});
        }
      }
      if(refresh&&!signal.aborted)m.refresh();
    });
  }
  function change(job:Job,action:'cancel'|'retry'){
    if(locked||busy)return;
    void run(async signal=>{
      const next=await gis.changeJob(scope,job,action,signal);
      if(signal.aborted)return;
      receive(next);
      replace(old=>old.map(r=>r.job?.id===job.id?{...r,job:next}:r));
      if(next.status==='succeeded')m.refresh();
    });
  }
  const todo=rows.filter(row=>row.state==='draft');
  function action(j:Job){
    if(j.output)return <button disabled={busy||m.loading||!layers.some(l=>l.id===j.output&&l.readable)} onClick={()=>{
      if(rows.some(r=>r.state==='draft')&&!window.confirm('Bỏ cấu hình chưa gửi và mở lớp?'))return;
      m.activate(j.output!);m.open('map');close()
    }}>Xem lớp</button>;
    if(locked||j.error==='RECOVERY_QUARANTINED')return null;
    if(j.status==='running'||j.status==='queued')return <button disabled={busy} onClick={()=>change(j,'cancel')}>Hủy</button>;
    if(j.status==='failed'||j.status==='cancelled')return <button disabled={busy} onClick={()=>change(j,'retry')}>Chạy lại</button>;
    return null;
  }
  return <dialog className="ovg-create ovg-process" aria-label="Hộp công cụ PostGIS" ref={dialog}
    onCancel={e=>{e.preventDefault();leave()}}>
    <header><h2>Phân tích không gian</h2>
      <button disabled={busy} aria-pressed={local} onClick={()=>{if(switchTab()){showHistory(false);showBatch(false);warn('');setLocal(true)}}}>Trên máy</button>
      <button disabled={busy} aria-pressed={!local&&!model&&!history&&!batch} onClick={()=>switchTab()&&load(false)}>Công cụ ({catalog.length})</button>
      <button disabled={busy} aria-pressed={!model&&batch} onClick={()=>{if(!switchTab())return;showHistory(false);showBatch(true);warn('')}}>Lô ({rows.length})</button>
      <button disabled={busy||!list.length} aria-pressed={!!model} onClick={()=>{if(!model){setLocal(false);warn('');modelBatch([])}}}>Mô hình</button>
      <button disabled={busy} aria-pressed={!model&&history} onClick={()=>switchTab()&&load(true)}>Lịch sử</button>
      <button aria-label="Đóng" disabled={busy} onClick={leave}>✕</button></header>
    {error&&<p role="alert">{error}</p>}
    {!!pending.length&&<div className="ovg-sent">{pending.length} lần gửi cần đối soát. Xem lịch sử hoặc nhập lại cùng cấu hình để kiểm tra mã cũ.</div>}
    {busy&&!model&&<div role="status">{progress||'Đang xử lý trên máy chủ…'}</div>}
    {local?<LocalGeometry/>:model?<ProcessingModeler scope={scope} algorithms={list} batch={model} locked={locked} run={run} busy={busy} dirty={markChanged}/>:history?<section>
      <div className="ovg-create-actions"><small>50 tác vụ gần nhất</small><button disabled={busy||m.loading} onClick={()=>load(true)}>Làm mới</button></div>
      {!busy&&!error&&!jobs.length&&<small>Chưa có tác vụ.</small>}
      {jobs.map(j=><article key={j.id}>
        <div><strong>{j.name}</strong><small>{title(j.algorithm)} · {new Date(j.at).toLocaleString('vi-VN')}</small>
          <details><summary>Mã tác vụ</summary>{j.id}<br/>Mã gửi · {j.op}</details>
        </div>
        <span>{states[j.status]}{j.count!==null?' · '+j.count+' đối tượng':''}{j.error?' · '+j.error:''}</span>
        {pending.includes(j.op)&&<button disabled={busy} onClick={()=>void run(async()=>{
          resolveLog(logKey,[j.op],sessionStorage);updateLog();
          replace(old=>old.map(r=>r.request.operation===j.op?{...r,state:'received',job:j,error:undefined}:r));
        })}>Đã đối chiếu</button>}
        {action(j)}
      </article>)}
    </section>:batch?<section aria-label="Kế hoạch xử lý">
      <div className="ovg-create-actions">
        <small>{rows.length} / 20 tác vụ · {todo.length} chưa chạy</small>
        {!busy&&todo.length>0&&<button disabled={todo.length>12} onClick={()=>{warn('');modelBatch(todo)}}>Ghép mô hình</button>}
        {!busy&&<button onClick={()=>showBatch(false)}>Thêm công cụ</button>}
        {busy&&progress?<button onClick={()=>{stop.current=true;report('Dừng sau tác vụ hiện tại…')}}>Dừng sau tác vụ này</button>:
          <button disabled={locked||busy||!todo.length} onClick={()=>dispatch(todo)}>Chạy {todo.length} tác vụ</button>}
      </div>
      {!rows.length&&<p>Chọn công cụ và lớp để xem kế hoạch trước khi ghi.</p>}
      {rows.map(line=>{
        const r=line.request,j=line.job;
        return <article key={r.operation}>
          <div><strong>{r.name}</strong><small>{title(r.algorithm.id)} · {describeLayer(r.input)}{r.overlay?' + '+describeLayer(r.overlay):''}</small>
            <small>Toàn lớp · {r.input.featureCount} đối tượng</small>
            <details><summary>Tham số và phiên bản</summary>
              {r.algorithm.params.map(p=><small key={p.key}>{caption(p,r.input)} · {String(r.parameters[p.key]??'—')}</small>)}
              <small>Nguồn · {r.input.contentRevision}</small>
              {r.overlay&&<small>Lớp thứ hai · {r.overlay.contentRevision}</small>}
              <small>Mã gửi · {r.operation}</small>
              {j&&<small>Mã tác vụ · {j.id}</small>}
            </details>{line.error&&<small role="alert">{line.error}</small>}
          </div>
          <span>{j?states[j.status]:line.state==='unknown'?'Chưa xác nhận':line.state==='rejected'?'Bị từ chối':'Chờ chạy'}</span>
          {j?action(j):line.state==='unknown'?<>
            <button disabled={locked||busy} onClick={()=>dispatch([line],true)}>Đối soát</button>
            {line.error==='Chưa thấy trong 50 tác vụ gần nhất.'&&<button disabled={locked||busy} onClick={()=>dispatch([line])}>Gửi lại cùng mã</button>}
          </>:line.state==='rejected'&&<button disabled={busy||locked} onClick={()=>dispatch([line])}>Thử lại</button>}
          {line.state!=='unknown'&&<button disabled={busy} aria-label={'Gỡ khỏi lô '+r.name}
            onClick={()=>replace(old=>old.filter(other=>other!==line))}>✕</button>}
        </article>
      })}
    </section>:<main>
      <aside><input type="search" aria-label="Tìm công cụ" placeholder="Tên, bí danh, nhà cung cấp…" value={query} onChange={e=>search(e.target.value)}/>
        <select aria-label="Nhóm công cụ" value={mode} onChange={e=>filter(e.target.value)}>
          <option value="all">Tất cả</option><option value="star">Yêu thích</option><option value="recent">Gần đây</option></select>
        <div>{matches.map(({a:item})=><button key={item.id} title={item.name} aria-pressed={item===a} onClick={()=>select(item.id)}>{title(item.id,item.name)}</button>)}</div>
      </aside>
      {!a?<section>{busy?'':!m.doc.allowed?'Cần quyền sửa dự án.':'Không có công cụ phù hợp với các lớp hiện tại.'}</section>:<form key={a.id} onSubmit={stage}>
        <div className="ovg-tool-caption"><div><h2>{title(a.id,a.name)}</h2><small>{alias(a.id)} · {a.provider}</small></div>
          <button type="button" aria-label="Yêu thích" aria-pressed={stars.includes(a.id)} onClick={()=>toggleStar(a.id)}>{stars.includes(a.id)?'★':'☆'}</button></div>
        <details><summary>Hướng dẫn</summary>{a.name}. {a.pair?'Chọn hai lớp khác nhau cùng hệ tọa độ. ':'Chọn lớp nguồn. '}
          Phép tính dùng toàn bộ lớp, kể cả phần chưa tải. Xem kế hoạch rồi chạy để tạo lớp mới. Lớp gốc được giữ nguyên.</details>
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
          <div className="ovg-create-actions"><small>{m.doc.dirty?'Lưu bản đồ trước khi chạy':'Giữ nguyên lớp gốc'}</small>
            <button type="submit" value="append" disabled={locked||busy||rows.length>=20}>Thêm vào lô</button>
            <button type="submit" value="review" disabled={locked||busy||rows.length>=20}>Xem kế hoạch</button></div>
        </>}
      </form>}
    </main>}
  </dialog>;
}
