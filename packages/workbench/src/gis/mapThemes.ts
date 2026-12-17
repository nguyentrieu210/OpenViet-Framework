import type {LayerState} from './useProject';
import type {Camera} from './useMapDocument';
import type {ProjectReference} from './api';

export const axes=['center','resolution','bearing','pitch'] as const;
export type Axis=typeof axes[number];
export function followCamera(previous:Camera|undefined,main:Camera,parts:readonly Axis[]):Camera{
  if(!previous)return main;
  return {center:parts.includes('center')?main.center:previous.center,
    resolution:parts.includes('resolution')?main.resolution:previous.resolution,
    bearing:parts.includes('bearing')?main.bearing:previous.bearing,
    pitch:parts.includes('pitch')?main.pitch:previous.pitch};
}
export function inOrder<T>(rows:T[],ids:string[],id:(row:T)=>string){
  if(!ids.length)return rows;
  const byId=new Map(rows.map(r=>[id(r),r]));
  const ordered:T[]=[];
  for(const key of ids){
    const row=byId.get(key);
    if(row){ordered.push(row);byId.delete(key)}
  }
  return ordered.concat([...byId.values()]);
}
export function shift(ids:string[],i:number,d:number){
  const next=ids.slice();
  if(i>=0&&i<ids.length&&i+d>=0&&i+d<ids.length)[next[i+d],next[i]]=[ids[i],ids[i+d]];
  return next;
}

type Pin={id:string;source:string;schema:string;visible:boolean;style:ProjectReference['style'];display:Record<string,unknown>};
export type Theme={name:string;pins:Pin[]};
export const nameKey=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase('vi');
export const legalName=(name:string)=>!!name.trim()&&name.length<=60&&!/[\u0000-\u001f\u007f]/.test(name)&&
  !['__proto__','constructor','prototype'].includes(nameKey(name));
const keys=['labelSize','labelColor','labelPriority','labelBackground','labelSelectedOnly','labelPartial','labelField',
  'labelHidden','labelExpression','labelRules','filterField','filterOp','filterValue','minZoom','maxZoom','classes'];
function presentation(display:Record<string,unknown>={}){
  const out:Record<string,unknown>={};
  for(const k of keys)if(Object.hasOwn(display,k))out[k]=display[k];
  return out;
}
function styleOf(row:LayerState){
  const {opacity=1,width=2,radius=5}=row.ref?.style??{};
  return {color:row.color,opacity,width,radius};
}
export function snapshot(name:string,rows:LayerState[]):Theme{
  const pins=rows.filter(row=>row.meta.readable).map(row=>({
    id:row.meta.id,source:row.meta.sourceId,schema:row.meta.schemaRevision,
    visible:row.visible,style:styleOf(row),display:presentation(row.ref?.display)
  }));
  if(!pins.length||pins.length>100||new Set(pins.map(p=>p.id)).size!==pins.length)
    throw Error('Cần từ 1 đến 100 lớp có quyền đọc.');
  return {name,pins};
}
function validDisplay(value:Record<string,unknown>){
  for(const [key,v] of Object.entries(value)){
    if(!keys.includes(key))return false;
    if(key==='labelRules'){
      if(!Array.isArray(v)||v.length>8||!v.every(b=>b&&typeof b==='object'&&
        Object.keys(b).every(k=>['min','max','field','expression','size','color'].includes(k))&&
        typeof b.field==='string'&&typeof b.expression==='string'&&typeof b.color==='string'&&
        [b.min,b.max,b.size].every(Number.isFinite)))return false;
      continue;
    }
    if(key!=='classes'){
      if(typeof v!=='string'&&typeof v!=='boolean'&&!Number.isFinite(v))return false;
      continue;
    }
    if(!v||typeof v!=='object')return false;
    const c=v as Record<string,unknown>;
    if(!Object.keys(c).every(k=>['field','mode','keys','edges','colors'].includes(k))||
       typeof c.field!=='string'||!['category','equal','quantile','jenks','stddev','pretty'].includes(String(c.mode))||
       !Array.isArray(c.keys)||c.keys.length>32||!c.keys.every(k=>typeof k==='string'&&/^(null|[0-9a-f]{16})$/.test(k))||
       !Array.isArray(c.edges)||c.edges.length>10||!c.edges.every(Number.isFinite)||
       !Array.isArray(c.colors)||c.colors.length>33||!c.colors.every(color=>typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color)))return false;
  }
  return true;
}
function validPin(pin:Pin){
  const s=pin?.style;
  const range=(n:number,a:number,b:number)=>Number.isFinite(n)&&n>=a&&n<=b;
  return !!s&&typeof pin.id==='string'&&typeof pin.schema==='string'&&typeof pin.source==='string'&&
    typeof pin.visible==='boolean'&&typeof s.color==='string'&&/^#[\da-f]{6}$/i.test(s.color)&&
    range(s.opacity,0,1)&&range(s.width,1,12)&&range(s.radius,2,20)&&
    !!pin.display&&typeof pin.display==='object'&&!Array.isArray(pin.display)&&validDisplay(pin.display)&&JSON.stringify(pin.display).length<=16000;
}
export function readThemes(input:unknown):Theme[]{
  if(!Array.isArray(input)||input.length>20)return [];
  const seen=new Set<string>();
  return input.filter(t=>{
    if(!t||typeof t.name!=='string'||!legalName(t.name)||seen.has(nameKey(t.name))||
      !Array.isArray(t.pins)||!t.pins.length||t.pins.length>100||!t.pins.every(validPin)||
      new Set(t.pins.map((pin:Pin)=>pin.id)).size!==t.pins.length)return false;
    seen.add(nameKey(t.name));return true;
  });
}
// A theme never conveys access, feature data, grouping, locks or selection rights.
export function restoreTheme(rows:LayerState[],theme:Theme){
  const pins=new Map(theme.pins.map(p=>[p.id,p]));
  const matched:string[]=[];
  const next=rows.map(row=>{
    const p=pins.get(row.meta.id);
    if(!p||!row.meta.readable||row.meta.sourceId!==p.source||row.meta.schemaRevision!==p.schema)return row;
    matched.push(p.id);
    const {color,width,radius,opacity}=p.style;
    const display={...row.ref?.display};
    for(const key of keys)delete display[key];
    Object.assign(display,presentation(p.display));
    const ref={...row.ref,layer_id:p.id,visible:p.visible,style:{color,width,radius,opacity}};
    if(Object.keys(display).length)ref.display=display;else delete ref.display;
    if(p.visible===row.visible&&JSON.stringify(p.style)===JSON.stringify(styleOf(row))&&
       JSON.stringify(p.display)===JSON.stringify(presentation(row.ref?.display)))return row;
    return {...row,color,visible:p.visible,ref};
  });
  const skipped=pins.size-matched.length;
  return {rows:next,matched,skipped};
}

function ancestors(row:LayerState){
  const parts=row.ref?.group?.split('/')??[];
  return parts.map((_,i)=>parts.slice(0,i+1).join('/'));
}
export function exclusivePaths(rows:LayerState[]){
  const paths=new Set<string>();
  for(const r of rows){
    const levels=r.ref?.display?.exclusiveLevels;
    if(!r.meta.readable||!Array.isArray(levels))continue;
    ancestors(r).forEach((path,i)=>{if(levels.includes(i+1))paths.add(path)});
  }
  return paths;
}
export function groupVisibility(rows:LayerState[],visible:Set<string>,preferred?:string,paths=exclusivePaths(rows)){
  const result=new Set<string>(),taken=new Set<string>();
  for(const r of preferred?[...rows.filter(r=>r.meta.id===preferred),...rows.filter(r=>r.meta.id!==preferred)]:rows){
    if(!r.meta.readable||!visible.has(r.meta.id))continue;
    const groups=ancestors(r).filter(path=>paths.has(path));
    if(groups.some(g=>taken.has(g)))continue;
    groups.forEach(g=>taken.add(g));
    result.add(r.meta.id);
  }
  return result;
}
export function enforceGroups(rows:LayerState[],preferred?:string,paths=exclusivePaths(rows)){
  const visible=groupVisibility(rows,new Set(rows.filter(r=>r.visible).map(r=>r.meta.id)),preferred,paths);
  return rows.map(row=>{
    if(!row.meta.readable)return row;
    const show=visible.has(row.meta.id);
    if(!row.ref)return row;
    const levels=ancestors(row).flatMap((g,i)=>paths.has(g)?[i+1]:[]);
    const before=row.ref.display?.exclusiveLevels;
    if(show===row.visible&&JSON.stringify(levels)===JSON.stringify(before??[]))return row;
    const display={...row.ref.display};
    if(levels.length)display.exclusiveLevels=levels;else delete display.exclusiveLevels;
    const ref={...row.ref,visible:show};
    if(Object.keys(display).length)ref.display=display;else delete ref.display;
    return {...row,visible:show,ref};
  });
}
// Move policies with a renamed branch. Dissolving a parent drops its own
// policy but keeps those of the remaining nested groups.
export function remapGroups(paths:Set<string>,from?:string,to?:string){
  if(!from)return paths;
  const next=new Set<string>();
  for(const path of paths){
    if(path===from||path.startsWith(from+'/')){
      if(path===from&&to===undefined)continue;
      const root=to??from.split('/').slice(0,-1).join('/');
      const name=[root,path.slice(from.length+1)].filter(Boolean).join('/');
      if(name)next.add(name);
    }else next.add(path);
  }
  return next;
}
