import {DesktopContext} from './desktopContext';
import {BasemapPicker} from './cartography';
import {SpatialTools} from '../SpatialTools';
import {useContext,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconSearch,IconBranch,IconStorage,IconFolder,IconDown,IconRight,IconLocation,IconRefresh,IconPlus,IconFolderAdd,IconEye,IconEyeInvisible,IconExpand,IconShrink} from '@arco-design/web-react/icon';
import {GisError,type GisClient} from './api';
import {useGis} from './projectModel';
import {describe,type LayerState} from './useProject';
import {CreateDialog} from './ProjectTools';
import {normalizeSearchText} from '../registries';

export function Swatch({row}:{row:LayerState}){
  const kind=row.meta.geometryType;
  return <svg className="ovg-layer-key" width="19" height="18" viewBox="0 0 20 18" aria-hidden="true"
    style={{color:row.color,opacity:row.ref?.style?.opacity??1}}>
    {kind.endsWith('Point')?<circle cx="10" cy="9" r={Math.min(7,row.ref?.style?.radius??5)} fill="currentColor"/>:
      kind.endsWith('LineString')?<path d="M1 13L7 5L12 10L19 3" fill="none" stroke="currentColor" strokeWidth={Math.min(5,row.ref?.style?.width??2)}/>:
      <path d="M2 14L4 4L13 2L18 8L15 15Z" stroke="currentColor" fill="currentColor" fillOpacity=".3" strokeWidth="1.6"/>}
  </svg>;
}
export function Legend(){
  const m=useGis();
  const rows=m.layers.filter(r=>r.visible&&r.meta.readable);
  return <div className="gis-panel ovg-catalog ovg-legend" aria-label="Ký hiệu các lớp">
    {!rows.length&&<p>Chưa có lớp đang hiển thị.</p>}
    {rows.map(row=><button key={row.meta.id} disabled={m.busy} onClick={()=>{
      m.activate(row.meta.id);m.inspect(row.meta.id);m.open('details');
    }}><Swatch row={row}/><span>{row.ref?.group&&<small>{row.ref.group}</small>}{row.meta.name}</span></button>)}
  </div>;
}

type Sources=Awaited<ReturnType<GisClient['projectSources']>>['sources'];
export function BrowserPanel(){
  const m=useGis();
  const [expanded,expand]=useState(false);
  const [filter,search]=useState('');
  const desktop=useContext(DesktopContext);
  const maps=useContext(SpatialTools)?.cartography;
  const [list,setList]=useState(!m.scope.projectId);
  const [xyz,setXYZ]=useState(false);
  const [project,toggle]=useState(true);
  const query=normalizeSearchText(filter);
  const rows=m.layers.filter(r=>r.meta.readable&&normalizeSearchText(r.meta.name).includes(query));
  return <section className="gis-panel ovg-catalog ovg-browser" aria-label="Trình duyệt dữ liệu">
    {!m.desktop&&<div className="ovg-pane-name">Trình duyệt</div>}
    <div className="ovg-browser-head">
      <input type="search" placeholder="Lọc dự án và lớp…" aria-label="Tìm trong dự án GIS" value={filter}
        onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')search('');}}/>
      <button disabled={m.busy||m.loading||m.doc.dirty||m.doc.working||!!m.doc.pending} title="Làm mới dự án" aria-label="Làm mới dự án" onClick={()=>m.scope.projectId?m.refresh():desktop?.select("home")}><IconRefresh/></button>
    </div>
    {desktop&&<>
      <button className="ovg-browser-root" aria-expanded={list||!!query} onClick={()=>setList(!list)}>
        {list||query?<IconDown/>:<IconRight/>}<IconFolder/>Dự án trong tổ chức</button>
      {(list||query)&&<div className="ovg-browser-branch">
        {desktop.projects.filter(p=>normalizeSearchText(p.name).includes(query)).map(p=>
          <button key={p.id} aria-label={'Mở dự án '+p.name} disabled={desktop.locked} onClick={()=>p.id===m.scope.projectId?m.open('map'):desktop.select(p.id)}>
          <IconLocation/><span>{p.name}</span></button>)}
        {!query&&<button disabled={desktop.locked||m.doc.dirty} onClick={desktop.create}><IconPlus/>Thêm dự án</button>}
      </div>}
    </>}
    {!!m.scope.projectId&&<><button className="ovg-browser-root" aria-expanded={project} onClick={()=>toggle(!project)}>
      {project?<IconDown/>:<IconRight/>}<IconFolder/>Dự án hiện tại</button>
    {project&&<div className="ovg-browser-branch">
      <button aria-label="Đến bản đồ dự án" disabled={!!query} onClick={()=>m.open('map')}><IconLocation/>Bản đồ</button>
      {rows.map(r=><button key={r.meta.id} disabled={m.busy||m.doc.working||!!m.doc.pending}
        onClick={()=>{m.activate(r.meta.id);m.open('layers')}} aria-label={'Đến lớp '+r.meta.name} title={'Đến lớp '+r.meta.name}>
        <Swatch row={r}/><span>{r.meta.name}</span></button>)}
      {query&&!rows.length&&<small>Không có lớp phù hợp.</small>}
    </div>}
    </>}
    <button className="ovg-browser-root" disabled={!m.scope.projectId} title={m.scope.projectId?'Nguồn dữ liệu dự án':'Mở dự án để xem các nguồn PostGIS'} aria-expanded={expanded} onClick={()=>expand(!expanded)}>
      {expanded?<IconDown/>:<IconRight/>}<IconStorage/>PostGIS</button>
    {expanded&&<SourceBrowser back={()=>m.open('layers')}/>}
    {maps&&<>
      <button className="ovg-browser-root" disabled={!m.scope.projectId} aria-expanded={xyz} onClick={()=>setXYZ(!xyz)}>
        {xyz?<IconDown/>:<IconRight/>}<IconBranch/>XYZ Tiles</button>
      {xyz&&<div className="ovg-browser-branch"><BasemapPicker label="Nền từ trình duyệt" value={m.terrain}
        change={v=>{m.change(v);m.failed(false);m.switchView(false);m.open('map')}}/></div>}
    </>}
  </section>;
}

function SourceBrowser({back}:{back:()=>void}){
  const m=useGis();
  const [rows,setRows]=useState<Sources>([]);
  const [next,cursor]=useState<string|null>(null);
  const [filter,search]=useState('');
  const [busy,wait]=useState(false);
  const [error,warn]=useState('');
  const task=useRef<AbortController|null>(null);
  const seen=useRef(new Set<string>());
  const query=normalizeSearchText(filter);
  async function load(after:string|null){
    task.current?.abort();
    const controller=new AbortController();
    task.current=controller;wait(true);warn('');
    if(!after){seen.current.clear();setRows([]);cursor(null);}
    try{
      const page=await m.gis.projectSources(m.scope,after,controller.signal);
      if(controller.signal.aborted)return;
      if(page.next&&seen.current.has(page.next))throw new GisError(502,'Không thể đọc tiếp danh mục nguồn.');
      if(page.next)seen.current.add(page.next);
      setRows(prior=>after?[...prior,...page.sources]:page.sources);
      cursor(page.next);
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){m.expire();return;}
      if(e instanceof GisError&&e.status===403){setRows([]);cursor(null);}
      warn(describe(e));
    }finally{if(!controller.signal.aborted)wait(false);}
  }
  useEffect(()=>{void load(null);return ()=>task.current?.abort();},[m.scope.organizationId,m.scope.projectId,m.revision]);
  const matching=rows.filter(s=>normalizeSearchText(s.name).includes(query));
  return <div className="ovg-catalog">
    <h3>Nguồn dữ liệu <small>{rows.length}</small>
      <button aria-label="Làm mới nguồn" title="Làm mới nguồn" disabled={busy} onClick={()=>void load(null)}><IconRefresh/></button></h3>
    {rows.length>3&&<input type="search" aria-label="Tìm nguồn" placeholder="Tìm nguồn đã tải…" value={filter} onChange={e=>search(e.target.value)}/>}
    {busy&&<p role="status">Đang đọc danh mục…</p>}
    {error&&<p role="alert">{error}</p>}
    {!busy&&!error&&!matching.length&&<p>{query?'Không tìm thấy nguồn phù hợp.':'Dự án chưa có nguồn dữ liệu.'}</p>}
    {matching.map(s=><details key={s.id}>
      <summary>{s.name}</summary>
      <small>{[s.geometry,s.crs?'EPSG:'+s.crs:'',s.count!==null?s.count+' đối tượng':''].filter(Boolean).join(' · ')}</small>
      {s.state!=='ready'&&<p>Nguồn chưa sẵn sàng.</p>}
      {m.layers.filter(r=>r.meta.sourceId===s.id&&r.meta.readable).map(r=><button type="button" key={r.meta.id}
        disabled={m.busy||m.doc.working||!!m.doc.pending} onClick={()=>{m.activate(r.meta.id);back();}}><Swatch row={r}/>Mở lớp {r.meta.name}</button>)}
      {s.fields.map(f=><div key={f.id} className="ovg-src-field">{f.name}<small>{f.type}</small></div>)}
    </details>)}
    {next&&<button disabled={busy} onClick={()=>void load(next)}>Tải thêm nguồn</button>}
  </div>;
}

export function LayerTools({locked,groups,toggle,filter,toggleFilter}:{filter:boolean;toggleFilter:()=>void;locked:boolean;groups:string[];toggle:(s:Set<string>)=>void}){
  const m=useGis(),layer=m.layer;
  const [create,setCreate]=useState(false);
  const readable=m.layers.filter(r=>r.meta.readable);
  const addBlocked=locked||m.doc.dirty||!m.doc.allowed;
  const commands=[
    [IconPlus,'Thêm lớp',addBlocked,()=>setCreate(true)],
    [IconFolderAdd,'Thêm nhóm cho lớp đang chọn',locked||!layer?.meta.readable||!m.doc.allowed,()=>{
      m.activate(layer!.meta.id);m.inspect(layer!.meta.id);m.open('details');
    }],
    [IconEye,'Hiện tất cả lớp',locked||!readable.some(r=>!r.visible),()=>m.showGroup(readable,true)],
    [IconEyeInvisible,'Ẩn tất cả lớp',locked||!readable.some(r=>r.visible),()=>{m.choose(null);m.showGroup(readable,false);}],
    [IconExpand,'Mở rộng cây lớp',!groups.length,()=>toggle(new Set())],
    [IconShrink,'Thu gọn cây lớp',!groups.length,()=>toggle(new Set(groups))],
  ] as const;
  return <>
    <div role="toolbar" aria-label="Công cụ lớp" className="ovg-layer-tools">
      {commands.map(([Icon,name,disabled,run])=><button type="button" key={name} title={name} aria-label={name} disabled={disabled} onClick={run}><Icon/></button>)}
      {m.desktop&&<button type="button" title="Lọc cây lớp" aria-label="Lọc cây lớp" aria-pressed={filter} disabled={!m.layers.length} onClick={toggleFilter}><IconSearch/></button>}
      <small title="Số lớp">{m.layers.length}</small>
    </div>
    {!m.layers.length&&<div className="ovg-no-layers">
      <IconBranch/><strong>{m.loading?'Đang tải lớp…':m.failure||'Chưa có lớp dữ liệu'}</strong>
      {!m.loading&&!m.failure&&m.doc.allowed&&<button type="button" disabled={addBlocked} onClick={()=>setCreate(true)}><IconPlus/>Tạo lớp đầu tiên</button>}
    </div>}
    {create&&createPortal(<CreateDialog client={m.gis} {...m.scope} mode="layer" disabled={addBlocked}
      onCreated={()=>m.refresh()} onExpired={m.expire} close={()=>setCreate(false)}/>,document.body)}
  </>;
}
