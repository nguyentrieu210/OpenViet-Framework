import {GeometryVertices} from './VertexGrid';
import {useMetric} from './MeasureOptions';
import {FeatureAttributes} from './FeatureAttributes';
import {FeatureTeam} from './FeatureTeam';
import {CadOverlay,cadHandleAt} from './SpatialReview';
import {checkReference} from './cadFrame';
import {RasterSurface} from './RasterSurface';
import {RecordLinks} from './LayerProfiles';
import {checkForm,profile} from './layerProfiles';
import {AttributeTable} from './AttributeTable';
import {useWindowLayers} from './useWindowLayers';
import {createPortal} from 'react-dom';
import {geometryText} from './LiveMeasurements';
import {useId,useRef,useLayoutEffect} from 'react';
import {IconClose,IconPublic} from '@arco-design/web-react/icon';
import {useWorkbench} from '../WorkbenchContext';
import {SpatialTools} from '../SpatialTools';
import {BasemapPicker} from './cartography';
import { Suspense,useContext,useState,useMemo,useEffect } from 'react';
import { IconDelete, IconEdit, IconLocation, IconPlus, IconSearch } from '@arco-design/web-react/icon';
import {sourceMime} from './sourceCatalog';
import {LayerTree} from './ProjectLayers';
import {EditHistory} from './EditHistory';
import {MapControls} from './MapControls';
import {FieldCalculator} from './FieldCalculator';
import {NativeEditor} from './NativeEditor';
import {targetKey} from './mapSelection';
import { GisMap, type MapTool } from './GisMap';
import { editableDraft,toScreen } from './mapGeometry';
import { fieldValue, label, useGis } from './projectModel';
import type { GisFeature, GisField } from './api';

const kinds:Record<string,string> = {Point:'Điểm',LineString:'Đường',Polygon:'Vùng'};
const display = (value:unknown) => value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);

export function MapPanel() {
  const m = useGis();
  const {workspaceActive}=useWorkbench();
  const {globe:Globe,background:Background}=useContext(SpatialTools)?.cartography??{};
  const {terrain,change,tileError,failed,alternate,switchView}=m;
  const [grid,showGrid]=useState(!m.desktop);
  // Keep only the camera across 2D/globe toggles, scoped to this mounted map.
  const globeCamera=useMemo(()=>({current:null}),[m.reviewKey,m.scope.organizationId,m.scope.projectId]);
  const globe=!!Globe&&alternate&&!m.busy;
  const imagery=terrain.startsWith('google-')&&!globe;
  useEffect(()=>{if(m.busy)switchView(false);},[m.busy]);
  const region=useWindowLayers(m,!!workspaceActive&&!globe&&m.desktop);
  const [tiles,reportTiles]=useState('');
  const progress=tileError?'Lỗi ảnh nền':m.layers.some(l=>l.visible&&l.error)?'Lỗi tải lớp':
    m.loading||m.layers.some(l=>l.visible&&l.pending)?'Đang tải lớp':region.status||(imagery?tiles:'');
  // Discard the retained scene when switching projects or losing read access.
  const scope=m.desktop&&workspaceActive&&!globe
    ?JSON.stringify([m.reviewKey,...m.layers.filter(l=>l.meta.readable&&!l.error).map(l=>l.meta.id).sort()])
    :undefined;
  const layers = useMemo(()=>region.layers.map(layer=>{
    if (!m.draft || m.layer?.meta.id !== layer.id) return layer;
    const feature = m.draft.feature;
    return {...layer,features:m.draft.action==='add' ? [...layer.features,feature]
      : layer.features.map(f=>f.id===feature.id ? feature : f)};
  }),[region.layers,m.draft,m.layer]);
  const [tool,setTool]=useState<MapTool>('select');
  const sketching=!globe&&(!!m.drawing||tool==='distance'||tool==='area');
  useEffect(()=>{
    m.setSketching(sketching);
    return ()=>m.setSketching(false);
  },[sketching,m.setSketching]);
  const [fit,fitAll]=useState(0),[setFit,fitSelection]=useState(0);
  const {selection:visible,pick}=m;
  const index=useMemo(()=>{
    const loaded=new Map<string,string>();
    for(const layer of m.mapLayers)for(const f of layer.features)
      loaded.set(targetKey({layerId:layer.id,featureId:f.id}),layer.name+' · '+label(f));
    return loaded;
  },[m.mapLayers]);
  const marked=useMemo(()=>new Set(visible.map(targetKey)),[visible]);
  const incomplete=m.layers.some(l=>l.visible&&(l.pending||l.next||l.error));
  useEffect(()=>{if(m.busy)setTool('select')},[m.busy]);
  const tools=<div role="toolbar" aria-label="Công cụ bản đồ" className="ov-local-gis-tools">
      {!m.desktop&&Globe&&Background&&<div role="group" aria-label="Chế độ bản đồ">
        <button type="button" aria-pressed={!globe} onClick={()=>switchView(false)}>2D</button>
        <button type="button" aria-pressed={globe} disabled={m.busy} onClick={()=>switchView(true)}><IconPublic/>Địa cầu</button>
        {!globe&&<BasemapPicker value={terrain} change={v=>{change(v);failed(false);}}/>}
        {globe&&<button type="button" aria-pressed={grid} onClick={()=>showGrid(!grid)}>Lưới</button>}
      </div>}
      <MapControls desktop={m.desktop} globe={globe} tool={tool} setTool={setTool} busy={m.busy} hasLayer={!!m.mapLayers.length}
        visible={!!m.layer?.visible} fit={()=>fitAll(n=>n+1)} fitLayer={()=>m.fitLayer(n=>n+1)}
        toggleTable={()=>m.open('table')}/>
      {!m.desktop&&!globe&&<button type="button" aria-label="Vẽ đối tượng" title={m.addTool.title}
        disabled={!m.addTool.enabled} onClick={m.addTool.run}><IconPlus/>{m.addTool.title}</button>}
      <span role="status" title="Phép phân tích trong Công cụ PostGIS áp dụng cho toàn lớp">{incomplete?'Chỉ chọn phần đã tải':''}</span>
    </div>;
  const [overSource,highlight]=useState(false);
  useEffect(()=>{
    const end=()=>highlight(false);
    window.addEventListener('dragend',end);
    return ()=>window.removeEventListener('dragend',end);
  },[]);
  const accepts=(e:React.DragEvent)=>!!m.transfer.current&&e.dataTransfer.types.includes(sourceMime)&&
    !m.busy&&!m.loading&&!m.doc.pending&&!m.doc.working&&workspaceActive;
  const press=useRef<[number,number]|null>(null);
  const cad=m.cadFrame&&!m.cadFrame.hidden&&checkReference(m.cadFrame.reference,m.scope,'render').ok?m.cadFrame:undefined;
  return <div ref={m.desktop?m.mountCanvas:undefined} className="ovg-project-map" data-globe={globe}
    onPointerDownCapture={e=>{press.current=[e.clientX,e.clientY]}}
    onClickCapture={e=>{
      // Identify a CAD element without consuming the click: the active map tool still receives it.
      const at=press.current;
      if(!cad||globe||!at||Math.hypot(e.clientX-at[0],e.clientY-at[1])>4||!checkReference(cad.reference,m.scope,'identify').ok)return;
      const handle=cadHandleAt(e.clientX,e.clientY);
      if(handle)m.displayCad({...cad,active:handle});
    }}
    onDragOver={e=>{
      if(!accepts(e))return;
      e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';highlight(true);
    }} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))highlight(false)}}
    onDrop={e=>{
      highlight(false);
      const item=m.transfer.current;
      if(!item||!accepts(e)||item.nonce!==e.dataTransfer.getData(sourceMime))return;
      e.preventDefault();e.stopPropagation();m.transfer.current=null;
      void m.openSource(item.id);
    }}>
    {m.delta.batch&&<div role="status" style={{position:'absolute',zIndex:12,bottom:34,left:10,maxWidth:'90%',background:'#15354a',color:'#fff',padding:'6px 10px',borderRadius:6,display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
      <span>{m.delta.batch.items.length} thay đổi · {m.delta.checking?'Kiểm tra quyền xuất':m.delta.active?'Đang đồng bộ':m.delta.message||(!m.delta.online?'Đã lưu ngoại tuyến':m.delta.batch.sent?'Chờ đối soát':'Đã lưu trên máy')}</span>
      <button disabled={!!m.draft||m.delta.active||!m.delta.online||!m.connected||!m.delta.available} onClick={()=>void m.delta.flush()}>{m.delta.batch.sent?'Đối soát':'Đồng bộ ngay'}</button>
      <button disabled={!m.delta.canDownload} title="Cần kết nối và quyền xuất của lớp" onClick={m.delta.download}>Tải bản nháp</button>
      <button disabled={!!m.draft||m.delta.active} onClick={()=>void m.delta.drop()}>Bỏ lô</button>
    </div>}
    {region.message&&<div className="ovg-window-notice" role="status">
      <span>{region.message}</span><button type="button" onClick={region.cancel}>{region.message.startsWith('Đang đọc')?'Hủy':region.retry?'Thử lại':'Đóng'}</button>
    </div>}
    {overSource&&<div className="ovg-drop-source">Thả để mở lớp trên bản đồ</div>}
    {(m.sourceError||m.progress)&&<div className="ovg-source-status" role={m.sourceError?'alert':'status'}>
      {m.sourceError||m.progress}
      <button onClick={m.stopSource}>{m.progress?'Hủy tải':'Đóng'}</button>
    </div>}
    {m.desktop&&Globe&&<div className="ovg-mode" role="group" aria-label="Chế độ bản đồ">
      <button type="button" aria-pressed={!globe} onClick={()=>switchView(false)}>2D</button>
      <button type="button" aria-pressed={globe} disabled={m.busy} onClick={()=>switchView(true)}><IconPublic/>Địa cầu</button>
    </div>}
    {m.mapTools?createPortal(globe?null:tools,m.mapTools):tools}
    {tileError&&!globe&&<div className="ovg-tile-error" role="status">Không tải được ảnh Google. Đã chuyển về nền tổng quan.
      <button type="button" onClick={()=>m.change(m.unavailable)}>Thử lại ảnh</button> <button type="button" onClick={()=>failed(false)}>Đóng</button></div>}
    {visible.length>0&&!globe&&<div className="ovg-picked">
      <span>Đã chọn {visible.length}{new Set(visible.map(p=>p.layerId)).size>1?' · '+new Set(visible.map(p=>p.layerId)).size+' lớp':''}</span>
      <select aria-label="Đối tượng đã chọn" disabled={m.busy}
        value={m.selected&&marked.has(targetKey(m.selected))?targetKey(m.selected):''}
        onChange={e=>m.choose(visible.find(f=>targetKey(f)===e.target.value)??null,true)}>
        <option value="" disabled>Xem thuộc tính…</option>
        {visible.map(f=><option key={targetKey(f)} value={targetKey(f)}>{index.get(targetKey(f))}</option>)}
      </select>
      <button disabled={m.busy} onClick={()=>fitSelection(n=>n+1)}>Vừa vùng chọn</button>
      <button disabled={m.busy} onClick={()=>pick([],'replace')}>Bỏ chọn</button>
    </div>}
    {globe&&Globe&&<Suspense fallback={<p role="status">Đang mở địa cầu…</p>}>
      <Globe key={m.reviewKey??m.scope.projectId} active={!!workspaceActive} resume={globeCamera}
        pick={pick} marked={marked} toggleGrid={m.desktop?()=>showGrid(!grid):undefined} layers={m.mapLayers} grid={grid} selected={m.selected}
        choose={target=>pick(target?[target]:[],'replace')} center={m.doc.live.current?.center??[107,16]} focusKey={m.zoom}/>
    </Suspense>}
    <GisMap quickCapture={m.desktop&&!m.shapeWork} projectCrs={m.doc.projectCrs} onViewport={region.viewport}
      onCoverage={scope?m.updateCoverage:undefined} trackFrame={m.watchers>0} crsRequest={m.crsRequest} resumeKey={m.desktop&&m.reviewKey&&m.scope.projectId&&m.doc.base&&!m.loading&&!m.failure&&
      (!m.layers.length||m.layers.some(r=>r.meta.readable))?m.reviewKey+':resume-v1':undefined}
      renderScope={scope} progress={progress} preference={m.reviewKey?m.reviewKey+":crs":undefined} ortho={m.desktop&&m.ortho} setOrtho={m.desktop?m.setOrtho:undefined} snapPolicy={m.snapping} onSnapping={value=>m.setSnapping(prev=>({...prev,enabled:value}))}
      configureSnap={()=>m.open('snapping')} frame={m.savedGeometry} navigation={globe?null:m.navigation} digitizingHost={m.digitizing} grid={{visible:grid,change:showGrid}} imagery={imagery||terrain==='off'&&m.rasters.length>0}
      background={!workspaceActive||m.loading||globe||(!Background||terrain==='off')&&!m.rasters.length&&!m.cadFrame&&!m.trail?undefined:(view,size,bearing)=><>
        {Background&&terrain!=='off'&&<Suspense fallback={null}><Background progress={m.desktop?reportTiles:undefined} view={view} size={size} bearing={bearing} source={terrain}
          failed={()=>m.fallback(terrain)}/></Suspense>}
        {m.rasters.map(row=><RasterSurface key={row.item.id} surface={row} view={view} size={size}/>)}
        {m.trail&&<g data-field-route="" pointerEvents="none" fill="none" strokeLinecap="round" strokeLinejoin="round">
          {[7,4].map(width=><polyline key={width} stroke={width===7?'white':'#0070d8'} strokeWidth={width}
            points={m.trail!.points.map(p=>toScreen(p,view,size).join(',')).join(' ')}/>)}
        </g>}
        {cad&&<CadOverlay frame={cad} view={view} size={size}/>}
      </>}
      tool={tool} onToolChange={setTool} activeLayerId={m.layer?.meta.id}
    fitLayerKey={m.layerFit} fitSetKey={setFit} onPick={(hits,mode)=>void region.select(hits,mode)} marked={marked} layers={layers} topLayerFirst onCenter={m.doc.track} restoreCamera={m.doc.camera} selected={m.draft && m.layer ? {layerId:m.layer.meta.id,featureId:m.draft.feature.id} : m.selected}
    editMode={m.drawing} onSelect={target=>void region.select(target?[target]:[])} onCancel={m.cancel} onApply={m.geometry}
    fitKey={m.doc.fit+'-'+fit} fitSelectionKey={m.zoom} disabled={m.saving || !!m.draft}/>
  </div>;
}

function More() {
  const m=useGis(), row=m.layer;
  if (!row) return null;
  return <>
    {row.pending && <p role="status">Đang đọc đối tượng…</p>}
    {row.error && <p role="alert">{row.error}</p>}
    {(row.next || row.error) && <button className="gis-more" disabled={row.pending || m.busy} onClick={()=>m.more(row)}>
      {row.error ? 'Thử lại' : 'Tải thêm đối tượng'}</button>}
  </>;
}

function Search() {
  const m=useGis();
  return <>
    <div className="gis-search"><IconSearch/><input type="search" placeholder="Tìm trong lớp…"
      aria-label="Tìm đối tượng" value={m.filter} onChange={e=>m.search(e.target.value)}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(e.key==='Escape' && m.filter){e.stopPropagation();e.preventDefault();m.search('');}
        if(e.key==='Enter' && m.layer && m.rows.length===1 && !m.busy){
          e.preventDefault();m.choose({layerId:m.layer.meta.id,featureId:m.rows[0].id},true);
        }
      }}/>
      <select aria-label="Tìm theo thuộc tính" value={m.searchField} onChange={e=>m.setColumn(e.target.value)}>
        <option value="">Tất cả</option>
        {m.layer?.meta.fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
    </div>
    {!!m.filter.trim() && <label className="gis-limit-map"><input type="checkbox" checked={m.limitMap}
      disabled={m.busy} onChange={e=>m.setLimitMap(e.target.checked)}/>Chỉ hiện kết quả trên lớp này</label>}
  </>;
}

export function LayersPanel() {
  const m=useGis();
  return <section className="gis-panel ovg-layer-dock" aria-label="Quản lý lớp"><LayerTree/>{!m.desktop&&<Features/>}</section>;
}

export function ObjectsPanel(){
  const m=useGis();
  return <section className="gis-panel ovg-objects">{m.layer?.visible?<Features/>:<p>Chọn một lớp đang hiển thị.</p>}</section>;
}

function Features(){
  const m=useGis(),layer=m.layer;
  return <div className="ovg-inspect-list">{layer?.visible && <>
      <div className="gis-section"><strong>Đối tượng</strong><span>{m.rows.length} / {layer.meta.featureCount ?? layer.features.length}</span>{!m.desktop&&<EditHistory/>}</div>
      <Search/>
      {!m.rows.length && !layer.pending && !layer.error && <p>{m.filter ? 'Không có kết quả trong trang đã tải.' : 'Lớp chưa có đối tượng.'}</p>}
      <div className="gis-list">{m.rows.map(f=><button key={f.id} disabled={m.busy}
        aria-pressed={m.feature?.id===f.id} onClick={()=>m.choose({layerId:layer.meta.id, featureId:f.id},true)}>
        <IconLocation style={{color:layer.color}}/><span>{label(f)}</span></button>)}</div>
      <More/>
    </>}</div>;
}

export function TablePanel() {
  const m=useGis(), row=m.layer;
  const [sort,order]=useState({id:'',asc:true});
  const [whole,showWhole]=useState(false);
  if (!row?.visible) return <p className="gis-empty">Chọn một lớp đang hiển thị.</p>;
  const selection=new Set(m.selection.filter(p=>p.layerId===row.meta.id).map(p=>p.featureId));
  if(whole)return <AttributeTable key={JSON.stringify([m.scope,m.revision,row.meta.id,row.meta.contentRevision,row.meta.schemaRevision])} back={()=>showWhole(false)}/>;
  const selected=m.rows.filter(f=>selection.has(f.id));
  const selectionComplete=!!m.rows.length&&selected.length===m.rows.length;
  const mark=(items:GisFeature[],on:boolean)=>m.pick(items.map(f=>({layerId:row.meta.id,featureId:f.id})),on?'add':'remove',true);
  const sortKey=row.meta.fields.some(f=>f.id===sort.id) ? sort.id : '';
  const value=(f:GisFeature)=>sortKey ? f.properties[sortKey] : f.id;
  const data=[...m.rows].sort((a,b)=>display(value(a)).localeCompare(display(value(b)),'vi',{numeric:true})*(sort.asc ? 1:-1));
  return <div className="gis-panel ovg-table">
    <div className="gis-section"><strong>{row.meta.name}</strong><span>{data.length} đối tượng đã tải{selection.size>0?' · Đã chọn '+selection.size:''}</span>
      <button disabled={m.busy||!row.meta.readable} onClick={()=>{m.search('');showWhole(true)}}>Truy vấn toàn lớp</button>
      <FieldCalculator key={row.meta.id} selected={[...selection]}/></div>
    <Search/>
    <table><thead><tr><th className="ovg-tick">
      <input type="checkbox" aria-label="Chọn các dòng đang hiển thị" checked={selectionComplete}
        ref={el=>{if(el)el.indeterminate=!!selected.length&&!selectionComplete;}}
        disabled={m.busy||!data.length} onChange={e=>mark(data,e.target.checked)}/></th>{[{id:'',name:'Mã'},...row.meta.fields].map(field=><th key={field.id}>
      <button onClick={()=>order({id:field.id,asc:sort.id!==field.id || !sort.asc})}>
        {field.name}{sortKey===field.id && (sort.asc?' ↑':' ↓')}</button></th>)}</tr></thead>
    <tbody>{data.map(f=><tr key={f.id} data-active={m.feature?.id===f.id} data-picked={selection.has(f.id)} onClick={e=>{
      if(!(e.target as Element).closest('button,input,.ovg-tick') && !window.getSelection()?.toString())
        m.choose({layerId:row.meta.id,featureId:f.id},true);
    }}>
      <td className="ovg-tick"><input type="checkbox" checked={selection.has(f.id)} disabled={m.busy}
        aria-label={'Chọn dòng '+f.id} onChange={e=>mark([f],e.target.checked)}/></td>
      <td><button disabled={m.busy} onClick={()=>m.choose({layerId:row.meta.id,featureId:f.id},true)}>{f.id}</button></td>
      {row.meta.fields.map(field=><td key={field.id}>{display(f.properties[field.id])}</td>)}
    </tr>)}</tbody></table><More/>
  </div>;
}

function Field({field}:{field:GisField}) {
  const m=useGis(), draft=m.draft!;
  const original=draft.feature.properties[field.id];
  const initial=original==null?'':String(original);
  const current=Object.hasOwn(draft.changes,field.id) ? draft.changes[field.id] : initial;
  const update=(text:string)=>{
    const changes={...draft.changes,[field.id]:text};
    if (text===initial) delete changes[field.id];
    m.edit({...draft,changes});
  };
  // Rust accepts a non-null empty string. An existing blank must not block unrelated edits.
  const forced=profile(m.layer!).required.includes(field.id);
  const required=forced||!field.nullable && !(draft.action==='save' && field.type==='text' && original==='');
  return <label className="gis-field">{field.name}{field.nullable&&!forced ? '' : ' *'}
    {['boolean','bool'].includes(field.type)
      ? <select required={required} value={current} onChange={e=>update(e.target.value)}>
        <option value="">Chọn giá trị</option><option value="true">Có</option><option value="false">Không</option></select>
      : <input value={current} placeholder={field.type==='timestamp'?'2026-12-15T08:00:00+07:00':undefined} required={required} onChange={e=>update(e.target.value)}/>}
  </label>;
}

export function DetailsPanel() {
  const m=useGis(), row=m.layer, draft=m.modalDraft?null:m.draft;
  if (!row?.visible) return <p className="gis-empty">Chọn lớp để xem thông tin.</p>;
  const meta=row.meta, f=draft?.feature ?? m.feature;
  const fields=draft?.action==='add'||draft?.action==='save';
  const peers=m.peers.length>0&&<p className="ovg-presence"><small>Đang mở dự án: {m.peers.join(', ')}</small></p>;
  if(!f||!meta.readable)return <section className="gis-panel gis-inspect">
    <p className="gis-empty">Chưa chọn đối tượng.</p>{peers}
  </section>;
  const lock=draft?.action==='add'?undefined:m.locks.holder(meta.sourceId,f.id);
  return <section className="gis-panel gis-inspect">
    <div className="gis-section"><strong>{meta.name}</strong></div>
    <p>{kinds[meta.geometryType] || meta.geometryType} · EPSG:{meta.nativeCrs} · {meta.editable ? 'Có quyền sửa' : 'Chỉ đọc'}</p>
    <h3>{draft?.action==='add' ? 'Đối tượng mới' : label(f)}</h3>
    {lock&&<p role="status" className="ovg-lock">Đang được {lock.name} sửa · khóa đến {new Date(lock.expires).toLocaleTimeString('vi-VN')}</p>}
    {peers}
    <FeatureFacts feature={f} selected={!m.busy}/>
    {!draft&&m.desktop&&<FeatureTeam key={JSON.stringify([meta.sourceId,meta.contentRevision,f.id])} layer={meta} id={f.id}/>}
    {!draft&&<RecordLinks row={row} item={f} map/>}
    {!fields&&<FeatureAttributes key={JSON.stringify([meta.id,meta.contentRevision,f.id])} feature={f} layer={meta}/>}

      {!m.busy && <div className="gis-actions">
        {meta.canAttributes && meta.fields.length>0 && <button className="gis-primary" onClick={()=>m.prepare('save',f)}><IconEdit/> Sửa thuộc tính</button>}
        {meta.canGeometry && editableDraft(f.geometry) && <button onClick={()=>{m.draw('edit');m.open('map');}}>Sửa hình học</button>}
        {meta.canDelete && <button className="gis-danger" onClick={()=>m.prepare('remove',f)}><IconDelete/> Xóa</button>}
      </div>}
    {/* Outside the busy-gated actions so a background sync cannot unmount an open native edit. */}
    {meta.canNative && !draft && <NativeEditor key={f.id} layer={meta} id={f.id} disabled={m.busy}/>}
    {draft && <DraftForm/>}
  </section>;
}

function FeatureFacts({feature,selected=false}:{feature:GisFeature;selected?:boolean}){
  const m=useGis(),layer=m.layer;
  const geometry=feature.geometry;
  const canMove=selected&&geometry&&layer?.visible&&layer.meta.canGeometry&&layer.meta.nativeCrs===4326&&
    !layer.pending&&!layer.error&&!m.delta.batch?.sent&&m.delta.ready&&!editableDraft(geometry);
  const metric=useMetric();
  const value=useMemo(()=>geometryText(feature.geometry,metric),[feature.geometry,metric]);
  return <>
    {value&&<div className="ovg-facts" title={feature.geometry?.type==='Point'?'WGS 84':metric.description}>{value}</div>}
    {value&&feature.geometry&&!feature.geometry.type.includes('Point')&&<small>{metric.name}</small>}
    <details className="ovg-tech"><summary>Chi tiết kỹ thuật</summary>
      <small>Mã đối tượng · {feature.id}</small>
    </details>
    {geometry&&<GeometryVertices key={JSON.stringify([feature.id,layer?.meta.id,layer?.meta.contentRevision])}
      geometry={geometry} locate={selected?m.locate:undefined}
      move={canMove?next=>m.prepare('move',{...feature,geometry:next}):undefined}/>}
  </>;
}

function DraftForm({modal=false}:{modal?:boolean}){
  const m=useGis(), draft=m.draft!,meta=m.layer!.meta;
  const fields=draft.action==='add'||draft.action==='save';
  const [invalid,error]=useState('');
  return <form onSubmit={event=>{
      event.preventDefault(); error('');
      try {
        // Changesets replace all properties. Convert only edited controls and merge
        // them into the untouched server snapshot in submit(), preserving null vs ''.
        const values=fields ? Object.fromEntries(meta.fields
          .filter(field=>Object.hasOwn(draft.changes,field.id))
          .map(field=>[field.id,fieldValue(field,draft.changes[field.id])])) : {};
        if(fields)checkForm(m.layer!,{...draft.feature.properties,...values},draft.action==='save'?new Set(Object.keys(values)):undefined);
        void m.submit(values);
      } catch(e){error((e as Error).message);}
    }}>
      <div className="ovg-data-body">
      {modal&&<>
        <div className="ovg-feature-source">{meta.name} · {kinds[meta.geometryType]||meta.geometryType} · EPSG:{meta.nativeCrs}</div>
        {draft.action!=='add'&&<strong>{label(draft.feature)}</strong>}
        <FeatureFacts feature={draft.feature}/>
      </>}
      {!m.delta.ready?<p role="status">{m.delta.message||'Đang mở bộ nhớ thiết bị…'}</p>:
        m.delta.batch?.hold?<p role="alert">Xử lý lô đang chờ trước khi lưu tiếp. {m.delta.batch.hold}</p>:
        m.delta.batch?.sent?<p role="alert">Cần đối soát lô trước khi lưu tiếp.</p>:
        <p role="status">{m.connected?'Lưu trên thiết bị và tự động đồng bộ.':'Đang ngoại tuyến. Thay đổi sẽ tự đồng bộ khi có mạng.'}</p>}
      {draft.action==='remove' && <p role="alert">Xóa đối tượng này khỏi lớp?</p>}
      {draft.action==='move' && <p>Kiểm tra hình học mới trước khi lưu.</p>}
      {fields && <fieldset disabled={m.saving}>{meta.fields.map(field=><Field field={field} key={field.id}/>)}</fieldset>}
      {invalid && fields && <p role="alert">{invalid}</p>}
      {m.warning && <p role="alert">{m.warning}</p>}
      </div>
      <div className="gis-actions">
        <button type="submit" className={draft.action==='remove'?'gis-danger':'gis-primary'} disabled={m.saving||m.delta.active||!m.delta.ready||!!m.delta.batch?.hold||m.delta.batch?.sent}>
          {m.saving?'Đang lưu…':draft.action==='remove'?'Xác nhận xóa':'Lưu thay đổi'}</button>
        <button type="button" disabled={m.saving} onClick={()=>{m.cancel(); error('');}}>Hủy</button>
      </div>
    </form>;
}

export function FeatureDialog(){
  const m=useGis(), ref=useRef<HTMLDialogElement>(null),id=useId();
  useLayoutEffect(()=>{
    const el=ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>('input,select')?.focus();
    return ()=>el.close();
  },[]);
  const title={add:'Đối tượng mới',move:'Cập nhật hình học',remove:'Xóa đối tượng',save:'Sửa thuộc tính'}[m.draft!.action];
  return createPortal(<dialog className="gis-panel ovg-data-dialog" ref={ref} aria-labelledby={id}
    onCancel={e=>{e.preventDefault();if(!m.saving)m.cancel()}}>
    <header><h2 id={id}>{title}</h2>
      <button type="button" aria-label="Đóng" disabled={m.saving} onClick={m.cancel}><IconClose/></button>
    </header>
    <DraftForm modal/>
  </dialog>,document.body);
}
