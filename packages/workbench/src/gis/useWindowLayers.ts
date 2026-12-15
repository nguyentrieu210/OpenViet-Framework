import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {GisError,type WindowBounds,type WindowFeature,type GisFeature,type GisLayer} from './api';
import {canWindow,visibleBounds} from './mapWindow';
import type {MapSize,MapView} from './mapGeometry';
import type {GisMapLayer,GisSelection} from './GisMap';
import {rulesFor} from './mapLabels';
import type {Change} from './mapSelection';
import type {useGis} from './projectModel';

type Target={meta:GisLayer;min:number;max:number};
type Region={box:WindowBounds;zoom:number};
type Frame={features:WindowFeature[];complete:boolean};
type Scene={key:string;frames:Map<string,Frame>;message:string};
type Model=ReturnType<typeof useGis>;

function failed(m:Model,id:string,error:unknown){
  if(error instanceof GisError){
    if(error.status===401)m.expire();
    if(error.status===403)m.revokeWindow(id);
    return error.message;
  }
  return 'Không tải được dữ liệu theo vùng.';
}

// Geometry previews never enter the table, clipboard, changesets or export.
// Full reads use the original project, source and revisions even after a pan.
export function useWindowLayers(m:Model,enabled:boolean){
  const current=useRef(m);
  current.current=m;
  const targets:Target[]=[];
  if(enabled&&!m.loading&&!m.failure)for(const row of m.layers){
    if(!row.visible||row.error||!row.next||!canWindow(row.meta))continue;
    const rule=rulesFor(row);
    if(rule.filterField||(m.limitMap&&m.filter.trim()&&row.meta.id===m.layer?.meta.id))continue;
    targets.push({meta:row.meta,min:rule.minZoom,max:rule.maxZoom});
  }
  const key=targets.length?JSON.stringify([m.reviewKey,m.revision,...targets.map(({meta:r,min,max})=>
    [r.organizationId,r.projectId,r.id,r.sourceId,r.contentRevision,r.schemaRevision,min,max])]):'';
  const [limits,setLimits]=useState<{key:string;boxes:Map<string,WindowBounds>}>();
  const [scene,setScene]=useState<Scene>();
  const [notice,inform]=useState('');
  const loads=useRef<AbortController|null>(null);
  const details=useRef<AbortController|null>(null);
  const [retry,repeat]=useState(0);
  const [loading,progress]=useState(false);

  useEffect(()=>{
    if(!key){setLimits(undefined);return}
    const signal=new AbortController();
    const boxes=new Map<string,WindowBounds>();
    void (async()=>{
      for(const {meta} of targets){
        try{
          const box=await m.gis.displayExtent(m.scope,meta,signal.signal);
          if(signal.signal.aborted)return;
          if(box)boxes.set(meta.id,box);
        }catch(error){
          if(signal.signal.aborted)return;
          inform(failed(m,meta.id,error));
        }
      }
      if(!signal.signal.aborted)setLimits({key,boxes});
    })();
    return ()=>signal.abort();
  },[key,retry]);

  useLayoutEffect(()=>{
    inform('');setScene(undefined);progress(false);
    return ()=>{loads.current?.abort();details.current?.abort()};
  },[key,retry]);
  useLayoutEffect(()=>{
    details.current?.abort();
    inform('');
  },[m.busy,m.layer?.meta.id,m.selected?.featureId,m.selection]);

  const viewport=useCallback((view:MapView,size:MapSize,bearing:number,pitch:number,zoom:number,paused:boolean)=>{
    loads.current?.abort();
    if(!key||paused){progress(false);return}
    const box=visibleBounds(view,size,bearing,pitch);
    if(!box){setScene(undefined);progress(false);return}
    const region:Region={box,zoom};
    const ctrl=new AbortController();
    loads.current=ctrl;
    const timer=window.setTimeout(async()=>{
      progress(true);
      const frames=new Map<string,Frame>();
      let message='';
      try{
        for(const {meta,min,max} of targets){
          if(region.zoom<min||region.zoom>max)continue;
          try{
            const page=await m.gis.viewport(m.scope,meta,region.box,ctrl.signal);
            if(ctrl.signal.aborted)return;
            frames.set(meta.id,page);
          }catch(error){
            if(ctrl.signal.aborted)return;
            message=failed(m,meta.id,error);
          }
        }
        if(!ctrl.signal.aborted)setScene({key,frames,message});
      }finally{if(!ctrl.signal.aborted)progress(false)}
    },180);
    return ()=>{window.clearTimeout(timer);ctrl.abort()};
  },[key,retry]);

  const layers=useMemo<GisMapLayer[]>(()=>m.mapLayers.map(layer=>{
    const bounds=key&&limits?.key===key?limits.boxes.get(layer.id):undefined;
    const frame=key&&scene?.key===key?scene.frames.get(layer.id):undefined;
    if(!bounds&&!frame)return layer;
    const ids=new Set(layer.features.map(f=>f.id));
    return {...layer,bounds,preview:frame?.features.filter(f=>!ids.has(f.id))};
  }),[m.mapLayers,key,limits,scene]);

  async function select(hits:GisSelection[],mode?:Change){
    details.current?.abort();
    inform('');
    if(m.busy)return;
    const pending=hits.filter(hit=>layers.some(l=>l.id===hit.layerId&&l.preview?.some(f=>f.id===hit.featureId)));
    const choose=(model:Model)=>mode?model.pick(hits,mode):model.choose(hits[0]??null);
    if(!pending.length)return choose(m);
    const controller=new AbortController();
    details.current=controller;
    const originals=new Map<string,GisFeature[]>();
    inform('Đang đọc đối tượng gốc…');
    // Bound network fan-out. Large selections load canonical pages, never one request per vertex.
    let id=pending[0].layerId;
    try{
      for(const layerId of new Set(pending.map(h=>h.layerId))){
        id=layerId;
        const row=m.layers.find(r=>r.meta.id===layerId);
        if(!row?.visible||!row.meta.readable)throw Error();
        const wanted=new Set(pending.filter(h=>h.layerId===layerId).map(h=>h.featureId));
        const rows:GisFeature[]=[];
        if(wanted.size<=6){
          for(const fid of wanted){
            rows.push(await m.gis.original(m.scope,row.meta,fid,controller.signal));
            if(controller.signal.aborted)return;
          }
        }else{
          const seen=new Set<string>();
          let after=row.next;
          while(after&&wanted.size&&!seen.has(after)){
            seen.add(after);
            const page=await m.gis.features(m.scope,row.meta,after,controller.signal);
            if(controller.signal.aborted)return;
            for(const f of page.features)if(wanted.delete(f.id))rows.push(f);
            after=page.next;
          }
          if(wanted.size)throw new GisError(409,'Thiếu đối tượng gốc. Hãy tải lại lớp.');
        }
        originals.set(id,rows);
      }
      if(controller.signal.aborted||current.current.busy)return;
      current.current.rememberOriginals(originals);
      choose(current.current);
      inform('');
    }catch(error){if(!controller.signal.aborted)inform(failed(m,id,error))}
    finally{if(details.current===controller)details.current=null}
  }
  const frame=scene?.key===key?scene:undefined;
  const incomplete=frame&&[...frame.frames.values()].some(f=>!f.complete);
  return {layers,viewport:key?viewport:undefined,select,
    status:loading?'Tải theo vùng':incomplete?'Phóng to để xem đủ':key?'Theo vùng':'',
    message:notice||frame?.message,retry:!notice&&!!frame?.message,cancel:()=>{details.current?.abort();details.current=null;inform('');if(!notice&&frame?.message)repeat(n=>n+1)}};
}
