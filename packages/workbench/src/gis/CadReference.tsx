import {useEffect,useMemo,useRef,useState} from 'react';
import {GisError} from './api';
import {type Drawing,type CadFrame,type Entities,parseFrame,toDrawing,traces,georef} from './cadFrame';
import {useGis} from './projectModel';
import {Marks} from './SpatialReview';
import type {XY} from './mapGeometry';

function DrawingView({frame,set}:{frame:CadFrame;set:(f:CadFrame)=>void}){
  const m=useGis(),[factor,zoom]=useState(1),[show,overlay]=useState(true);
  const xy=(p:XY)=>toDrawing(frame,p);
  const related=useMemo(()=>{
    const rows:Entities[]=[];
    let omitted=0,budget=30000;
    if(show)for(const layer of m.mapLayers){
      if(!layer.selectable)continue;
      for(const f of layer.features){
        if(!f.geometry)continue;
        try{
          const parts=traces(f.geometry);
          if(rows.length>=1500||(budget-=parts.reduce((n,p)=>n+p.points.length,0))<0){omitted++;continue}
          for(const part of parts)for(const p of part.points)toDrawing(frame,p);
          rows.push({id:f.id,name:layer.name,layer:layer.id,parts});
        }catch{omitted++}
      }
    }
    return {rows,omitted};
  },[m.mapLayers,show,frame]);
  const bounds=useMemo(()=>{
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(const r of frame.features)for(const part of r.parts)for(const point of part.points){
      const [x,y]=toDrawing(frame,point);
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    return {cx:(left+right)/2,cy:(top+bottom)/2,span:Math.max(right-left,bottom-top,frame.factor)*1.18};
  },[frame]);
  const picked=frame.features.find(row=>row.id===frame.active);
  const [x,y]=picked?xy(picked.parts[0].points[0]):[bounds.cx,bounds.cy];
  const side=bounds.span/factor;
  const select=(active:string)=>{
    set({...frame,active});
    const r=frame.features.find(item=>item.id===active);
    if(r&&!m.busy)m.doc.moveCamera({center:r.parts[0].points[0],bearing:0,pitch:0,resolution:Math.max(.01,Math.min(100,bounds.span*frame.scale/frame.factor/320))});
  };
  return <>
    <div className="ovg-space-actions">
      <label><input type="checkbox" checked={show} onChange={e=>overlay(e.target.checked)}/> GIS đã tải ({related.rows.length})</label>
      <button onClick={()=>zoom(f=>Math.min(64,f*2))}>+</button><button onClick={()=>zoom(f=>Math.max(1,f/2))}>−</button>
      <button onClick={()=>{zoom(1);select('')}}>Toàn bản vẽ</button>
    </div>
    <svg role="img" aria-label="Model · bản vẽ tham chiếu" className="ovg-ref-model" viewBox={[x-side/2,y-side/2,side,side].join(' ')}>
      {frame.features.map(row=><g key={row.id} cursor="pointer" color={row.id===frame.active?'#ffae48':'#6adec7'} stroke="currentColor" strokeWidth="2" onClick={()=>select(row.id)}>
        <title>{row.name} · {row.id}</title><Marks parts={row.parts} xy={xy} radius={side/95}/>
      </g>)}
      {related.rows.map(row=><g key={JSON.stringify([row.layer,row.id])} cursor="pointer" stroke="currentColor" strokeWidth="2"
        color={m.selected?.layerId===row.layer&&m.selected.featureId===row.id?'#ffae48':'#9cc9ff'}
        onClick={()=>m.pick([{layerId:row.layer,featureId:row.id}],'replace')}>
        <title>{row.name} · {row.id}</title><Marks parts={row.parts} xy={xy} radius={side/90}/>
      </g>)}
    </svg>
    <select aria-label="Phần tử CAD" value={frame.active} onChange={e=>select(e.target.value)}>
      <option value="">Chọn phần tử CAD</option>{frame.features.map(f=><option key={f.id} value={f.id}>{f.layer} · {f.name} · {f.id}</option>)}
    </select>
    <small>Model · {frame.features.length} phần tử · {frame.units} · RMS lưới {frame.rms.toFixed(3)} m{picked?' · X '+x.toFixed(3)+' Y '+(-y).toFixed(3):''}</small>
    {frame.partial&&<small>Chỉ một phần bản vẽ được ánh xạ. Đối chiếu với DXF gốc.</small>}
    {!!related.omitted&&<small>{related.omitted} đối tượng GIS vượt phạm vi hoặc giới hạn xem trước.</small>}
  </>;
}

export default function CadReference(){
  const m=useGis(),[docs,list]=useState<Drawing[]>([]),[id,select]=useState(''),[v,version]=useState(0);
  const [all,history]=useState<Drawing[]>([]),[mode,placement]=useState(false),[units,unit]=useState('meter'),[controls,points]=useState('');
  const [native,pair]=useState(false);
  const [file,choose]=useState<File>(),[append,update]=useState(false),[message,note]=useState(''),[pending,wait]=useState(false);
  const op=useRef<AbortController|null>(null),input=useRef<HTMLInputElement>(null);
  const latest=docs.find(r=>r.id===id),doc=all.find(r=>r.id===id&&r.version===v)??latest;
  const frame=m.cadFrame;
  function clear(){m.displayCad(undefined);note('');points('');pair(false);unit('meter');placement(false);update(false);choose(undefined);if(input.current)input.current.value=''}
  async function run(job:(signal:AbortSignal)=>Promise<void>){
    if(op.current)return;
    const c=new AbortController();op.current=c;wait(true);note('');
    try{await job(c.signal)}
    catch(e){
      if(c.signal.aborted)return;
      m.displayCad(undefined);
      if(e instanceof GisError&&e.status===401)m.expire();
      if(e instanceof GisError&&e.status===403){list([]);history([]);select('');clear()}
      note(e instanceof Error?e.message:'Không thể kiểm tra bản vẽ.');
    }finally{if(op.current===c){op.current=null;wait(false)}}
  }
  async function reload(signal:AbortSignal,next?:string){
    const entries=await m.gis.drawings(m.scope,signal);
    signal.throwIfAborted();list(entries);history([]);clear();
    const chosen=entries.find(r=>r.id===next)??entries[0];
    select(chosen?.id??'');version(chosen?.version??0);
  }
  useEffect(()=>{
    void run(signal=>reload(signal));
    return ()=>{op.current?.abort();op.current=null;m.displayCad(undefined)};
  },[]);
  useEffect(()=>{
    if(!frame)return;
    const original=frame.drawing;
    const recheck=()=>void run(async signal=>{
      const rows=await m.gis.drawings(m.scope,signal,original.id);
      signal.throwIfAborted();
      if(!rows.some(r=>r.version===original.version&&r.hash===original.hash))
        throw Error('Bản tham chiếu đã thay đổi. Hãy tải lại.');
    });
    const timer=setInterval(recheck,45000);
    window.addEventListener('focus',recheck);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',recheck)};
  },[frame?.drawing]);
  function open(){if(doc)void run(async signal=>{
    m.displayCad(undefined);
    const checked=await m.gis.drawings(m.scope,signal,doc.id);signal.throwIfAborted();
    if(!checked.some(d=>d.version===doc.version&&d.hash===doc.hash))throw Error('Phiên bản đã đổi. Hãy tải lại.');
    const data=await m.gis.cadReference(m.scope,doc.id,doc.version,signal,mode?georef(controls,units,native):undefined)
      .catch(err=>{if(err instanceof GisError&&err.status===409)throw Error('Kiểm tra phép đặt hoặc nhập các điểm khống chế.');throw err});
    signal.throwIfAborted();
    const result=parseFrame(data,doc);
    if(!result.features.length)throw Error('Không có phần tử Model phù hợp.');
    for(const f of result.features)for(const part of f.parts)for(const p of part.points)toDrawing(result,p);
    m.displayCad(result);
    m.frameShape({type:'MultiPoint',coordinates:result.features.flatMap(r=>r.parts.flatMap(p=>p.points))});
  })}
  function save(){
    if(!file||!confirm(append?'Lưu phiên bản mới cho '+latest?.name+'?':'Lưu '+file.name+' vào dự án?'))return;
    void run(async signal=>{
      const saved=await m.gis.uploadDrawing(m.scope,file,signal,append?latest:undefined);
      signal.throwIfAborted();await reload(signal,saved);note('Đã lưu và kiểm tra SHA-256.');
    });
  }
  return <div className="ovg-ref-form">
    <fieldset disabled={pending||m.busy}>
      <div className="ovg-space-actions">
        <select aria-label="Bản vẽ dự án" value={id} onChange={e=>{clear();history([]);select(e.target.value);version(0)}}>
          {!docs.length&&<option value="">Chưa có bản vẽ</option>}
          {docs.map(r=><option key={r.id} value={r.id}>{r.name} · v{r.version}</option>)}
        </select>
        <button onClick={()=>void run(signal=>reload(signal,id))}>Tải lại</button>
      </div>
      {latest&&<div className="ovg-space-actions">
        <button onClick={()=>void run(async signal=>{const rows=await m.gis.drawings(m.scope,signal,id);signal.throwIfAborted();history(rows)})}>Các phiên bản</button>
        {!!all.length&&<select aria-label="Phiên bản bản vẽ" value={doc?.version} onChange={e=>{clear();version(Number(e.target.value))}}>
          {all.map(r=><option key={r.version} value={r.version}>v{r.version} · {r.name}</option>)}
        </select>}
      </div>}
      <details><summary>Lưu DXF vào dự án</summary>
        <input type="file" aria-label="Bản vẽ DXF" accept=".dxf" onChange={e=>choose(e.target.files?.[0])}/>
        {latest&&<label><input type="checkbox" checked={append} onChange={e=>update(e.target.checked)}/> Thêm phiên bản sau v{latest.version} · {latest.name}</label>}
        <button disabled={!file||append&&(!latest||doc?.version!==latest.version)} onClick={save}>Lưu DXF</button>
      </details>
      {!!doc&&doc.format.toLowerCase()!=='dxf'&&<p>Chỉ hỗ trợ DXF Model. Không giải mã DWG hoặc Layout.</p>}
      {doc?.format.toLowerCase()==='dxf'&&<>
        <label><input type="checkbox" checked={mode} onChange={e=>{m.displayCad(undefined);placement(e.target.checked)}}/> Đặt bằng điểm khống chế</label>
        {mode&&<>
          <select aria-label="Đơn vị DXF" value={units} onChange={e=>{m.displayCad(undefined);unit(e.target.value)}}>
            <option value="meter">Mét</option><option value="centimeter">Centimét</option><option value="millimeter">Milimét</option>
          </select>
          <label><input type="checkbox" checked={native} onChange={e=>{m.displayCad(undefined);pair(e.target.checked);points('')}}/> Thêm VN-2000 (EPSG:5899) · cặp điểm độc lập</label>
          <label>X Y bản vẽ · {native?'X Y EPSG:5899 · ':''}X Y EPSG:3857, mỗi điểm một dòng
            <textarea aria-label="Điểm khống chế CAD" rows={4} value={controls} onChange={e=>{m.displayCad(undefined);points(e.target.value)}}/>
          </label>
        </>}
        <div className="ovg-space-actions">
          <button onClick={open}>Hiện trên bản đồ</button>
          {frame&&<button onClick={()=>m.displayCad(undefined)}>Gỡ tham chiếu</button>}
        </div>
      </>}
    </fieldset>
    {pending&&<span role="status">Đang kiểm tra…</span>}
    {message&&<p role="status">{message}</p>}
    {frame&&<DrawingView frame={frame} set={m.displayCad}/>}
    <small>Tham chiếu chỉ đọc · DXF Model. Chưa hỗ trợ Layout. Không dùng để đo đạc địa chính.</small>
  </div>;
}
