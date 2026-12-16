import {useCallback,useEffect,useRef,useState} from 'react';
import {displayBytes} from './labelPlan';
import {catalog,projectCode} from './displayCrs';
import {GisError,type GisClient,type GisScope,type ProjectMap,type MapChange,type ProjectConfig,
  type ProjectViewpoint,type ProjectReference,type ProjectRevision,type ViewIntent} from './api';
import type {LayerState} from './useProject';

// Old MapLibre project zoom is based on a 512 px world at zoom zero.
const initialResolution=2*Math.PI*6378137/512;
export type Camera={center:[number,number];resolution:number;bearing:number;pitch:number};
const cameraFor=(v:ProjectViewpoint):Camera=>({center:[v.longitude,v.latitude],resolution:initialResolution/2**v.zoom,bearing:v.bearing,pitch:v.pitch});
function capture({center:[longitude,latitude],resolution,bearing,pitch}:Camera):ProjectViewpoint {
  const zoom=Math.log2(initialResolution/resolution);
  if(zoom<0||zoom>22||Math.abs(longitude)>180||Math.abs(latitude)>85.05112878)
    throw new Error('Góc nhìn nằm ngoài phạm vi lưu. Hãy chọn mức thu phóng từ 0 đến 22.');
  return {longitude,latitude,zoom,bearing:bearing>180?bearing-360:bearing,pitch,crs:4326};
}

export function applyReferences(rows:LayerState[],config:ProjectConfig){
  const available=new Map(rows.map(r=>[r.meta.id,r]));
  const result:LayerState[]=[];
  // The layer list starts at the top. The service stores paint order (bottom first).
  for(const ref of config.layers.slice().reverse()){
    const row=available.get(ref.layer_id);
    if(!row)continue;
    available.delete(ref.layer_id);
    result.push({...row,outside:false,visible:row.meta.readable&&ref.visible,color:ref.style.color,ref});
  }
  return result.concat([...available.values()].map(r=>({...r,outside:true,visible:false,ref:undefined})));
}

function layerReferences(rows:LayerState[],source:ProjectConfig):ProjectReference[]{
  if(source.layers.some(ref=>!rows.some(r=>r.meta.id===ref.layer_id && r.meta.readable)))
    throw Error('Không đọc được đủ lớp trong bản đã lưu. Tải lại trước khi lưu để tránh mất cấu hình.');
  // Do not add the entire catalog to an existing map. Retain hidden map layers.
  const result=rows.filter(r=>!r.outside&&r.meta.readable&&(r.ref||r.visible)).reverse().map(r=>({
    ...r.ref,layer_id:r.meta.id,visible:r.visible,
    style:{opacity:1,width:2,radius:5,...r.ref?.style,color:r.color}
  }));
  if(result.length>32)throw Error('Một bản đồ dự án chỉ lưu được tối đa 32 lớp.');
  return result;
}

export function useMapDocument(client:GisClient,scope:GisScope,rows:LayerState[],expired:()=>void,
  apply:(rows:LayerState[])=>void, resetCatalog:()=>void) {
  const [projectCrs,setProjectCrs]=useState(4326);
  const [base,setBase]=useState<ProjectMap>();
  const [allowed,allow]=useState(false);
  const [problem,fail]=useState('');
  const [notice,report]=useState('');
  const [working,work]=useState(false);
  const [modified,mark]=useState(false);
  const [conflict,block]=useState(false);
  const [pending,retain]=useState<MapChange>();
  const [revisions,history]=useState<ProjectRevision[]>([]);
  const [next,page]=useState<number|null>(null);
  const [intent,chooseView]=useState<ViewIntent>({mode:'preserve'});
  const [camera,position]=useState<Camera>();
  const [fit,reset]=useState(0);
  const live=useRef<Camera|null>(null);
  const op=useRef<AbortController|null>(null);
  const observers=useRef(new Set<(camera:Camera)=>void>());
  const subscribe=useCallback((fn:(camera:Camera)=>void)=>{
    observers.current.add(fn);
    if(live.current)fn(live.current);
    return ()=>{observers.current.delete(fn)};
  },[]);
  const track=useCallback((center:[number,number],resolution:number,bearing:number,pitch=0)=>{
    live.current={center,resolution,bearing,pitch};
    for(const observer of observers.current)observer(live.current);
  },[]);
  function locate(view:ProjectViewpoint|null){
    position(view?cameraFor(view):undefined);
    reset(n=>n+1);
  }
  const dirty=!!pending||modified||intent.mode!=='preserve';
  useEffect(()=>{
    if(!dirty&&!working)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty,working]);
  useEffect(()=>()=>op.current?.abort(),[]);

  function initialize(map:ProjectMap){
    setProjectCrs(projectCode(map.config.layers));
    setBase(map);fail('');block(false);mark(false);retain(undefined);report('');
    chooseView({mode:'preserve'});history([]);page(null);
    locate(map.config.default_viewpoint);
  }
  function note(error:unknown){
    if(error instanceof GisError&&error.status===401){expired();return}
    if(error instanceof GisError&&error.status===403){
      history([]);page(null);
      fail('Bạn không có quyền thực hiện thao tác này.');
      return;
    }
    fail(error instanceof Error?error.message:'Không đọc được bản đồ dự án.');
  }
  async function run(task:(signal:AbortSignal)=>Promise<void>){
    if(op.current)return;
    const controller=new AbortController();
    op.current=controller;work(true);fail('');report('');
    try{await task(controller.signal)}
    catch(e){if(!controller.signal.aborted)note(e)}
    finally{if(!controller.signal.aborted){op.current=null;work(false)}}
  }
  function discard(){
    if(working||!base||!window.confirm('Bỏ bản nháp hiển thị để rời dự án? Các lần lưu trên máy chủ vẫn giữ nguyên.'))return;
    initialize(base);
    if(base.revision)apply(applyReferences(rows,base.config));else resetCatalog();
  }
  function reload(){
    if(dirty&&!window.confirm('Tải cấu hình mới nhất và bỏ các thay đổi hiển thị chưa lưu?'))return;
    void run(async signal=>{
      const fresh=await client.readMap(scope,signal);
      signal.throwIfAborted();
      initialize(fresh);
      if(fresh.revision)apply(applyReferences(rows,fresh.config));else resetCatalog();
    });
  }
  function saved(change:MapChange,revision:number){
    const {view,base,layers}=change;
    const config:ProjectConfig={basemap:'grid',layers,default_viewpoint:view.mode==='preserve'
      ?base.config.default_viewpoint:view.mode==='set'?view.value:null};
    setProjectCrs(projectCode(config.layers));
    setBase({...base,config,revision});apply(applyReferences(rows,config));
    report('Đã lưu bản đồ · v'+revision);
    block(false);mark(false);retain(undefined);chooseView({mode:'preserve'});history([]);page(null);
  }
  async function checkReceipt(change:MapChange,signal:AbortSignal){
    try{
      const revision=await client.mapReceipt(scope,change,signal);
      signal.throwIfAborted();
      saved(change,revision);
    }catch(error){
      if(signal.aborted) return;
      if(error instanceof GisError && [401,403].includes(error.status))throw error;
      fail('Chưa xác minh được lần lưu. Có thể kiểm tra lại hoặc gửi đúng yêu cầu cũ.');
    }
  }
  function selectProjectCrs(code:number){
    if(!allowed||!base||working||pending||conflict||!catalog.some(c=>c.code===code))return;
    setProjectCrs(code);mark(true);report('');
  }
  function references(){
    const refs=layerReferences(rows,base!.config);
    if(!refs.length&&projectCrs!==projectCode(base!.config.layers))
      throw Error('Cần một lớp để lưu hệ tọa độ dự án.');
    const withCrs=projectCrs!==4326||refs.some(l=>l.display?.projectCrs!==undefined);
    return refs.map(l=>{
      const display=withCrs?{...l.display,projectCrs}:l.display;
      if(display&&displayBytes(display)>16000){
        const name=rows.find(r=>r.meta.id===l.layer_id&&r.meta.readable)?.meta.name??'đang chọn';
        throw Error('Cấu hình lớp '+name+' vượt 16.000 byte. Giảm nhãn riêng hoặc quy tắc rồi lưu lại.');
      }
      return withCrs?{...l,display}:l;
    });
  }
  function save(){
    if(!base||!allowed||conflict||op.current)return;
    void run(async signal=>{
      const change=pending??{base,operation:crypto.randomUUID(),layers:references(),view:intent};
      try{
        const revision=await client.saveMap(scope,change,signal);
        signal.throwIfAborted();
        saved(change,revision);
      }catch(error){
        if(signal.aborted)return;
        if(error instanceof GisError && error.status===401)throw error;
        if(!pending && error instanceof GisError && [400,403,404,409,422].includes(error.status)){
          if(error.code==='NO_CHANGES'){report('Cấu hình đang trùng với bản đã lưu.');mark(false);chooseView({mode:'preserve'});return}
          if(error.status===409){
            block(true);fail('Bản đồ đã thay đổi. Bản nháp được giữ lại. Tải phiên bản mới để đối chiếu.');return;
          }
          if(error.status===403)allow(false);
          throw error;
        }
        retain(change);
        await checkReceipt(change,signal);
      }
    });
  }
  function list(after=0){
    if(!base)return;
    void run(async signal=>{
      const result=await client.mapHistory(scope,base.id,after,signal);
      signal.throwIfAborted();
      history(old=>after?[...old,...result.revisions]:result.revisions);
      page(result.next);
      if(!result.revisions.length&&!after)report('Chưa có phiên bản nào.');
    });
  }
  function restore(row:ProjectRevision){
    if(!allowed||working||pending||conflict)return;
    if(row.config.layers.some(l=>!rows.some(r=>r.meta.id===l.layer_id&&r.meta.readable))){
      fail('Có lớp trong phiên bản này không còn truy cập được.');return;
    }
    if(!window.confirm('Áp dụng cấu hình v'+row.revision+' vào bản nháp? Dữ liệu đối tượng giữ nguyên.'))return;
    const view=row.config.default_viewpoint;
    setProjectCrs(projectCode(row.config.layers));
    apply(applyReferences(rows,row.config));locate(view);
    chooseView(view?{mode:'set',value:view}:{mode:'clear'});
    mark(true);fail('');report('Đang xem bản nháp v'+row.revision+'. Bấm lưu để tạo phiên bản mới.');
  }
  function setView(mode:ViewIntent['mode']){
    try{
      if(mode==='set'){
        if(!live.current)throw Error('Hãy mở bản đồ trước khi lấy góc nhìn.');
        chooseView({mode,value:capture(live.current)});
      }else chooseView({mode});
      report('');fail('');
    }catch(error){note(error)}
  }
  return {projectCrs,selectProjectCrs,live,subscribe,base,allowed,allow,working,dirty,conflict,pending,problem,notice,revisions,next,intent,camera,fit,track,moveCamera:position,
    initialize,note,save,reload,list,restore,setView,locate,discard,
    verify:()=>{if(pending)void run(signal=>checkReceipt(pending,signal))},
    changed:()=>{if(allowed&&base){mark(true);report('')}},
  };
}
