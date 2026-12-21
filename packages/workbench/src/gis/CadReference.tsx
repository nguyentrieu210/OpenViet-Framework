import {transform} from '../perf';
import {project} from './mapGeometry';
const drawingCache=new WeakMap<Entities[],WeakMap<XY,XY>>();
import {useEffect,useMemo,useRef,useState} from 'react';
import {GisError,type GisLayer} from './api';
import {type Drawing,type CadFrame,type Entities,type SpatialReference,type UnderlayTile,parseFrame,toDrawing,georef,
  rejection,reasons,Refusal,checkReference,gisLayerReference,layerState,layerRows,rasterReference,planRasterUnderlay} from './cadFrame';
import {metadata,type Raster} from './raster';
import {useGis} from './projectModel';
import {Marks} from './SpatialReview';
import type {XY} from './mapGeometry';

type Underlay={ref:SpatialReference;rows:Entities[];on:boolean;stale?:boolean;outside?:number};
type Link={layerId:string;layer:string;featureId:string;current:boolean};
const explain=(e:unknown,fallback:string)=>{const reason=rejection(e);return reason?reasons[reason]:e instanceof Error?e.message:fallback};

function DrawingView({frame,set}:{frame:CadFrame;set:(f:CadFrame)=>void}){
  const m=useGis(),[factor,zoom]=useState(1),[note,say]=useState('');
  const [layers,setLayers]=useState<Record<string,Underlay>>({}),[choice,choose]=useState('');
  const [rasters,list]=useState<Raster[]>(),[rasterId,showRaster]=useState(''),[tiles,paint]=useState<{t:UnderlayTile;url:string}[]>([]);
  const [links,setLinks]=useState<Link[]|string>();
  const live=useRef(layers),box=useRef<SVGSVGElement>(null);
  live.current=layers;
  const xy=(p:XY)=>drawingCache.get(frame.features)?.get(p)??toDrawing(frame,p);
  const bounds=useMemo(()=>{
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(const r of frame.features)for(const part of r.parts)for(const point of part.points){
      const [x,y]=xy(point);
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    return {cx:(left+right)/2,cy:(top+bottom)/2,span:Math.max(right-left,bottom-top,frame.factor)*1.18};
  },[frame.features,frame.placement,frame.factor]);
  const picked=frame.features.find(row=>row.id===frame.active);
  const [x,y]=picked?xy(picked.parts[0].points[0]):[bounds.cx,bounds.cy];
  const side=bounds.span/factor;
  const select=(active:string)=>{
    set({...frame,active});
    const r=frame.features.find(item=>item.id===active);
    if(r&&!m.busy)m.doc.moveCamera({center:r.parts[0].points[0],bearing:0,pitch:0,resolution:Math.max(.01,Math.min(100,bounds.span*frame.placement.scale/frame.factor/320))});
  };
  // GIS layer pinned to the catalog revision read now; the server checks the pins again on every page.
  async function load(id:string){
    say('');
    try{
      const meta=(await m.gis.catalog(m.scope)).layers.find(l=>l.id===id);
      const result=gisLayerReference(m.scope,meta);
      if(!result.ok)throw new Refusal(result.reason);
      const ref=result.reference,layer=meta as GisLayer;
      const rows=await layerRows(after=>m.gis.features(m.scope,layer,after));
      if(rows==='limit'){drop(id);say(layer.name+': vượt giới hạn xem trước (10 trang, 5000 đối tượng). Không vẽ một phần lớp.');return}
      const inside=rows.filter(row=>{try{for(const part of row.parts)for(const p of part.points)toDrawing(frame,p);return true}catch{return false}});
      setLayers(s=>({...s,[id]:{ref,on:true,outside:rows.length-inside.length,rows:inside.map(row=>({...row,layer:id,name:layer.name}))}}));
    }catch(e){drop(id);say(explain(e,'Không đọc được lớp GIS.'))}
  }
  const drop=(id:string)=>setLayers(s=>{const next={...s};delete next[id];return next});
  useEffect(()=>{
    const c=new AbortController();
    const recheck=async()=>{
      if(!Object.keys(live.current).length)return;
      try{
        const metas=(await m.gis.catalog(m.scope,c.signal)).layers,next:Record<string,Underlay>={};
        let lost=0;
        for(const [id,u] of Object.entries(live.current)){
          const state=layerState(u.ref,metas.find(l=>l.id===id),m.scope);
          if(state.ok||state.reason==='stale')next[id]={...u,stale:!state.ok};else lost++;
        }
        setLayers(next);
        if(lost)say(lost+' lớp GIS đã gỡ vì mất quyền hiển thị hoặc đọc.');
      }catch(e){if(!c.signal.aborted&&rejection(e)){setLayers({});say(explain(e,''))}}
    };
    const timer=setInterval(recheck,45000);
    window.addEventListener('focus',recheck);
    return ()=>{c.abort();clearInterval(timer);window.removeEventListener('focus',recheck)};
  },[]);
  useEffect(()=>{
    setLinks(undefined);
    if(!frame.active||!checkReference(frame.reference,m.scope,'handle-link').ok)return;
    const c=new AbortController();
    m.gis.cadLinks(m.scope,frame.drawing.id,frame.drawing.version,frame.active,c.signal)
      .then(rows=>{if(!c.signal.aborted)setLinks(rows)})
      .catch(e=>{if(!c.signal.aborted)setLinks(explain(e,'Không đọc được liên kết.'))});
    return ()=>c.abort();
  },[frame.active,frame.reference]);
  async function loadRasters(){
    try{list((await m.gis.rasters(m.scope,new AbortController().signal)).flatMap(r=>{try{return [metadata(r)]}catch{return []}}))}
    catch(e){say(explain(e,'Không đọc được danh sách raster.'))}
  }
  const raster=rasters?.find(r=>r.id===rasterId);
  useEffect(()=>{
    if(!raster){paint([]);return}
    const ref=rasterReference(m.scope,raster);
    if(!ref.ok){paint([]);say(reasons[ref.reason]);return}
    const plan=planRasterUnderlay(frame.placement,{x:x-side/2,y:y-side/2,w:side,h:side},{reference:ref.reference,bounds:raster.bounds,maxzoom:raster.maxzoom},
      {pixelWidth:box.current?.clientWidth||600});
    if(!plan.ok){paint([]);say(plan.reason==='outside'?'Khung nhìn nằm ngoài phạm vi raster.':plan.reason==='limit'?'Cần hơn 64 ô ảnh. Hãy phóng to bản vẽ.':'Raster không vẽ được dưới bản vẽ này.');return}
    const c=new AbortController(),urls:string[]=[];
    void Promise.all(plan.tiles.map(async t=>{
      const blob=await m.gis.rasterTile(m.scope,raster.id,t.z,t.x,t.y,c.signal);
      if(!blob||c.signal.aborted)return [];
      const url=URL.createObjectURL(blob);urls.push(url);
      return [{t,url}];
    })).then(rows=>{if(!c.signal.aborted)paint(rows.flat())},e=>{if(!c.signal.aborted){paint([]);say(explain(e,'Không đọc được ô raster.'))}});
    return ()=>{c.abort();for(const url of urls)URL.revokeObjectURL(url)};
  },[raster,frame,x,y,side]);
  const shown=Object.values(layers).filter(u=>u.on);
  return <>
    <div className="ovg-space-actions">
      <button onClick={()=>zoom(f=>Math.min(64,f*2))}>+</button><button onClick={()=>zoom(f=>Math.max(1,f/2))}>−</button>
      <button onClick={()=>{zoom(1);select('')}}>Toàn bản vẽ</button>
    </div>
    <div className="ovg-space-actions">
      <select aria-label="Lớp GIS dưới bản vẽ" value={choice} onChange={e=>choose(e.target.value)}>
        <option value="">Chọn lớp GIS</option>
        {m.layers.filter(l=>l.meta.readable&&!layers[l.meta.id]).map(l=><option key={l.meta.id} value={l.meta.id}>{l.meta.name}</option>)}
      </select>
      <button disabled={!choice} onClick={()=>{void load(choice);choose('')}}>Vẽ dưới bản vẽ</button>
      {rasters?<select aria-label="Nền raster" value={rasterId} onChange={e=>showRaster(e.target.value)}>
        <option value="">Không có nền raster</option>{rasters.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select>:<button onClick={()=>void loadRasters()}>Nền raster…</button>}
    </div>
    {Object.entries(layers).map(([id,u])=><div key={id} className="ovg-space-actions" data-gis-underlay={id}>
      <label><input type="checkbox" checked={u.on} onChange={e=>setLayers(s=>({...s,[id]:{...u,on:e.target.checked}}))}/> {u.ref.name} ({u.rows.length}){u.stale?' · cũ':''}</label>
      <button onClick={()=>void load(id)}>Làm mới {u.ref.name}</button><button onClick={()=>drop(id)}>Gỡ {u.ref.name}</button>
      {!!u.outside&&<small>{u.outside} đối tượng ngoài phạm vi đặt bản vẽ.</small>}
    </div>)}
    <svg ref={box} role="img" aria-label="Model · bản vẽ tham chiếu" className="ovg-ref-model" viewBox={[x-side/2,y-side/2,side,side].join(' ')}>
      <g data-raster-underlay={rasterId}>{tiles.map(({t,url})=><image key={t.z+'/'+t.x+'/'+t.y} href={url} x={0} y={0} width={t.size} height={t.size} preserveAspectRatio="none" transform={t.transform}/>)}</g>
      {shown.map(u=><g key={u.ref.key} data-gis-layer={u.ref.source.layerId}>{u.rows.map(row=><g key={row.id} cursor="pointer" stroke="currentColor" strokeWidth="2"
        color={m.selected?.layerId===row.layer&&m.selected.featureId===row.id?'#ffae48':u.stale?'#8a94a3':'#9cc9ff'}
        onClick={()=>m.pick([{layerId:row.layer,featureId:row.id}],'replace')}>
        <title>{row.name} · {row.id}</title><Marks parts={row.parts} xy={xy} radius={side/90}/>
      </g>)}</g>)}
      {frame.features.map(row=><g key={row.id} data-cad-entity={row.id} cursor="pointer" color={row.id===frame.active?'#ffae48':'#6adec7'} stroke="currentColor" strokeWidth="2" onClick={()=>select(row.id)}>
        <title>{row.name} · {row.id}</title><Marks parts={row.parts} xy={xy} radius={side/95}/>
      </g>)}
    </svg>
    <select aria-label="Phần tử CAD" value={frame.active} onChange={e=>select(e.target.value)}>
      <option value="">Chọn phần tử CAD</option>{frame.features.map(f=><option key={f.id} value={f.id}>{f.layer} · {f.name} · {f.id}</option>)}
    </select>
    {picked&&<p>Handle {picked.id} · lớp {picked.layer} · {picked.name}</p>}
    {picked&&(typeof links==='string'?<p role="status">{links}</p>:links&&<ul aria-label="Liên kết CAD và GIS">
      {links.length?links.map(l=><li key={l.layerId+':'+l.featureId}>{l.layer} · {l.featureId}{l.current?'':' · lớp đã sửa sau khi nhập'}</li>):<li>Chưa có liên kết GIS</li>}
    </ul>)}
    <small>Model · {frame.features.length} phần tử · {frame.units} · RMS lưới {frame.placement.rmse.toFixed(3)} m · {frame.reference.capabilities.includes('measure')?
      'đo theo EPSG:'+frame.reference.crs.code:'EPSG:3857 chỉ để hiển thị, không đo'}{picked?' · X '+x.toFixed(3)+' Y '+(-y).toFixed(3):''}</small>
    {frame.partial&&<small>Chỉ một phần bản vẽ được ánh xạ. Đối chiếu với DXF gốc.</small>}
    {note&&<p role="status">{note}</p>}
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
      note(explain(e,'Không thể kiểm tra bản vẽ.'));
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
      if(!rows.some(r=>r.version===original.version&&r.hash===original.hash))throw new Refusal('stale');
    });
    const timer=setInterval(recheck,45000);
    window.addEventListener('focus',recheck);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',recheck)};
  },[frame?.drawing]);
  function open(){if(doc)void run(async signal=>{
    m.displayCad(undefined);
    const checked=await m.gis.drawings(m.scope,signal,doc.id);signal.throwIfAborted();
    if(!checked.some(d=>d.version===doc.version&&d.hash===doc.hash))throw new Refusal('stale');
    const data=await m.gis.cadReference(m.scope,doc.id,doc.version,signal,mode?georef(controls,units,native):undefined);
    signal.throwIfAborted();
    const result=parseFrame(data,doc,m.scope);
    if(!result.features.length)throw Error('Không có phần tử Model phù hợp.');
    const points=result.features.flatMap(f=>f.parts.flatMap(p=>p.points));
    const cache=new WeakMap<XY,XY>();
    const t=result.placement;
    const dataXY=new Float64Array(2*points.length);
    points.forEach((p,i)=>{
      const [x,y]=project(p),dx=x-t.translation[0],dy=y-t.translation[1];
      if(![x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=1e9)||t.radius&&Math.hypot(dx,dy)>t.radius)throw Error('Vượt phạm vi đặt bản vẽ.');
      dataXY.set([dx,dy],i*2);
    });
    const batch=await transform('drawing',dataXY,[Math.cos(t.rotation),Math.sin(t.rotation),...t.origin,t.scale,1/result.factor],signal);
    signal.throwIfAborted();
    points.forEach((p,i)=>{
      const local:XY=batch?[batch.coords[i*2],batch.coords[i*2+1]]:toDrawing(result,p);
      if(!local.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e9))throw Error('Tọa độ ngoài giới hạn bản vẽ.');
      cache.set(p,local);
    });
    drawingCache.set(result.features,cache);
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
      {!!doc&&doc.format.toLowerCase()!=='dxf'&&<p>{reasons.unsupported_format}</p>}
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
          <button onClick={open}>{frame?'Làm mới lớp phủ':'Hiện trên bản đồ'}</button>
          {frame&&<button onClick={()=>m.displayCad({...frame,hidden:!frame.hidden})}>{frame.hidden?'Hiện lớp phủ':'Ẩn lớp phủ'}</button>}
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
