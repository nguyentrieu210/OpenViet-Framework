import {mergeFeatures} from './mapWindow';
import {enforceGroups,exclusivePaths,remapGroups,restoreTheme,type Theme} from './mapThemes';
import {patchStyle,type StylePatch} from './mapLabels';
import {moveLayers} from './layerTree';
import { useEffect, useMemo, useRef, useState } from 'react';
import {applyReferences,useMapDocument} from './useMapDocument';
import { type ProjectReference, GisClient, GisError, type GisFeaturePage, type GisFeature, type GisLayer, type GisScope } from './api';

const defaultClient = new GisClient();
export { defaultClient as gis };
export const describe = (e: unknown) => e instanceof GisError ? e.message : 'Không tải được dữ liệu GIS.';
export const colors = ['#096ec8','#009579','#c06a14','#9059bd','#be4668','#3485a1'];

export type LayerState = {
  meta: GisLayer; features: GisFeature[]; next?: string | null;
  outside?: boolean; visible: boolean; pending: boolean; error?: string; color: string; ref?: ProjectReference;
};

export function useProject(scope: GisScope, expired: () => void, gis = defaultClient) {
  const [catalogLayers, setLayers] = useState<LayerState[]>([]);
  const layers=useMemo(()=>catalogLayers.filter(row=>!row.outside),[catalogLayers]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [activeId, setActive] = useState('');
  const task = useRef<AbortController | null>(null);
  const last = useRef(new Map<string, Pick<LayerState, 'visible' | 'color' | 'ref' | 'outside'>>());
  const layer = layers.find(l => l.meta.id === activeId);
  function patch(id: string, update: Partial<LayerState>) {
    setLayers(rows => rows.map(row => row.meta.id === id ? { ...row, ...update } : row));
  }
  async function load(row: LayerState, controller: AbortController) {
    const {meta} = row;
    patch(meta.id, {pending:true, error:undefined});
    try {
      const page = await gis.features(scope, meta, row.next ?? undefined, controller.signal);
      if (!controller.signal.aborted) {
        setLayers(all=>all.map(item=>item.meta.id===meta.id&&item.meta.readable&&item.meta.contentRevision===meta.contentRevision
          ?{...item,pending:false,features:mergeFeatures(item.features,page.features),next:page.next}:item));
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof GisError && error.status === 401) return expired();
      if(error instanceof GisError&&error.status===403){
        patch(meta.id,{pending:false,visible:false,features:[],next:null,error:describe(error),
          meta:{...meta,readable:false,editable:false,processable:false,canCreate:false,canGeometry:false,canAttributes:false,canDelete:false}});
        return;
      }
      patch(meta.id, {pending:false, error:describe(error)});
    }
  }
  function apply(input:LayerState[],preferred?:string){
    const rows=enforceGroups(input,preferred);
    // Map saves may complete after a feature page arrived. Only update presentation.
    setLayers(current=>{
      const byId=new Map(current.map(r=>[r.meta.id,r]));
      const ordered=rows.flatMap(({meta,ref,visible,color,outside})=>{
        const fresh=byId.get(meta.id);
        byId.delete(meta.id);
        return fresh?[{...fresh,ref,visible:visible&&fresh.meta.readable,color,outside}]:[];
      });
      return [...ordered,...byId.values()];
    });
    setActive(id=>rows.find(row=>row.visible&&row.meta.id===id)?.meta.id ??
      rows.find(row=>row.visible)?.meta.id ?? rows.find(r=>!r.outside)?.meta.id ?? '');
    const controller=task.current;
    if(!controller||controller.signal.aborted)return;
    const queue=rows.filter(row=>row.visible&&!row.pending&&row.next===undefined);
    for(const row of queue)patch(row.meta.id,{pending:true});
    void Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{
      while(queue.length&&!controller.signal.aborted)await load(queue.shift()!,controller);
    }));
  }
  const catalogDefaults=useRef<LayerState[]>([]);
  const doc=useMapDocument(gis,scope,catalogLayers,expired,apply,()=>apply(catalogDefaults.current));
  useEffect(() => {
    if (!scope.projectId) { setLoading(false); return; }
    const controller = new AbortController();
    task.current = controller;
    setFailure('');
    setLoading(true);
    setLayers([]);
    void (async () => {
      try {
        const {layers:catalog,edit}=await gis.catalog(scope,controller.signal);
        if(controller.signal.aborted)return;
        doc.allow(edit);
        let map;
        if(revision===0){
          try{
            map=await gis.readMap(scope,controller.signal);
            if(controller.signal.aborted)return;
            doc.initialize(map);
          }catch(error){
            if(controller.signal.aborted)return;
            if(error instanceof GisError && error.status===401)throw error;
            if(error instanceof GisError && error.status===403)throw error;
            doc.note(error);
          }
        }
        if (controller.signal.aborted) return;
        let initial=0;
        catalogDefaults.current=catalog.map((meta,index)=>({
          meta,visible:meta.readable && ++initial<=4,pending:false,features:[],color:colors[index % colors.length]
        }));
        let count = 0;
        let rows: LayerState[] = catalog.map((meta, index) => {
          const previous = last.current.get(meta.id);
          const visible = meta.readable && (previous?.visible ?? ++count <= 4);
          return {meta, visible, pending:visible, outside:previous?.outside, ref:previous?.ref, features:[], color:previous?.color ?? colors[index % colors.length]};
        });
        if(map?.revision){
          rows=applyReferences(rows,map.config).map(row=>({...row,pending:row.visible}));
        }else if(revision){
          const order=new Map([...last.current.keys()].map((key,i)=>[key,i]));
          rows.sort((a,b)=>(order.get(a.meta.id)??Infinity)-(order.get(b.meta.id)??Infinity));
        }
        rows=enforceGroups(rows).map(r=>({...r,pending:r.visible}));
        setLayers(rows);
        setActive(id => rows.find(r => r.meta.id === id && r.visible)?.meta.id
          ?? rows.find(r => r.visible)?.meta.id ?? rows.find(r=>!r.outside)?.meta.id ?? '');
        // Limit in-flight page requests even when reopening many visible layers.
        const queue = rows.filter(row => row.visible);
        await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
          while (queue.length && !controller.signal.aborted) await load(queue.shift()!, controller);
        }));
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof GisError && error.status === 401) return expired();
        setFailure(describe(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [scope.organizationId, scope.projectId, revision]);

  function include(row:LayerState):ProjectReference{
    return row.ref??{layer_id:row.meta.id,visible:row.visible,style:{color:row.color,opacity:1,width:2,radius:5}};
  }
  function show(row: LayerState, visible: boolean) {
    if (!row.meta.readable) return;
    if(doc.pending||doc.working)return;
    doc.changed();
    setLayers(current=>enforceGroups(current.map(r=>r.meta.id===row.meta.id?{...r,visible,ref:include(r)}:r),row.meta.id));
    if (visible && row.next === undefined && !row.pending && task.current) void load(row, task.current);
  }
  function refresh() {
    last.current = new Map(catalogLayers.map(l => [l.meta.id,{outside:l.outside,visible:l.visible,color:l.color,ref:l.ref}]));
    task.current?.abort();
    // A saved ID may precede its row by one render. Mark that gap as loading too.
    if(scope.projectId)setLoading(true);
    setRevision(n => n+1);
  }
  return {
    layer, layers, catalogLayers, setActive, show, loading, failure, refresh, revision, doc,
    // Apply against the latest rows, including pages that arrived during the write.
    reconcile:(applyBatch:(rows:LayerState[])=>LayerState[])=>setLayers(applyBatch),
    rememberOriginals:(features:Map<string,GisFeature[]>)=>{
      setLayers(all=>all.map(item=>{
        const exact=features.get(item.meta.id),original=layers.find(row=>row.meta.id===item.meta.id);
        if(!exact||!original||item.outside||!item.visible||!item.meta.readable||
           item.meta.sourceId!==original.meta.sourceId||item.meta.contentRevision!==original.meta.contentRevision||
           item.meta.schemaRevision!==original.meta.schemaRevision)return item;
        return {...item,features:mergeFeatures(item.features,exact)};
      }));
    },
    revokeWindow:(id:string)=>{
      setLayers(all=>all.map(item=>item.meta.id===id?{...item,pending:false,visible:false,features:[],next:null,
        error:'Quyền đọc lớp đã thay đổi. Làm mới để kiểm tra lại.',
        meta:{...item.meta,readable:false,editable:false,processable:false,canExport:false,canCreate:false,
          canGeometry:false,canAttributes:false,canDelete:false}}:item));
    },
    exclusive:exclusivePaths(layers),
    toggleExclusive:(path:string)=>{
      if(!doc.allowed||doc.pending||doc.working||!path)return;
      const paths=exclusivePaths(layers);
      if(!paths.delete(path))paths.add(path);
      const next=enforceGroups(layers,activeId,paths);
      if(next.some((r,i)=>r!==layers[i])){doc.changed();apply(next)}
    },
    importPresentation:(next:LayerState[])=>{
      if(!doc.allowed||doc.dirty||!doc.base||doc.conflict||doc.working||loading||next.length!==layers.length)return false;
      if(next.some(r=>!layers.some(l=>l.meta.id===r.meta.id&&l.meta.readable&&l.meta.canExport&&l.meta.sourceId===r.meta.sourceId
        &&l.meta.schemaRevision===r.meta.schemaRevision&&l.meta.contentRevision===r.meta.contentRevision)))return false;
      apply(next);doc.changed();return true;
    },
    applyTheme:(theme:Theme)=>{
      if(doc.pending||doc.working||loading)return false;
      const next=restoreTheme(layers,theme);
      if(next.skipped)return false;
      const rows=enforceGroups(next.rows);
      if(rows.some((r,i)=>r!==layers[i])){doc.changed();apply(rows)}
      return true;
    },
    detach:(ids:Set<string>)=>{
      if(!doc.allowed||!doc.base||doc.pending||doc.working||doc.conflict||loading||!ids.size)return false;
      const selected=layers.filter(r=>ids.has(r.meta.id)&&r.meta.processable);
      if(selected.length!==ids.size)return false;
      doc.changed();
      apply(layers.map(r=>ids.has(r.meta.id)?{...r,outside:true,visible:false,ref:undefined}:r));
      return true;
    },
    attachSource:(meta:GisLayer,page:GisFeaturePage)=>{
      const row=catalogLayers.find(r=>r.meta.id===meta.id);
      if(!row||row.pending||doc.pending||doc.working)return false;
      if(!row.visible)doc.changed();
      const keep=!row.outside&&!row.error&&row.features.length>page.features.length;
      setLayers(current=>enforceGroups(current.map(r=>r.meta.id===meta.id?{...r,meta,outside:false,visible:true,ref:include(r),pending:false,error:undefined,
        features:keep?row.features:page.features,next:keep?row.next:page.next}:r),meta.id));
      setActive(meta.id);
      return true;
    },
    applyLayer:(next:LayerState)=>{
      if(doc.pending||doc.working)return;
      const row=layers.find(r=>r.meta.id===next.meta.id);
      if(!row?.meta.readable||row===next)return;
      if(!doc.allowed&&(row.ref?.group??'')!==(next.ref?.group??''))return;
      doc.changed();setLayers(current=>enforceGroups(current.map(r=>r.meta.id===row.meta.id?{...r,ref:next.ref,color:next.color}:r),row.meta.id,exclusivePaths(current)));
    },
    restyle:(ids:string[],change:StylePatch)=>{
      if(doc.pending||doc.working||!ids.length)return;
      const selected=new Set(ids);
      const update=(r:LayerState)=>selected.has(r.meta.id)?patchStyle(r,change):r;
      if(!layers.some(r=>update(r)!==r))return;
      doc.changed();
      setLayers(current=>change.group===undefined?current.map(update):enforceGroups(current.map(update),activeId,exclusivePaths(current)));
    },
    regroup:(paths:Map<string,string>,from?:string,to?:string)=>{
      if(!doc.allowed||doc.pending||doc.working||!paths.size)return;
      const changed=layers.filter(r=>r.meta.readable&&paths.has(r.meta.id)&&(r.ref?.group??'')!==paths.get(r.meta.id));
      if(!changed.length)return;
      const ids=new Set(changed.map(r=>r.meta.id));
      doc.changed();
      setLayers(current=>enforceGroups(current.map(row=>{
        if(!ids.has(row.meta.id)||!row.meta.readable)return row;
        const group=paths.get(row.meta.id),ref={...include(row)};
        if(group)ref.group=group;else delete ref.group;
        return {...row,ref};
      }),activeId,remapGroups(exclusivePaths(current),from,to)));
    },
    orderLayers:(ids:Set<string>,target:string,after:boolean)=>{
      if(doc.pending||doc.working||moveLayers(layers,ids,target,after)===layers)return;
      doc.changed();
      setLayers(current=>moveLayers(current,ids,target,after));
    },
    visibility:(visible:Set<string>)=>{
      if(doc.pending||doc.working)return;
      const next=layers.map(r=>!r.meta.readable||r.visible===visible.has(r.meta.id)?r:
        {...r,visible:visible.has(r.meta.id),ref:include(r)});
      if(next.some((r,i)=>r!==layers[i])){doc.changed();apply(next)}
    },
    showGroup:(members:LayerState[],visible:boolean)=>{
      if(doc.pending||doc.working||!members.length)return;
      const ids=new Set(members.map(row=>row.meta.id));
      doc.changed();
      const preferred=members.find(r=>r.meta.id===activeId)?.meta.id??members[0].meta.id;
      apply(layers.map(r=>ids.has(r.meta.id)&&r.meta.readable?{...r,visible,ref:include(r)}:r),preferred);
      if(visible)setActive(preferred);
    },
    paint: (id:string, color:string) => {
      const row=layers.find(l=>l.meta.id===id);
      if(row?.meta.readable&&!doc.pending&&!doc.working){doc.changed();patch(id,{color,ref:include(row)})}
    },
    reorder: (id:string,offset:number) => {
      if(doc.pending||doc.working)return;
      const index=layers.findIndex(r=>r.meta.id===id),target=index+offset;
      if(index<0||target<0||target>=layers.length)return;
      const next=layers.slice();
      next.splice(target,0,...next.splice(index,1));
      doc.changed();apply(next);
    },
    more: (row:LayerState) => { if (task.current && !row.pending) void load(row, task.current); },
  };
}
