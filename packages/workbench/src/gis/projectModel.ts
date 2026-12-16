import {overlay as applyDelta,useDelta} from './delta';
import type {Trail} from './fieldRoute';
import type {Surface} from './raster';
import {pencil,type Work} from './geometryPlan';
import {useMapThemes} from './useMapThemes';
import type {LayerState} from './useProject';
import {checkForm,profile} from './layerProfiles';
import {planLabels} from './labelPlan';
import {formula} from './expressions';
import {paintFor,caption} from './styleRules';
import {classesFor,featureColor} from './classification';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {sameSource} from './sourceCatalog';
import {displayTitles,preferences,personalLayer,type LayerPreference} from './layerPreferences';
import {matchesRule,rulesFor,labelField,labelStyle,type LabelStyle} from './mapLabels';
import {snapOptions} from './snapOptions';
import {instant} from './timeSeries';
import type {Terrain} from './cartography';
import { GisError, type GisFeature, type GisField, type GisGeometry, type GisScope } from './api';
import {combineSelection,targetKey,type Change} from './mapSelection';
import type { GisSelection, GisEditMode } from './GisMap';
import { normalizeSearchText } from '../registries';
import { describe, gis as defaultClient, useProject } from './useProject';

export type Panel = 'map' | 'layers' | 'details' | 'style' | 'table' | 'browser' | 'legend' | 'digitizing' | 'objects' | 'project' | 'compare' | 'scene' | 'drawingRef' | 'points3d' | 'temporal' | 'snapping' | 'field';
export type Write = 'save' | 'move' | 'add' | 'remove';
type Draft = { awaiting?:GisFeature; feature:GisFeature; action: Write; operation:string; changes:Record<string,string> };
export function label(feature:GisFeature) {
  return String(feature.properties.name ?? Object.values(feature.properties).find(v => typeof v === 'string' && v.trim()) ?? feature.id);
}

export function fieldValue(field:GisField, text:string) {
  if (field.nullable && (field.type === 'text' ? text === '' : !text.trim())) return null;
  if(field.type==='timestamp'&&instant(text)===null)throw Error(field.name+' cần thời điểm đầy đủ, ví dụ 2026-12-15T08:00:00+07:00');
  if (field.type === 'boolean' || field.type === 'bool') return text === 'true';
  if (['integer','int','int64','float','real','double','number'].includes(field.type)) {
    const n = Number(text);
    if (!text.trim() || !Number.isFinite(n) || (field.type.startsWith('int') && !Number.isSafeInteger(n)))
      throw new Error('Giá trị số không hợp lệ cho ' + field.name);
    return n;
  }
  return text;
}

import {density} from './density';
import {glyph} from './mapLabels';
export function mapViewLayer(row:LayerState,items=row.features,selectable=true){
  const rule=rulesFor(row),classes=classesFor(row);
  return {
    tip:profile(row).tip,paintFor:paintFor(row),textFor:caption(row),labelPlan:planLabels(row,formula),
    colorFor:classes?(props:Record<string,unknown>)=>featureColor(classes,props):undefined,
    selectable,id:row.meta.id,name:row.meta.name,color:row.color,visible:row.visible,
    style:{...row.ref?.style,glyph:glyph(row),density:density(row),minZoom:rule.minZoom,maxZoom:rule.maxZoom,label:row.ref?.display?.labelHidden===true?undefined:
      labelField(row),labels:labelStyle(row.ref?.display)},
    features:rule.filterField?items.filter(f=>matchesRule(f.properties,rule)):items,
  };
}

export function useProjectModel(scope:GisScope, expire:()=>void, open:(id:Panel)=>void, gis = defaultClient, desktopUser?:string, viewer=desktopUser,connected=true) {
  const data = useProject(scope, expire, gis);
  const desktop=!!desktopUser;
  const reviewKey=viewer?'ovf:gis:review:'+JSON.stringify([viewer,scope.organizationId,scope.projectId]):undefined;
  const [overlay,setOverlay]=useState<{scope:string;items:Surface[]}>();
  const rasterKey=JSON.stringify([viewer,scope.organizationId,scope.projectId]);
  const rasters=overlay?.scope===rasterKey?overlay.items:[];
  const paintRaster=(items:Surface[])=>setOverlay({scope:rasterKey,items});
  const prefKey=desktop&&scope.projectId&&reviewKey?reviewKey+':layers':undefined;
  const [prefs,setPrefs]=useState(()=>{
    try{return preferences(prefKey?localStorage.getItem(prefKey):null)}
    catch{return preferences(null)}
  });
  function changePref(id:string,change:LayerPreference){
    if(busy||!prefKey||!data.layers.some(r=>r.meta.id===id&&r.meta.readable))return;
    const next=new Map(prefs);
    const pref={...prefs.get(id),...change};
    if(pref.alias||pref.locked||pref.skip)next.set(id,pref);
    else next.delete(id);
    setPrefs(next);
    try{localStorage.setItem(prefKey,JSON.stringify([...next]))}catch{/* In-memory settings only. */}
  }
  const [draft, edit] = useState<Draft|null>(null);
  const delta=useDelta(reviewKey&&scope.projectId?reviewKey:undefined,viewer,scope,gis,data.layers,connected&&!draft,data.refresh);
  const localRows=useMemo(()=>applyDelta(data.layers,delta.batch),[data.layers,delta.batch]);
  const layers=useMemo(()=>prefs.size?localRows.map(row=>personalLayer(row,prefs.get(row.meta.id))):localRows,[localRows,prefs]);
  const [path,trace]=useState<Trail>();
  const trail=path&&layers.some(r=>r.visible&&r.meta.readable&&r.meta.id===path.layer&&
    r.meta.contentRevision===path.revision&&!r.error&&!r.pending)?path:undefined;
  useEffect(()=>{if(path&&!trail)trace(undefined)},[path,trail]);
  const layer=layers.find(r=>r.meta.id===data.layer?.meta.id);
  const preference='ovf:gis:background:'+desktopUser;
  const [terrain,setTerrain]=useState<Terrain>(()=>{
    if(!desktop)return 'local';
    try{
      const saved=localStorage.getItem(preference);
      if(saved==='local'||saved==='off'||saved==='google-hybrid'||saved==='google-satellite')return saved;
    }catch{/* Private storage may be unavailable. */}
    return 'google-satellite';
  });
  const [unavailable,remember]=useState<Terrain>('google-satellite');
  function change(next:Terrain){
    setTerrain(next);
    failed(false);
    if(desktop)try{localStorage.setItem(preference,next)}catch{/* Keep the choice for this session. */}
  }
  function fallback(source:Terrain){
    if(!source.startsWith('google-'))return;
    remember(source);setTerrain('local');failed(true);
  }
  const [canvasHost,mountCanvas]=useState<HTMLDivElement|null>(null);
  const [navigation,mountNavigation]=useState<HTMLDivElement|null>(null);
  const [tileError,failed]=useState(false);
  const [cadFrame,displayCad]=useState<import('./cadFrame').CadFrame>();
  const [coverage,updateCoverage]=useState<{zoom:number;ids?:Set<string>}>();
  const [watchers,watchFrame]=useState(0);
  const [alternate,switchView]=useState(false);
  const [sketching,setSketching]=useState(false);
  const [digitizing,mountDigitizing]=useState<HTMLDivElement|null>(null);
  const [mapTools,mountTools]=useState<HTMLDivElement|null>(null);
  const [copiedLabel,copyLabel]=useState<LabelStyle>();
  const [exportId,showExport]=useState('');
  const [properties,showProperties]=useState('');
  const [selected, select] = useState<GisSelection|null>(null);
  const [picks,setPicks]=useState<GisSelection[]>([]);
  useEffect(()=>setPicks([]),[data.revision]);
  const [drawing, draw] = useState<GisEditMode>(null);

  const resumeDraft=useRef(false);
  useEffect(()=>{
    if(!draft)resumeDraft.current=false;
    else if(!connected)resumeDraft.current=true;
  },[connected,draft]);
  const [shapeWork,reviewShapes]=useState<Work|null>(null);
  function beginShapes(work:Work){
    const kind=pencil(work.kind,work.layer.geometryType);
    reviewShapes(work);report('');
    if(kind){draw(kind);open('map')}
  }
  function endShapes(refresh=false,message=''){
    reviewShapes(null);draw(null);report(message);
    if(refresh){select(null);setPicks([]);data.refresh()}
  }
  const [saving, setSaving] = useState(false);
  const [warning, warn] = useState('');
  const [notice, report] = useState('');
  const [filter, setFilter] = useState('');
  const [column, setColumn] = useState('');
  const [limitMap, setLimitMap] = useState(false);
  function search(text:string) {setFilter(text);if(!text.trim())setLimitMap(false);}
  const searchField=layer?.meta.fields.some(f=>f.id===column) ? column : '';
  useEffect(()=>{setColumn('');setLimitMap(false);setFilter('');},[layer?.meta.id]);
  const filteredMap=limitMap && !!filter.trim();
  const [layerFit,fitLayer]=useState(0);
  const [zoom, focus] = useState(0);
  const [savedGeometry,frame]=useState<{geometry:GisGeometry}|undefined>();
  const [conflict, stale] = useState(false);
  const request = useRef<AbortController|null>(null);
  const [crsRequest,setDisplayCrs]=useState<{code:number}>();
  const transfer=useRef<{id:string;nonce:string}|null>(null);
  const opening=useRef<AbortController|null>(null);
  const [progress,showProgress]=useState('');
  const [sourceError,failSource]=useState('');
  const blocked=!!(shapeWork||saving||draft||drawing||data.doc.pending||data.doc.working||data.loading||data.failure);
  const busy = Boolean(delta.active||shapeWork||saving || draft || drawing || progress);
  const stopSource=()=>{
    opening.current?.abort();opening.current=null;
    showProgress('');failSource('');
  };
  useEffect(()=>{
    transfer.current=null;
    return ()=>{opening.current?.abort();opening.current=null};
  },[data.revision]);
  useEffect(()=>{if(blocked&&opening.current)stopSource()},[blocked]);
  async function openSource(id:string,signal?:AbortSignal){
    const row=data.catalogLayers.find(r=>r.meta.id===id);
    if(!row?.meta.readable||!row.meta.processable||row.pending||blocked||signal?.aborted||opening.current)return false;
    const ctrl=new AbortController();
    opening.current=ctrl;
    signal?.addEventListener('abort',stopSource,{once:true});
    failSource('');showProgress('Đang kiểm tra quyền…');
    try{
      const meta=await gis.resolveSource(scope,id,ctrl.signal);
      if(ctrl.signal.aborted)return false;
      if(!sameSource(row.meta,meta))throw new GisError(409,'Nguồn đã thay đổi. Làm mới dữ liệu trước khi mở.');
      showProgress('Đang tải '+meta.name+'…');
      const page=await gis.features(scope,meta,undefined,ctrl.signal);
      if(ctrl.signal.aborted||!data.attachSource(meta,page))return false;
      setPicks([]);select(null);search('');switchView(false);open('map');
      if(page.features.length)fitLayer(n=>n+1);
      return true;
    }catch(error){
      if(!ctrl.signal.aborted){
        if(error instanceof GisError&&error.code==='LAYER_READ_REVOKED'){
          setPicks([]);select(null);search('');data.refresh();failSource(describe(error));
        }else if(error instanceof GisError&&[401,403].includes(error.status))expire();
        else failSource(describe(error));
      }
      return false;
    }finally{
      signal?.removeEventListener('abort',stopSource);
      if(opening.current===ctrl){opening.current=null;showProgress('')}
    }
  }
  const feature = layer?.meta.id === selected?.layerId
    ? layer?.features.find(f=>f.id===selected?.featureId) : undefined;
  const rowMatches = useMemo(() => {
    const key = normalizeSearchText(filter);
    return (f:GisFeature)=>!key || (searchField
      ? [f.properties[searchField]] : [f.id,...Object.values(f.properties)])
      .some(value=>normalizeSearchText(String(value ?? '')).includes(key));
  },[filter,searchField]);
  const rows=useMemo(()=>(layer?.features??[]).filter(rowMatches),[layer,rowMatches]);
  const filteredLayerId=filteredMap&&!busy?layer?.meta.id:undefined;
  const themes=useMapThemes(scope.projectId?reviewKey:undefined,layers);
  const layerTitles=useMemo(()=>displayTitles(layers.filter(r=>r.meta.readable).map(r=>r.meta),prefs),[layers,prefs]);
  const mapLayers=useMemo(()=>themes.ordered.filter(row=>row.visible).map(row=>
    mapViewLayer(row,filteredLayerId===row.meta.id?rows:row.features,!prefs.get(row.meta.id)?.skip)
  ),[themes.ordered,rows,filteredLayerId,prefs]);

  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if (!busy||opening.current) return;
    const leave = (event:BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload',leave);
    return ()=>window.removeEventListener('beforeunload',leave);
  },[busy]);

  const selection=useMemo(()=>{
    const keys=new Set<string>();
    for(const layer of mapLayers)for(const f of layer.features)keys.add(targetKey({layerId:layer.id,featureId:f.id}));
    return picks.filter(p=>keys.has(targetKey(p)));
  },[picks,mapLayers]);
  function pick(hits:GisSelection[],mode:Change,fromTable=false){
    if(busy)return;
    const next=combineSelection(selection,hits,mode);
    setPicks(next);
    if(fromTable){
      const here=next.filter(p=>p.layerId===layer?.meta.id);
      select(here.find(p=>p.featureId===feature?.id)??here[0]??null);
    }else choose(next[0]??null);
  }
  function selectRows(layerId:string,ids:Set<string>,loaded:GisFeature[],center?:string){
    if(busy||!layer?.visible||!layer.meta.readable||layer.meta.id!==layerId)return;
    if(loaded.length)data.rememberOriginals(new Map([[layerId,loaded]]));
    const targets=[...ids].map(featureId=>({layerId,featureId}));
    setPicks(previous=>previous.filter(p=>p.layerId!==layerId).concat(targets));
    if(center)choose({layerId,featureId:center},true);
    else select(targets.find(t=>t.featureId===selected?.featureId)??targets[0]??null);
  }
  const capture=layer?.meta.geometryType;
  const addTool={
    id:capture==='Polygon'?'edit.add_polygon':capture==='LineString'?'edit.add_line':'edit.add_point',
    title:capture==='Polygon'?'Thêm vùng':capture==='LineString'?'Thêm đường':capture==='Point'?'Thêm điểm':'Vẽ đối tượng',
    enabled:!!layer?.visible&&layer.meta.readable&&layer.meta.canCreate&&!busy&&!layer.pending&&!layer.error&&
      (capture==='Point'||capture==='LineString'||capture==='Polygon'),
    run(){
      if(!addTool.enabled)return;
      draw(capture as GisEditMode);open('map');
    }
  };
  function choose(target:GisSelection|null, center=false) {
    if (busy) return;
    if(!target)setPicks([]);
    select(target);
    if (!target) return;
    data.setActive(target.layerId);
    if (target.layerId !== layer?.meta.id) search('');
    if (center) { focus(n=>n+1); open('map'); }
    if (!center || window.innerWidth > 900) open('details');
  }
  function refresh() {
    if (saving) return;
    if (busy && !window.confirm('Bỏ thay đổi chưa lưu và tải lại dữ liệu?')) return;
    reviewShapes(null);draw(null); edit(null); warn(''); stale(false); report(''); data.refresh();
  }
  function cancel() {
    stopSource();
    if (saving) return;
    reviewShapes(null);draw(null); edit(null); warn(''); stale(false);
  }
  function prepare(action:Write, current:GisFeature, changes:Record<string,string>={}) {
    if(!layer||prefs.get(layer.meta.id)?.locked)return;
    edit({action,feature:current,operation:crypto.randomUUID(),changes});
    draw(null); warn(''); stale(false); report(''); if(!desktop && action==='save')open('details');
  }
  function geometry(value:GisGeometry) {
    if (!layer || saving) return;
    if(shapeWork&&drawing){reviewShapes({...shapeWork,sketch:value});draw(null);return}
    if (drawing === 'edit' && feature) prepare('move',{...feature,geometry:value});
    else if (drawing && drawing !== 'edit') {
      const properties = Object.fromEntries(layer.meta.fields.map(field=>[field.id,field.nullable ? null : field.type==='boolean' ? false : '']));
      prepare('add',{type:'Feature',id:crypto.randomUUID(),geometry:value,properties});
    }
  }
  function finishWrite(action:Write,target:GisFeature,layerId:string,verified:boolean){
    if(desktop&&(action==='add'||action==='move')&&target.geometry)frame({geometry:target.geometry});
    edit(null);stale(false);warn('');
    if(action==='add')open('details');
    select(action==='remove'?null:{layerId,featureId:target.id});
    report(verified?'Đã xác nhận giao dịch trong lịch sử.':action==='remove'?'Đã xóa đối tượng.':'Đã lưu thay đổi.');
    data.refresh();
  }
  async function verifyWrite(){
    if(!connected||request.current||!draft?.awaiting||!layer)return;
    const controller=new AbortController(),{signal}=controller;
    request.current=controller;setSaving(true);warn('');
    try{
      const confirmed=await gis.featureReceipt(layer.meta,draft.operation,draft.action,draft.awaiting,signal);
      if(signal.aborted)return;
      if(confirmed)finishWrite(draft.action,draft.awaiting,layer.meta.id,true);
      else warn('Chưa tìm thấy giao dịch trong 200 lần ghi gần nhất. Bản nháp vẫn được giữ. Chưa gửi lại.');
    }catch(error){
      if(signal.aborted)return;
      if(error instanceof GisError&&error.status===401)return expire();
      if(error instanceof GisError&&error.status===404){
        // A history resource can be unavailable while the source remains readable.
        try{
          await gis.resolveSource(scope,layer.meta.id,signal);
          if(!signal.aborted)warn('Chưa đọc được lịch sử. Đã giữ bản nháp và chưa gửi lại.');
          return;
        }catch(probe){
          if(signal.aborted)return;
          if(probe instanceof GisError&&probe.status===401)return expire();
          if(!(probe instanceof GisError)||![403,404].includes(probe.status)){
            warn('Chưa xác minh được quyền và giao dịch. Chưa gửi lại.');return;
          }
        }
      }
      if(error instanceof GisError&&[403,404].includes(error.status)){
        edit(null);stale(false);data.revokeWindow(layer.meta.id);data.refresh();return;
      }
      warn(describe(error));
    }finally{
      request.current=null;
      if(!signal.aborted)setSaving(false);
    }
  }
  async function submit(values:Record<string,unknown>,local=false) {
    if(delta.active)return;
    if(local&&draft&&layer&&!draft.awaiting&&!conflict&&!saving&&!prefs.get(layer.meta.id)?.locked){
      setSaving(true);
      try{
        await delta.save(layer.meta,draft.action,{...draft.feature,properties:{...draft.feature.properties,...values}});
        edit(null);draw(null);warn('');stale(false);
      }catch(e){warn((e as Error).message)}finally{setSaving(false)}
      return;
    }
    if(delta.batch){warn('Đang có lô cục bộ. Hãy lưu vào lô hoặc đồng bộ trước.');return}
    if (!connected || (desktop&&!navigator.onLine) || request.current || !draft || !layer || conflict || prefs.get(layer.meta.id)?.locked) return;
    const {action,feature:source,operation} = draft;
    const target={...source,properties:{...source.properties,...values}};
    const controller = new AbortController();
    request.current = controller;
    setSaving(true); warn('');
    try {
      if (resumeDraft.current){
        let now;
        try{now=await gis.resolveSource(scope,layer.meta.id,controller.signal)}
        catch(e){
          if(e instanceof GisError&&[401,403,404].includes(e.status))throw e;
          if(!controller.signal.aborted)warn('Chưa kiểm tra được lớp sau khi kết nối lại. Chưa gửi dữ liệu.');
          return;
        }
        if(controller.signal.aborted)return;
        if(now.sourceId!==layer.meta.sourceId||now.contentRevision!==layer.meta.contentRevision||now.schemaRevision!==layer.meta.schemaRevision){
          stale(true);warn('Phiên bản lớp đã thay đổi khi mất mạng. Chưa gửi dữ liệu.');return;
        }
        resumeDraft.current=false;
      }
      if (action === 'remove') await gis.remove(scope,layer.meta,target.id,operation,controller.signal);
      else await gis[action](scope,layer.meta,target,operation,controller.signal);
      if (controller.signal.aborted) return;
      finishWrite(action,target,layer.meta.id,false);
    } catch(error) {
      if (controller.signal.aborted) return;
      if (error instanceof GisError && error.status===401) return expire();
      // A lost receipt is not a failed edit. Don't send a second mutation.
      const status=error instanceof GisError?error.status:0;
      if(status===403||status===404){
        edit(null);stale(false);data.revokeWindow(layer.meta.id);data.refresh();return;
      }
      const uncertain=!status||status>=500||status===408;
      if(uncertain)edit({...draft,awaiting:target});
      else if(status===400||status===422)edit({...draft,operation:crypto.randomUUID()});
      stale(status!==400&&status!==422);
      warn(uncertain?'Chưa nhận được biên nhận. Kiểm tra lịch sử trước khi bỏ bản nháp.':describe(error));
    } finally {
      request.current=null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  const snapKey=reviewKey&&reviewKey+':snap';
  const [snapping,setSnapping]=useState(()=>{
    try{return snapOptions(snapKey?JSON.parse(localStorage.getItem(snapKey)??'null'):null)}
    catch{return snapOptions()}
  });
  useEffect(()=>{
    if(snapKey)try{localStorage.setItem(snapKey,JSON.stringify(snapping))}catch{/* Session only. */}
  },[snapKey,snapping]);
  return { ...data,delta,addTool,layerTitles,coverage,watchFrame,watchers,updateCoverage,rowMatches,filteredLayerId,trail,trace,connected,cadFrame,displayCad,rasters,paintRaster,shapeWork,beginShapes,endShapes,frameShape:(geometry:GisGeometry)=>frame({geometry}),exportId,showExport,modalDraft:!!draft&&(desktop||draft.action!=='save'),themes,crsRequest,setDisplayCrs,layers,layer,prefs,changePref,openSource,stopSource,sourceError,progress,transfer,canvasHost,mountCanvas,copiedLabel,copyLabel,scope,reviewKey,desktop,snapping,setSnapping,navigation,mountNavigation,savedGeometry,unavailable,fallback,terrain,change,tileError,failed,alternate,switchView,sketching,setSketching,digitizing,mountDigitizing,mapTools,mountTools,layerFit,fitLayer,selection, pick, gis, expire, properties, showProperties, searchField, setColumn, limitMap, setLimitMap, open, mapLayers, zoom, busy, drawing, draw, selected, feature, rows, filter, search, prepare, geometry,
    choose, selectRows, refresh, cancel, draft, edit, saving, submit, verifyWrite, warning, notice, conflict,
    validateAttribute(row:LayerState,f:GisFeature,field:GisField,value:string){
      const next=fieldValue(field,value);
      checkForm(row,{...f.properties,[field.id]:next},new Set([field.id]));
      return next;
    },
    locate(coordinates:[number,number]){
      if(busy)return;
      switchView(false);
      open('map');
      frame({geometry:{type:'Point',coordinates}});
    },
    activate(id:string,reveal=true) {
      if (busy) return;
      const target=layers.find(row=>row.meta.id===id);
      if (!target) return;
      if (reveal&&!target.visible) data.show(target,true);
      setPicks([]); select(null); search(''); data.setActive(id);
    },
  };
}

// The tree and legend can be docked independently. Only intersect geometry on demand.
export function useFrameFilter(enabled:boolean){
  const {coverage,watchFrame}=useGis();
  useEffect(()=>{
    if(!enabled)return;
    watchFrame(n=>n+1);
    return ()=>watchFrame(n=>n-1);
  },[enabled,watchFrame]);
  return enabled?coverage?.ids:undefined;
}

export const ProjectContext = createContext<ReturnType<typeof useProjectModel>|null>(null);
export function useGis() {
  const value=useContext(ProjectContext);
  if (!value) throw Error('GIS workspace missing');
  return value;
}
