import type {LayerState} from './useProject';
type Values=Record<string,unknown>;
export type Relation={target:string;local:string;foreign:string;schema:string;source:string};
export type Profile={description:string;tip:string;chart:string;required:string[];action:''|'center'|'table';relation?:Relation};
export function profile(row:LayerState):Profile{
  const raw=row.meta.readable?row.ref?.display?.profile as Partial<Profile>|undefined:undefined;
  const ids=new Set(row.meta.fields.map(f=>f.id));
  const field=(s:unknown)=>typeof s==='string'&&ids.has(s)?s:'';
  const rel=raw?.relation;
  return {
    description:typeof raw?.description==='string'?raw.description.slice(0,420):'',
    tip:field(raw?.tip),chart:field(raw?.chart),
    action:raw?.action==='center'||raw?.action==='table'?raw.action:'',
    required:Array.isArray(raw?.required)?[...new Set(raw.required.filter(v=>field(v)))]:[],
    relation:rel&&field(rel.local)&&[rel.target,rel.schema,rel.foreign,rel.source].every(s=>typeof s==='string'&&s.length&&s.length<=256)?
      {local:rel.local,target:rel.target,foreign:rel.foreign,schema:rel.schema,source:rel.source}:undefined
  };
}
export function related(row:LayerState,layers:LayerState[]){
  const rel=profile(row).relation;
  if(!rel)return;
  const local=row.meta.fields.find(f=>f.id===rel.local);
  const target=layers.find(({meta:m})=>m.id===rel.target&&m.id!==row.meta.id&&m.readable&&m.organizationId===row.meta.organizationId&&
    m.projectId===row.meta.projectId&&m.sourceId===rel.source&&m.schemaRevision===rel.schema);
  if(!target||!local)return;
  const field=target.meta.fields.find(f=>f.id===rel.foreign&&f.type===local.type);
  return field?{target,field,local}:undefined;
}
export function cell(values:Values,key:string){
  const v=Object.hasOwn(values,key)?values[key]:null;
  return typeof v==='string'&&v.trim()||typeof v==='number'&&Number.isFinite(v)||typeof v==='boolean'?v:null;
}
export function checkForm(row:LayerState,values:Values,changed?:Set<string>){
  const p=profile(row);
  for(const f of row.meta.fields){
    if(changed&&!changed.has(f.id)&&!p.required.includes(f.id))continue;
    if((!f.nullable||p.required.includes(f.id))&&cell(values,f.id)===null)
      throw Error('Cần nhập '+f.name+' trước khi lưu.');
  }
}
export function histogram(row:LayerState,field:string){
  const counts=new Map<string,number>();
  if(!row.meta.readable||!row.meta.fields.some(f=>f.id===field))return [];
  for(const item of row.features){
    const value=cell(item.properties,field);
    const label=value===null?'(Trống)':String(value).slice(0,120);
    counts.set(label,(counts.get(label)??0)+1);
  }
  return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'vi')).slice(0,10);
}
