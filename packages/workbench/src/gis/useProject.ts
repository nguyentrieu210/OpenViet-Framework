import {patchStyle,type StylePatch} from './mapLabels';
import {moveLayers} from './layerTree';
import { useEffect, useRef, useState } from 'react';
import {applyReferences,useMapDocument} from './useMapDocument';
import { type ProjectReference, GisClient, GisError, type GisFeaturePage, type GisFeature, type GisLayer, type GisScope } from './api';

const defaultClient = new GisClient();
export { defaultClient as gis };
export const describe = (e: unknown) => e instanceof GisError ? e.message : 'Không tải được dữ liệu GIS.';
export const colors = ['#096ec8','#009579','#c06a14','#9059bd','#be4668','#3485a1'];

export type LayerState = {
  meta: GisLayer; features: GisFeature[]; next?: string | null;
  visible: boolean; pending: boolean; error?: string; color: string; ref?: ProjectReference;
};

export function useProject(scope: GisScope, expired: () => void, gis = defaultClient) {
  const [layers, setLayers] = useState<LayerState[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [activeId, setActive] = useState('');
  const task = useRef<AbortController | null>(null);
  const last = useRef(new Map<string, Pick<LayerState, 'visible' | 'color' | 'ref'>>());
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
        patch(meta.id, {pending:false, features:row.features.concat(page.features), next:page.next});
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof GisError && error.status === 401) return expired();
      patch(meta.id, {pending:false, error:describe(error)});
    }
  }
  function apply(rows:LayerState[]){
    // Map saves may complete after a feature page arrived. Only update presentation.
    setLayers(current=>{
      const byId=new Map(current.map(r=>[r.meta.id,r]));
      return rows.flatMap(({meta,ref,visible,color})=>{
        const fresh=byId.get(meta.id);
        return fresh?[{...fresh,ref,visible,color}]:[];
      });
    });
    setActive(id=>rows.find(row=>row.visible&&row.meta.id===id)?.meta.id ??
      rows.find(row=>row.visible)?.meta.id ?? rows[0]?.meta.id ?? '');
    const controller=task.current;
    if(!controller||controller.signal.aborted)return;
    const queue=rows.filter(row=>row.visible&&!row.pending&&row.next===undefined);
    for(const row of queue)patch(row.meta.id,{pending:true});
    void Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{
      while(queue.length&&!controller.signal.aborted)await load(queue.shift()!,controller);
    }));
  }
  const catalogDefaults=useRef<LayerState[]>([]);
  const doc=useMapDocument(gis,scope,layers,expired,apply,()=>apply(catalogDefaults.current));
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
          return {meta, visible, pending:visible, ref:previous?.ref, features:[], color:previous?.color ?? colors[index % colors.length]};
        });
        if(map?.revision){
          rows=applyReferences(rows,map.config).map(row=>({...row,pending:row.visible}));
        }else if(revision){
          const order=new Map([...last.current.keys()].map((key,i)=>[key,i]));
          rows.sort((a,b)=>(order.get(a.meta.id)??Infinity)-(order.get(b.meta.id)??Infinity));
        }
        setLayers(rows);
        setActive(id => rows.find(r => r.meta.id === id && r.visible)?.meta.id
          ?? rows.find(r => r.visible)?.meta.id ?? rows[0]?.meta.id ?? '');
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
    patch(row.meta.id, {visible,ref:include(row)});
    if (visible && row.next === undefined && !row.pending && task.current) void load(row, task.current);
  }
  function refresh() {
    last.current = new Map(layers.map(l => [l.meta.id,{visible:l.visible,color:l.color,ref:l.ref}]));
    task.current?.abort();
    setRevision(n => n+1);
  }
  return {
    layer, layers, setActive, show, loading, failure, refresh, revision, doc,
    attachSource:(meta:GisLayer,page:GisFeaturePage)=>{
      const row=layers.find(r=>r.meta.id===meta.id);
      if(!row||row.pending||doc.pending||doc.working)return false;
      if(!row.visible)doc.changed();
      const keep=!row.error&&row.features.length>page.features.length;
      patch(meta.id,{meta,visible:true,ref:include(row),pending:false,error:undefined,
        features:keep?row.features:page.features,next:keep?row.next:page.next});
      setActive(meta.id);
      return true;
    },
    applyLayer:(next:LayerState)=>{
      if(doc.pending||doc.working)return;
      const row=layers.find(r=>r.meta.id===next.meta.id);
      if(!row?.meta.readable||row===next)return;
      doc.changed();patch(row.meta.id,{ref:next.ref,color:next.color});
    },
    restyle:(ids:string[],change:StylePatch)=>{
      if(doc.pending||doc.working||!ids.length)return;
      const selected=new Set(ids);
      const update=(r:LayerState)=>selected.has(r.meta.id)?patchStyle(r,change):r;
      if(!layers.some(r=>update(r)!==r))return;
      doc.changed();
      setLayers(current=>current.map(update));
    },
    regroup:(paths:Map<string,string>)=>{
      if(!doc.allowed||doc.pending||doc.working||!paths.size)return;
      const changed=layers.filter(r=>r.meta.readable&&paths.has(r.meta.id)&&(r.ref?.group??'')!==paths.get(r.meta.id));
      if(!changed.length)return;
      const ids=new Set(changed.map(r=>r.meta.id));
      doc.changed();
      setLayers(current=>current.map(row=>{
        if(!ids.has(row.meta.id)||!row.meta.readable)return row;
        const group=paths.get(row.meta.id),ref={...include(row)};
        if(group)ref.group=group;else delete ref.group;
        return {...row,ref};
      }));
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
      apply(layers.map(r=>ids.has(r.meta.id)&&r.meta.readable?{...r,visible,ref:include(r)}:r));
      if(visible)setActive(members.find(r=>r.meta.id===activeId)?.meta.id??members[0].meta.id);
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
      doc.changed();setLayers(next);
    },
    more: (row:LayerState) => { if (task.current && !row.pending) void load(row, task.current); },
  };
}
