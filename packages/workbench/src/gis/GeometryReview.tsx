import {computePlan} from './direct';
import {useMetric} from './MeasureOptions';
import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconClose} from '@arco-design/web-react/icon';
import {GisError,type GisClient,type GisGeometry,type ShapeOperation} from './api';
import {captions,enabled,planShapes,type Work} from './geometryPlan';
import {label,useGis} from './projectModel';
import {geometryText} from './LiveMeasurements';
import {readShape,project,type XY} from './mapGeometry';
import {describe} from './useProject';
import './geometryReview.css';

type Audit=Awaited<ReturnType<GisClient['topologyErrors']>>;
const kinds:Record<string,string>={
  must_not_overlap:'Chồng lấn',must_not_have_gaps:'Khe hở',must_be_covered_by:'Ngoài vùng phủ',
  endpoints_must_be_snapped:'Đầu mút chưa bắt dính'
};
function paths(g:GisGeometry){
  const s=readShape(g);
  if(!s)return [];
  return [...s.points.map(p=>[p]),...s.lines,...s.polygons.flat()].map(row=>row.map(project));
}

export function Compare({before,after}:{before:GisGeometry[];after:GisGeometry[]}){
  const groups=[before,after].map(group=>group.map(paths));
  let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
  for(const group of groups)for(const shape of group)for(const path of shape)for(const [x,y] of path){
    west=Math.min(west,x);south=Math.min(south,y);east=Math.max(east,x);north=Math.max(north,y);
  }
  if(!Number.isFinite(west))return null;
  const scale=Math.min(278/Math.max(.001,east-west),152/Math.max(.001,north-south));
  const screen=([x,y]:XY)=>[150+(x-(west+east)/2)*scale,86-(y-(south+north)/2)*scale];
  return <div className="ovg-geo-pair">{groups.map((group,i)=><figure key={i}>
    <figcaption>{i?'Sau':'Trước'} · {group.length}</figcaption>
    <svg viewBox="0 0 300 172" role="img" aria-label={i?'Kết quả dự kiến':'Dữ liệu hiện tại'}>
      {group.map((shape,j)=><g key={j}>
        {shape.map((path,k)=>path.length===1&&<circle key={k} cx={screen(path[0])[0]} cy={screen(path[0])[1]} r={4}/>)}
        <path d={shape.map(p=>'M'+p.map(v=>screen(v).join(',')).join('L')).join(' ')} fillRule="evenodd"
          fill={(i?after:before)[j].type.includes('Polygon')?'currentColor':'none'} fillOpacity=".23" stroke="currentColor" strokeWidth="1.6"/>
      </g>)}
    </svg>
  </figure>)}</div>;
}

export function GeometryReview({work}:{work:Work}){
  const m=useGis(),{kind,rows,layer,sketch}=work;
  const el=useRef<HTMLDialogElement>(null),job=useRef<AbortController|null>(null);
  const [engine,mark]=useState('');
  const [index,pick]=useState(kind==='fill'?1:0),[fixing,fix]=useState(false);
  const [shapes,preview]=useState<GisGeometry[]>(),[audit,report]=useState<Audit>();
  const [issueSource,source]=useState<GisGeometry>();
  const [error,warn]=useState(''),[phase,wait]=useState(''),[stale,conflict]=useState(false);
  const metric=useMetric();
  const [approved,confirm]=useState(false);
  const [pending,retain]=useState<{id:string;ops:ShapeOperation[]}>();
  const issue=audit?.issues[index],busy=!!phase;
  const canFix=issue?.fix&&issue.fixId&&readShape(issue.fix)&&m.doc.allowed&&layer.canGeometry&&!m.prefs.get(layer.id)?.locked;
  const plan=useMemo(()=>{
    if(kind==='topology'){
      if(!fixing||!issueSource||!issue?.fixId||!issue.fix||!canFix)return {};
      return {ops:[{id:issue.fixId,kind:'update',geometry:issue.fix}] as ShapeOperation[]};
    }
    if(!shapes)return {};
    try{return {ops:planShapes(work,shapes,index)}}
    catch(e){return {error:(e as Error).message}}
  },[work,shapes,index,fixing,issueSource,issue,canFix]);
  const ops=pending?.ops??plan.ops;
  const before=kind==='topology'?(fixing&&issueSource?[issueSource]:issue?.location?[issue.location]:[]):
    rows.slice(0,32).flatMap(f=>f.geometry?[f.geometry]:[]);
  const after=ops?.flatMap(op=>op.kind==='delete'?[]:[op.geometry])??[];
  const leave=()=>{if(!busy)m.endShapes(stale||!!pending,pending?'Mở lịch sử lớp để kiểm tra lần ghi vừa rồi.':'')};
  const choose=(i:number)=>{if(kind==='fill'||kind==='detach'){preview(undefined);void run('preview',i)}pick(i);confirm(false);fix(false);source(undefined);warn('')};
  async function run(step:'preview'|'fix'|'write'|'verify',part=index){
    if(job.current)return;
    const ctrl=new AbortController(),signal=ctrl.signal;
    job.current=ctrl;warn('');wait(step==='write'?'Đang ghi…':step==='verify'?'Đang đối soát…':'Đang kiểm tra…');
    let sent=false;
    try{
      if(step==='verify'&&pending){
        const found=await m.gis.geometryReceipt(layer,pending.ops,pending.id,signal);
        if(signal.aborted)return;
        if(found)m.endShapes(true,'Đã xác nhận giao dịch hình học.');
        else warn('Chưa thấy biên nhận trong 200 giao dịch gần nhất. Chưa gửi lại.');
        return;
      }
      if(step==='preview'){
        if(kind==='topology'){
          const result=await m.gis.topologyErrors(layer,signal);
          if(!signal.aborted)report(result);
        }else{
          if(!enabled(kind,layer,rows))throw Error('Kiểm tra quyền và tập chọn.');
          const local=await computePlan(work,part,signal);
          signal.throwIfAborted();
          if(local){mark('Xem trước · WASM');preview(local)}
          else if(kind==='split'||kind==='merge'){
            const remote=await m.gis.geometryPreview(layer,kind,rows.map(f=>f.id),
              kind==='split'?sketch!.coordinates as XY[]:[],signal);
            if(!signal.aborted){mark('Xem trước · Máy chủ');preview(remote)}
          }else{mark('Xem trước · JS');preview([])}
        }
        return;
      }
      if(step==='fix'&&issue?.fixId&&canFix){
        const checked=await computePlan({...work,rows:[{type:'Feature',id:issue.fixId,geometry:issue.fix!,properties:{}}]},0,signal);
        signal.throwIfAborted();
        mark(checked?'Đã kiểm tra hình sửa · WASM':'Đề xuất máy chủ');
        const feature=await m.gis.original(layer,layer,issue.fixId,signal);
        if(!signal.aborted&&feature.geometry){source(feature.geometry);fix(true);confirm(false)}
        return;
      }
      if(step!=='write'||!ops||!approved||pending||stale||!m.doc.allowed||m.prefs.get(layer.id)?.locked)return;
      const live=await m.gis.resolveSource(layer,layer.id,signal);
      signal.throwIfAborted();
      if(live.sourceId!==layer.sourceId||live.schemaRevision!==layer.schemaRevision||
          live.contentRevision!==layer.contentRevision||live.geometryType!==layer.geometryType||
          !enabled(kind,live,rows))throw new GisError(409,'Lớp hoặc quyền đã thay đổi. Tải lại để kiểm tra.');
      const id=crypto.randomUUID();retain({id,ops});sent=true;
      await m.gis.saveGeometryPlan(live,ops,id,kind==='topology'?'Sửa lỗi hình học':captions[kind],signal);
      if(!signal.aborted)m.endShapes(true,'Đã ghi '+ops.length+' thay đổi hình học.');
    }catch(e){
      if(signal.aborted)return;
      if(e instanceof GisError&&e.status===401)return m.expire();
      if(e instanceof GisError&&e.status===403&&e.code==='LAYER_READ_REVOKED'){
        m.revokeWindow(layer.id);m.endShapes(true);return;
      }
      const rejected=e instanceof GisError&&e.status>=400&&e.status<500&&e.status!==408;
      if(sent&&rejected)retain(undefined);
      if(e instanceof GisError&&[403,404,409].includes(e.status))conflict(true);
      warn(sent&&!rejected?'Chưa xác nhận lần ghi. Hãy kiểm tra giao dịch.':describe(e));
    }finally{
      if(!signal.aborted){job.current=null;wait('')}
    }
  }
  useEffect(()=>{
    const dialog=el.current!;dialog.showModal();void run('preview');
    return ()=>{job.current?.abort();job.current=null;dialog.close()};
  },[]);
  const title=captions[kind],fixed=busy||!!pending||stale;
  const parts=kind==='fill'||kind==='detach'?rows[0].geometry!.coordinates as unknown[]:[];
  return createPortal(<dialog ref={el} className="ovg-journal ovg-geometry" aria-label={title} onCancel={e=>{e.preventDefault();leave()}}>
    <header><h2>{title} · {layer.name}</h2><button aria-label="Đóng" disabled={busy} onClick={leave}><IconClose/></button></header>
    <section>
      {engine&&<small>{engine}</small>}
      {audit&&<>
        <div className="ovg-rule-list">{audit.rules.map(r=><span key={r.id}>{kinds[r.kind]??r.kind} · {r.count}{r.truncated?'+':''}</span>)}</div>
        {!audit.rules.length?<p>Lớp chưa có quy tắc kiểm tra trên máy chủ.</p>:!audit.issues.length?<p>Không phát hiện lỗi theo các quy tắc đã lưu.</p>:
          <label>Vị trí cần kiểm tra<select value={index} disabled={fixed} onChange={e=>choose(Number(e.target.value))}>
            {audit.issues.map((item,i)=><option key={i} value={i}>{i+1}. {kinds[item.kind]??item.kind} · {[item.id,item.other].filter(Boolean).join(' / ')||'Vùng trống'}</option>)}
          </select></label>}
        {audit.rules.some(r=>r.truncated)&&<small>Hiện tối đa 200 lỗi cho mỗi quy tắc.</small>}
        {issue&&!fixing&&<div className="ovg-rule-list">
          {issue.location&&readShape(issue.location)&&<button disabled={fixed} onClick={()=>{m.endShapes();m.open('map');m.frameShape(issue.location!)}}>Đến vị trí lỗi</button>}
          {canFix&&<button disabled={fixed} onClick={()=>void run('fix')}>Xem đề xuất sửa #{issue.fixId}</button>}
        </div>}
        {fixing&&<strong>Đối tượng sẽ sửa · #{issue?.fixId}</strong>}
      </>}
      {kind==='merge'&&<label>Giữ mã và thuộc tính của<select value={index} disabled={fixed} onChange={e=>choose(Number(e.target.value))}>
        {rows.map((r,i)=><option key={r.id} value={i}>{label(r)} · #{r.id}</option>)}</select></label>}
      {kind==='split'&&shapes&&<label>Phần giữ mã gốc #{rows[0].id}<select value={index} disabled={fixed} onChange={e=>choose(Number(e.target.value))}>
        {shapes.map((g,i)=><option key={i} value={i}>Phần {i+1} · {geometryText(g,metric)}</option>)}</select></label>}
      {!!parts.length&&<label>Phần cần gỡ<select value={index} disabled={fixed} onChange={e=>choose(Number(e.target.value))}>
        {parts.map((_,i)=>(kind==='detach'||i>0)&&<option key={i} value={i}>{kind==='fill'?'Vòng '+i:'Phần '+(i+1)}</option>)}</select></label>}
      {kind==='delete'?<><strong>Xóa {rows.length} đối tượng trong lớp {layer.name}</strong>
        <ul>{rows.map(r=><li key={r.id}>{label(r)} · #{r.id}</li>)}</ul></>:
        kind==='topology'&&!fixing?issue?.location&&<p>{geometryText(issue.location,metric)}</p>:
        ops&&<><Compare before={before} after={after}/>
          {kind==='split'&&<p>Các phần mới nhận bản sao thuộc tính của đối tượng gốc.</p>}
          {kind==='merge'&&<p>Gỡ {rows.length-1} đối tượng còn lại trong cùng giao dịch.</p>}
          {ops.map((op,i)=><div className="ovg-shape-row" key={op.id}>
            <b>{op.kind==='delete'?'Xóa':op.kind==='create'?'Tạo mới':'Giữ mã'} · {kind==='split'?'Phần '+(i+1):'#'+op.id}</b>
            {op.kind!=='delete'&&<span>{geometryText(op.geometry,metric)}</span>}</div>)}
        </>}
      {(error||plan.error)&&<p role="alert">{error||plan.error}</p>}
    </section>
    <footer>
      {busy?<span role="status">{phase}</span>:pending?<button onClick={()=>void run('verify')}>Kiểm tra giao dịch</button>:
        ops&&!stale&&<label><input type="checkbox" checked={approved} onChange={e=>confirm(e.target.checked)}/> Tôi đã kiểm tra {ops.length} thay đổi</label>}
      <button disabled={busy} onClick={leave}>{stale?'Tải lại lớp':pending?'Đóng và tải lại':'Đóng'}</button>
      {ops&&!pending&&!stale&&<button className="ovg-confirm" disabled={!approved||busy} onClick={()=>void run('write')}>Ghi giao dịch</button>}
    </footer>
  </dialog>,document.body);
}
