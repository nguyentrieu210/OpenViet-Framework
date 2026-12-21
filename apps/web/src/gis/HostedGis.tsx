import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {useIdentity} from '@openviet-framework/workbench';
import {GisSpace,SpaceMenu,useGisSpace} from './GisSpace';
import Toolbox,{usePlugins} from './Toolbox';
import CloudProjects from './CloudProjects';
import Quality from './Quality';
import Inspector from './Inspector';
import Processing from './Processing';
import type {Patch} from './fieldMath';
import type {Operation} from './vectorOps';
import {saveProject,readProject,type Camera} from './localProject';
import { GisToolbar } from './GisToolbar';
import { AttributeTable } from './AttributeTable';
import { applyGeometry, collection, revise, type DrawMode, type EditHistory, type MapTool } from './localEdits';
import { IconClose, IconLocation, IconSearch } from '@arco-design/web-react/icon';
import { downloadBlob, normalizeSearchText } from '@openviet-framework/workbench';
import { combineSelection,targetKey,type SelectionChange,GisMap, editableDraft, gisPalette, readGeoJson, type GisSelection, type LocalFeature } from '@openviet-framework/workbench/gis/map';
import './hostedGis.css';

import {GoogleTiles,type Source} from './GoogleTiles';
import {overview} from './Overview';
import {LayerDock} from './LayerDock';

const GlobeView = lazy(()=>import('./GlobeView'));

export type LocalLayer = ReturnType<typeof readGeoJson> & {
  id: string; name: string; group?:string; visible: boolean; color: string; file: File;
  style?: {opacity?:number; width?:number; radius?:number; label?:string};
  history?: EditHistory; changed?: boolean;
};
const mib = 1024 * 1024;
const pageSize = 60;

function display(value: unknown): string {
  if (value == null) return '—';
  if (typeof value !== 'object') return String(value);
  try { return JSON.stringify(value); } catch { return 'Dữ liệu lồng nhau quá sâu'; }
}

function label(feature: LocalFeature) {
  const { name, title, ten } = feature.properties;
  return display(name ?? ten ?? title ?? feature.sourceId ?? ('Đối tượng ' + feature.id));
}

import {OrthoTiles,footprint,type MapPack} from '../flycam/mapExchange';
type LocalProps={onFlycam?:()=>void; active: boolean; onCloud: () => void; incoming?:File; consumed?:()=>void};
export default function HostedGis(props:LocalProps){
 const {principal}=useIdentity();
 return <LocalGis {...props} owner={JSON.stringify([principal?.tenant_id,principal?.user_id])}/>
}
export function LocalGis({active,onCloud,onFlycam,incoming,consumed,owner,pack}:LocalProps&{owner:string;pack?:MapPack}){
  const [showPhoto,setPhoto]=useState(true),[opacity,setOpacity]=useState(100);
  const extent=useMemo(()=>pack&&showPhoto?footprint(pack):undefined,[pack,showPhoto]);
  const picker = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const reading = useRef(false);
  const [pending, setPending] = useState(false);
  const [over, setOver] = useState(false);
  const [notice, setNotice] = useState('');
  const [layers, setLayers] = useState<LocalLayer[]>([]);
  const [focus, setFocus] = useState('');
  const [selection,mark]=useState<GisSelection[]>([]);
  const selected=selection[0]??null;
  const marked=useMemo(()=>new Set(selection.map(targetKey)),[selection]);
  const [fitSet,setFitSet]=useState(0);
  function setSelected(next:GisSelection|null){mark(next?[next]:[])}
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [zoom, setZoom] = useState(0);
  const [fit, setFit] = useState(0);
  const [fitLayer, setFitLayer] = useState(0);
  const [globe,setGlobe]=useState(false);
  const [mode, setMode] = useState<DrawMode | null>(null);
  const [tool, setTool] = useState<MapTool>('select');
  const layer = layers.find(l => l.id === focus) ?? layers[0];
  const chosen = selected?.layerId === layer?.id && layer
    ? layer.features.find(f => f.id === selected?.featureId) : undefined;
  const matches = useMemo(() => {
    const term = normalizeSearchText(query.trim());
    const features = layer?.features ?? [];
    return !term ? features : features.filter(f =>
      normalizeSearchText(label(f) + ' ' + display(f.properties)).includes(term));
  }, [layer, query]);

  function pick(hits:GisSelection[],how:SelectionChange){
    if(mode||pending||!active)return;
    const next=combineSelection(selection,hits,how);
    const first=next[0];
    if(first){
      if(first.layerId!==layer?.id){setFocus(first.layerId);setQuery('');setLimit(pageSize)}
      space.open('feature');
    }
    mark(next);
  }

  function choose(next: GisSelection | null, locate = false, retain=false) {
    if (mode) return;
    if (next && next.layerId !== layer?.id) {
      setFocus(next.layerId);
      setQuery('');
      setLimit(pageSize);
    }
    if(next&&retain&&marked.has(targetKey(next)))mark([next,...selection.filter(r=>targetKey(r)!==targetKey(next))]);
    else setSelected(next);
    if(next)space.open('feature');
    if (locate) setZoom(n => n + 1);
  }

  function activate(id: string) {
    setFocus(id);
    setSelected(null);
    setQuery('');
    setLimit(pageSize);
  }

  async function open(files: File[]) {
    if (!active || mode || reading.current || !files.length) return;
    setNotice('');
    if(files.some(f=>/\.ovgis(?:\.json)?$/i.test(f.name))){
      if(files.length!==1){setNotice('Chỉ chọn một dự án khi mở.');return}
      reading.current=true;setPending(true);
      try{await restore(files[0],false)}catch(e){setNotice(e instanceof Error?e.message:'Không đọc được dự án.')}
      finally{reading.current=false;setPending(false)}
      return;
    }
    if (files.length + layers.length > 20) {
      setNotice('Có thể mở cùng lúc tối đa 20 lớp.');
      return;
    }
    reading.current = true;
    setPending(true);
    const added: LocalLayer[] = [];
    const used = layers.reduce((n, l) => ({
      parts: n.parts + l.parts, vertices: n.vertices + l.vertices, bytes: n.bytes + l.file.size,
    }), {parts: 0, vertices: 0, bytes: 0});
    const errors: string[] = [];
    try {
      for (const file of files) {
        try {
          if (file.size > 8 * mib || used.bytes + file.size > 32 * mib)
            throw new Error('Tối đa 8 MiB mỗi tệp và 32 MiB trên bản đồ.');
          const native=/\.(geojson|json)$/i.test(file.name);
          const raw=native?JSON.parse(await file.text()):await (await import('./importVector')).importVector(file);
          const data=readGeoJson(raw,used);
          const source=native?file:new File([JSON.stringify(collection(data.features))],file.name.replace(/\.[^.]+$/,'')+'.geojson',{type:'application/geo+json'});
          if(source.size>8*mib||used.bytes+source.size>32*mib)throw Error('Lớp sau chuyển đổi vượt giới hạn bộ nhớ bản đồ.');
          const id = ++sequence.current;
          added.push({...data, id: String(id), name: file.name, file:source, visible: true,
            color: gisPalette[(id - 1) % gisPalette.length]});
          used.parts += data.parts;
          used.vertices += data.vertices;
          used.bytes += source.size;
        } catch (error) {
          errors.push(file.name + ' · ' + (error instanceof Error && !(error instanceof SyntaxError)
            ? error.message : 'Không đọc được GeoJSON.'));
        }
      }
      if (added.length) {
        setLayers(current => current.concat(added));
        activate(added[0].id);setGlobe(false);space.open('map');
      }
      setNotice(errors.join(' '));
    } finally {
      reading.current = false;
      setPending(false);
    }
  }

  const received=useRef<File|undefined>(undefined);
  useEffect(()=>{
    if(!incoming){received.current=undefined;return;}
    if(!active || mode || pending || reading.current || received.current===incoming)return;
    received.current=incoming;
    consumed?.();
    void open([incoming]);
  },[active,mode,pending,incoming,consumed]);

  const [terrain,setTerrain]=useState<Source>('local');
  const google=terrain==='google-hybrid'||terrain==='google-satellite';
  const [grid,setGrid]=useState(true);

  const space=useGisSpace(owner);
  const plugins=usePlugins(owner);
  const [operation,process]=useState<Operation>();
  useEffect(()=>{if(pack){setGlobe(false);setPhoto(true);setOpacity(100);setFit(n=>n+1)}},[pack]);
  const [restoreCamera,setRestore]=useState<Camera>();
  const [synced,sync]=useState<{version:unknown;name:string}>();
  const [viewKey,setViewKey]=useState('');
  const keyOf=(v:Camera)=>[...v.center,v.resolution,v.bearing,v.pitch??0].map(n=>n.toFixed(8)).join(',');
  const version=()=>({layers,grid,view:keyOf(camera.current)});
  const camera=useRef<Camera>({center:[107,16],resolution:2500,bearing:0});
  const trackCenter=useCallback((center:[number,number],resolution:number,bearing:number,pitch=0)=>{
    camera.current={center,resolution,bearing,pitch};
    setViewKey(keyOf(camera.current));
  },[]);
  const last=synced?.version as ReturnType<typeof version>|undefined;
  const saved=last?.layers===layers && last.grid===grid && last.view===viewKey;
  const dirty = !!mode || (!saved && (layers.some(row=>row.changed)||!!synced));
  useEffect(()=>{
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);


  const cloudStatus=saved ? 'Đã lưu trên Cloud' : synced || layers.some(l=>l.changed) ? 'Chưa lưu lên Cloud' :
    layers.length ? 'Lưu lên Cloud' : 'Dự án Cloud';
  const snapshot=()=>saveProject(layers,camera.current,grid);
  function exportProject(){
    try{downloadBlob(snapshot(),'Ban-do.ovgis')}
    catch(e){setNotice(e instanceof Error ? e.message : 'Không xuất được dự án.')}
  }
  async function restore(file:File,cloud=true){
    const project=await readProject(file);
    if(layers.length && !window.confirm('Mở dự án này sẽ thay thế các lớp hiện tại. Tiếp tục?'))throw Error('Đã hủy mở dự án.');
    sequence.current=project.layers.length;
    setLayers(project.layers);
    activate(project.layers[0]?.id??'');
    setGrid(project.grid);setGlobe(false);setTool('select');setRestore(project.camera);
    setTerrain('local');
    sync(cloud?{version:{layers:project.layers,grid:project.grid,view:keyOf(project.camera)},name:file.name}:undefined);
    setNotice('');
    space.open('layers');
    space.open('map');
  }
  function resultLayer(name:string,geojson:unknown){
    if(!active||mode||pending||layers.length>=20)throw Error('Đóng bớt lớp hoặc kết thúc thao tác trước.');
    const used=layers.reduce((n,l)=>({parts:n.parts+l.parts,vertices:n.vertices+l.vertices,bytes:n.bytes+l.file.size}),
      {parts:0,vertices:0,bytes:0});
    const data=readGeoJson(geojson,used);
    const file=new File([JSON.stringify(geojson)],name+'.geojson',{type:'application/geo+json'});
    if(file.size>8*mib||used.bytes+file.size>32*mib)throw Error('Đã vượt giới hạn dữ liệu của bản đồ.');
    const id=++sequence.current;
    setLayers([{...data,id:String(id),name,visible:true,file,changed:true,color:gisPalette[(id-1)%gisPalette.length]},...layers]);
    activate(String(id));setGlobe(false);space.open('layers');space.open('map');
  }


  const singleLayer=!!layer&&selection.length>0&&selection.every(r=>r.layerId===layer.id);
  function selectedRows(){
    return layer.features.filter(f=>marked.has(targetKey({layerId:layer.id,featureId:f.id})));
  }
  function removeSelected(){
    if(!active||mode||pending||!layer?.visible||!singleLayer)return;
    if(!window.confirm('Xóa '+selection.length+' đối tượng khỏi lớp '+layer.name+'? Có thể hoàn tác bằng Ctrl+Z.'))return;
    try{
      const features=layer.features.filter(f=>!marked.has(targetKey({layerId:layer.id,featureId:f.id})));
      const {parts,vertices}=features.length?readGeoJson(collection(features)):{parts:0,vertices:0};
      const next=revise(layers,layer,chosen?.id,{features,parts,vertices,changed:true});
      setLayers(next.layers);mark([]);setNotice('');setTool('select');
    }catch(e){setNotice(e instanceof Error?e.message:'Không xóa được đối tượng.')}
  }
  function exportSelected(){
    if(!singleLayer||!layer?.visible||mode||pending)return;
    try{
      downloadBlob(new Blob([JSON.stringify(collection(selectedRows()))],{type:'application/geo+json'}),
        layer.name.replace(/\.[^.]+$/,'')+'.selection.geojson');
    }catch{setNotice('Không thể xuất tập chọn.')}
  }
  const editable = selection.length===1 && !!(layer?.visible && chosen && editableDraft(chosen.geometry));
  function create() {
    if (pending || mode || layers.length >= 20) {
      setNotice('Đóng bớt lớp trước khi tạo lớp mới.');
      return false;
    }
    setGlobe(false);
    const id = ++sequence.current;
    const name = 'Lớp ' + id + '.geojson';
    const file = new File([JSON.stringify(collection([]))], name, {type:'application/geo+json'});
    setLayers(current => [{id:String(id), name, file, visible:true, color:gisPalette[(id-1)%gisPalette.length],
      features:[], vertices:0, parts:0}, ...current]);
    activate(String(id));
    setNotice('');
    return true;
  }

  function start(kind: DrawMode) {
    if (pending || mode || (kind === 'edit' && !editable)) return;
    if (!layer && !create()) return;
    if (layer && !layer.visible) setLayers(layers.map(l => l === layer ? {...l, visible:true} : l));
    setTool('select');
    setNotice('');
    setMode(kind);
  }

  function change(action: 'undo' | 'redo' | NonNullable<LocalFeature['geometry']>) {
    if (!layer || pending || !active || !layer.visible) return;
    try {
      if (typeof action !== 'string' && !mode) return;
      const next = revise(layers, layer, chosen?.id, typeof action === 'string' ? action :
        applyGeometry(layer, mode!, action, chosen?.id));
      setLayers(next.layers);
      setSelected(next.featureId ? {layerId: layer.id, featureId: next.featureId} : null);
      setQuery('');
      setLimit(pageSize);
      setMode(null);
      setNotice('');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Không thể cập nhật lớp.');
    }
  }

  function update(featureId:string,key:string,value:string|number|boolean|null) {
    if (!active || !layer || mode || pending || ['__proto__','prototype','constructor'].includes(key)) return false;
    const index=layer.features.findIndex(f=>f.id===featureId);
    if (index<0) return false;
    const features=layer.features.slice();
    const row=features[index];
    features[index]={...row,properties:{...row.properties,[key]:value}};
    try {
      const next=revise(layers,layer,chosen?.id,{features,featureId,parts:layer.parts,vertices:layer.vertices,changed:true});
      setLayers(next.layers);
      if(!marked.has(targetKey({layerId:layer.id,featureId})))setSelected({layerId:layer.id,featureId});
      setNotice('');
      return true;
    } catch(error) {
      setNotice(error instanceof Error ? error.message : 'Không thể cập nhật thuộc tính.');
      return false;
    }
  }

  function bulk(field:string,patch:Patch){
    if(!active||!layer?.visible||mode||pending||!patch.size)return false;
    const features=layer.features.map(f=>patch.has(f.id)?
      {...f,properties:{...f.properties,[field]:patch.get(f.id)}}:f);
    try{
      const next=revise(layers,layer,chosen?.id,{features,featureId:chosen?.id,parts:layer.parts,vertices:layer.vertices,changed:true});
      setLayers(next.layers);setNotice('');return true;
    }catch(e){
      setNotice(e instanceof Error?e.message:'Không thể cập nhật lớp.');
      return false;
    }
  }

  function download() {
    if (!layer || mode) return;
    if (!layer.changed) return downloadBlob(layer.file, layer.file.name);
    try {
      const data = new Blob([JSON.stringify(collection(layer.features))], {type:'application/geo+json'});
      downloadBlob(data, layer.name.replace(/\.(geojson|json|zip|kml|gpx|csv)$/i, '') + '.edited.geojson');
    } catch {
      setNotice('Không thể xuất lớp có thuộc tính lồng nhau quá sâu.');
    }
  }

  const canUndo = !!(layer?.visible && layer.history?.past.length);
  const canRedo = !!(layer?.visible && layer.history?.future.length);
  useEffect(() => {
    if (!active) return;
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.repeat ||
        (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable=true],[role=dialog]'))) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s' && !e.shiftKey) {
        e.preventDefault();
        if (!mode && !pending) space.open('cloud');
        return;
      }
      if (e.key === 'F6') {
        e.preventDefault();
        space.toggle('table');
        return;
      }
      if(tool==='poly'&&e.target instanceof SVGSVGElement)return;
      if (mode || pending || tool === 'distance' || tool === 'area' || !(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      const undo = key === 'z' && !e.shiftKey;
      if (!(undo ? canUndo : canRedo)) return;
      e.preventDefault();
      change(undo ? 'undo' : 'redo');
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  });

  return <section className="ov-local-gis" aria-label="OpenViệt GIS" data-over={over}
    onDragOver={e => {e.preventDefault(); setOver(!pending && !mode);}}
    onDragLeave={e => {if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);}}
    onDrop={e => {e.preventDefault(); setOver(false); void open(Array.from(e.dataTransfer.files));}}>
    <input hidden type="file" multiple accept=".geojson,.json,.kml,.gpx,.csv,.zip,.ovgis,application/geo+json" ref={picker} aria-label="Chọn tệp GeoJSON"
      onChange={e => {void open(Array.from(e.target.files ?? [])); e.target.value = '';}} />
    <GisToolbar status={cloudStatus} exportProject={exportProject} menu={<SpaceMenu space={space}/>}
      tools={()=>space.open('tools')} cloud={()=>space.open('cloud')} globe={globe} switchMode={value=>{
      if(!mode) setGlobe(value);
    }} dock={space.has('layers')} toggleDock={()=>space.toggle('layers')}
      open={() => picker.current?.click()} create={create} download={download} pending={pending}
      full={layers.length >= 20} hasLayer={!!layer} changed={!!layer?.changed} visible={!!layer?.visible}
      tool={tool} setTool={setTool} fit={() => setFit(n => n + 1)} fitLayer={() => setFitLayer(n => n + 1)}
      table={space.has('table')} toggleTable={()=>space.toggle('table')} mode={mode} start={start}
      editable={editable} undo={canUndo} redo={canRedo} restore={change} />
    {notice && <div role="alert">{notice}</div>}
    {operation && <Processing initial={operation} layers={layers} layer={layer} close={()=>process(undefined)} add={resultLayer}/>}
    <GisSpace ready={space.ready} slots={{
      layers:<div className="ld-host" inert={!!mode}>
        <LayerDock ortho={pack?{visible:showPhoto,show:setPhoto,opacity,setOpacity,fit:()=>{setPhoto(true);setGlobe(false);setFit(n=>n+1);space.open('map')}}:undefined} info={()=>space.open('info')} terrain={terrain} changeTerrain={setTerrain} layers={layers} layer={layer} pending={pending} open={()=>picker.current?.click()}
          onCloud={onCloud} onFlycam={onFlycam} close={()=>space.close('layers')} grid={grid} changeGrid={setGrid}
          apply={(next,id)=>{
            if (mode) return;
            const removed = layers.find(l => l.changed && !next.some(row => row.id === l.id));
            if (removed && !saved && !window.confirm('Đóng ' + removed.name + '? Mọi chỉnh sửa chưa tải xuống sẽ mất.')) return;
            setLayers(next);
            if ((id!==undefined && id!==layer?.id) || !next.length) activate(id ?? '');
            else {
              const remaining=selection.filter(r=>next.some(l=>l.id===r.layerId&&l.visible));
              if(remaining.length!==selection.length){
                mark(remaining);
                if(remaining.length)setFocus(remaining[0].layerId);
              }
            }
          }}>
        {layer?.visible && <>
          <div className="gis-section"><strong>Đối tượng</strong><span>{matches.length}</span></div>
          <div className="gis-search"><IconSearch /><input type="search" placeholder="Tìm trong lớp…" aria-label="Tìm đối tượng"
            value={query} onChange={e => {setQuery(e.target.value); setLimit(pageSize);}} /></div>
          <div className="gis-list">
            {matches.slice(0, limit).map(f => <button key={f.id} type="button" data-testid="gis-local-feature"
              aria-pressed={marked.has(targetKey({layerId:layer.id,featureId:f.id}))}
              onClick={e=>e.shiftKey||e.ctrlKey||e.metaKey||e.altKey?
                pick([{layerId:layer.id,featureId:f.id}],e.altKey?'remove':e.shiftKey?'add':'toggle'):
                choose({layerId: layer.id, featureId: f.id}, !!f.geometry)}>
              <IconLocation /><span>{label(f)}</span>
            </button>)}
            {!matches.length && <p>Không có đối tượng phù hợp.</p>}
            {matches.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>Xem thêm</button>}
          </div>
        </>}
        </LayerDock>
      </div>,
      map:<div className="ov-local-map" data-globe={globe}>
        {globe && <Suspense fallback={<div role="status">Đang mở địa cầu…</div>}>
          <GlobeView pick={pick} marked={marked} active={active} center={camera.current.center} layers={layers} grid={grid} selected={selected} choose={choose} focusKey={zoom}/>
        </Suspense>}
        <GisMap restoreCamera={restoreCamera} onCenter={trackCenter} fitSource={extent} background={pack && active && !globe && showPhoto ? (view,size)=><OrthoTiles pack={pack} view={view} size={size} opacity={opacity}/> : !active || globe || terrain==='off'?undefined:terrain==='local'?overview:
            (view,size)=><GoogleTiles view={view} size={size} source={terrain} failed={()=>{
              setTerrain('local');setNotice('Chưa tải được ảnh Google. Đã chuyển về nền tổng quan. Chọn lại nền Google để thử lại.');
            }}/>} imagery={google && !globe} layers={layers} topLayerFirst grid={{visible:grid,change:setGrid}} selected={selected}
          marked={marked} onPick={pick} fitSetKey={fitSet} onSelect={choose} disabled={!active||globe} editMode={mode} onApply={change}
          onCancel={() => {setMode(null); setNotice('');}}
          tool={tool} onToolChange={setTool} activeLayerId={layer?.id} fitLayerKey={fitLayer}
          fitKey={fit + ':' + layers.filter(l => l.visible).map(l => l.id).sort().join(',')} fitSelectionKey={zoom} />
      </div>,
      table:<AttributeTable bulk={bulk} marked={marked} pick={pick} update={update} layers={layers} layer={layer} selected={selected} choose={choose}
        activate={activate} close={()=>space.close('table')} disabled={!active || !!mode || pending}/>,
      feature:<Inspector tab="feature" selection={selection.length>0&&<div className="gsi-selected" role="group" aria-label="Tập chọn">
        <div><strong>Đã chọn {selection.length}</strong>
          <button type="button" disabled={!!mode||pending} onClick={()=>mark([])}>Bỏ chọn</button></div>
        {selection.length>1&&<select aria-label="Xem đối tượng trong tập chọn" disabled={!!mode||pending}
          value={targetKey(selection[0])} onChange={e=>choose(selection.find(r=>targetKey(r)===e.target.value)??null,false,true)}>
          {layers.flatMap(l=>l.features.flatMap(f=>{
            const key=targetKey({layerId:l.id,featureId:f.id});
            return marked.has(key)?[<option key={key} value={key}>{l.name} · {label(f).slice(0,96)} · #{f.id}</option>]:[];
          }))}
        </select>}
        <div className="gsi-actions">
          {selection.length>1&&<button type="button" disabled={!!mode||globe} onClick={()=>setFitSet(n=>n+1)}>Vừa tập chọn</button>}
          {singleLayer?<><button type="button" disabled={!!mode||pending} onClick={exportSelected}>Xuất tập chọn</button>
            <button type="button" className="gsi-remove" disabled={!!mode||pending} onClick={removeSelected}>Xóa đã chọn</button></>:
            <button type="button" disabled={!!mode||pending} onClick={()=>pick(selection.filter(r=>r.layerId===layer.id),'replace')}>Giữ riêng lớp này</button>}
        </div>
      </div>} layer={layer} feature={chosen} editable={editable} disabled={!!mode||pending}
        locate={()=>setZoom(n=>n+1)} edit={()=>{setGlobe(false);space.open('map');start('edit')}} table={()=>space.open('table')}/>,
      info:<Inspector tab="layer" projectStatus={saved?'Đã lưu · '+synced?.name:'Chưa lưu lên Cloud'} layer={layer} editable={false} disabled={!!mode||pending}
        locate={()=>{setGlobe(false);space.open('map');setFitLayer(n=>n+1)}} edit={()=>{}} table={()=>space.open('table')}/>,
      cloud:pack?<p>Lớp bình đồ chỉ ở phiên GIS này. Lưu các lớp vector bằng Xuất dự án.</p>:<CloudProjects version={version} snapshot={snapshot} restore={restore}
        saved={(name,version)=>sync({name,version})} busy={pending||!!mode||!active}/>,
      tools:<Toolbox plugins={plugins} ready={!!layer && !pending && !mode}
        toggle={id=>{plugins.toggle(id);if(id==='quality')space.close('quality')}}
        run={id=>id==='quality'?space.open('quality'):process(id)}/>,
      quality:plugins.disabled.includes('quality')?<button type="button" onClick={()=>space.open('tools')}>Quản lý plugin</button>:
        <Quality layer={layer} choose={choose} disabled={pending||!!mode||!active}/>,
    }}/>
  </section>;
}
