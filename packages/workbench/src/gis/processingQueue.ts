import type {Algorithm,GisLayer,Job,ProcessPlan} from './api';
import {compatible,fields,title} from './processing';

const aliases:Record<string,string>={
  spatial_join:'SPATIALJOIN',symmetric_difference:'SYMDIFF',merge_layers:'MERGELAYERS',convex_hull:'CONVEXHULL',
  simplify:'SIMPLIFYLAYER',line_intersections:'LINEINTERSECT',count_points_in_polygon:'COUNTPOINTS',
  nearest_neighbour:'NEARESTJOIN',points_along_lines:'POINTSALONG',locate_points_on_lines:'LOCATEALONG',
  distance_matrix:'DISTMATRIX',kde_heatmap:'HEATMAP',split_by_attribute:'SPLITLAYER',topology_check:'TOPOCHECK'
};
export function alias(id:string){return Object.hasOwn(aliases,id)?aliases[id]:id.toUpperCase()}
export function available(a:Algorithm,layers:GisLayer[]){
  if(title(a.id,'')==='')return [];
  return layers.filter(l=>compatible(a.id,l)&&
    (!a.params.some(p=>p.key==='field'&&!p.nullable)||fields(l,a).length>0)&&
    (!a.pair||layers.some(other=>compatible(a.id,other,l))));
}
export function validate(plan:ProcessPlan){
  const {input,algorithm:a,overlay,parameters:p}=plan;
  if(!plan.name.trim()||plan.name.length>120)throw Error('Tên lớp phải có từ 1 đến 120 ký tự.');
  if(!compatible(a.id,input)||!!overlay!==a.pair||overlay&&!compatible(a.id,overlay,input))
    throw Error('Kiểm tra kiểu hình và hệ tọa độ của hai lớp.');
  for(const field of a.params){
    const v=p[field.key];
    if(v==null&&field.nullable)continue;
    const bad=()=>Error('Tham số không hợp lệ · '+field.key+' · '+input.name);
    if(field.type==='string'){
      if(typeof v!=='string'||!v.trim()||v.length<(field.min??0)||v.length>(field.max??Infinity))throw bad();
    }else if(typeof v!=='number'||!Number.isFinite(v)||field.type==='integer'&&!Number.isInteger(v)||
       v<(field.min??-Infinity)||v>(field.max??Infinity))throw bad();
    if(field.choices&&!field.choices.includes(v as string|number))throw bad();
    if(['field','group_by_field'].includes(field.key)&&!fields(input,a).some(f=>f.id===v))throw bad();
  }
}
export type Request=ProcessPlan&{digest:string};
export type Line={request:Request;state:'draft'|'unknown'|'received'|'rejected';job?:Job;error?:string};
const pin=(layer?:GisLayer)=>layer?[layer.organizationId,layer.projectId,layer.id,layer.sourceId,layer.contentRevision,layer.schemaRevision]:null;
export async function prepare(plan:ProcessPlan):Promise<Request>{
  validate(plan);
  const text=JSON.stringify([plan.algorithm.id,pin(plan.input),pin(plan.overlay),plan.name,
    Object.entries(plan.parameters).sort(([a],[b])=>a.localeCompare(b,'en'))]);
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return {...plan,digest:Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')};
}
export function append(rows:Line[],request:Request):Line[]{
  if(rows.length>=20)throw Error('Mỗi lô tối đa 20 tác vụ.');
  if(rows.some(r=>r.request.operation===request.operation||r.request.name.toLocaleLowerCase('vi')===request.name.toLocaleLowerCase('vi')))
    throw Error('Tên đầu ra hoặc mã thao tác bị trùng trong lô.');
  return [...rows,{state:'draft',request}];
}

export type Log=Record<string,string>;
const invalid=()=>Error('Không đọc được nhật ký. Kiểm tra lịch sử tác vụ trước khi tiếp tục.');
export function readLog(key:string,storage:Storage):Log{
  const raw=storage.getItem(key);
  if(raw===null)return {};
  let value:unknown;
  try{value=JSON.parse(raw)}catch{throw invalid()}
  if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
  const records=Object.entries(value);
  if(new Set(Object.values(value)).size!==records.length||records.some(([k,v])=>
    !/^[a-f0-9]{64}$/.test(k)||typeof v!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)))throw invalid();
  return value as Log;
}
// Persist only operation IDs and fingerprints. An interrupted dispatch must be
// reviewed before reuse, and may never be replaced by a second operation ID.
export function reserve(key:string,row:Request,storage:Storage){
  const log=readLog(key,storage);
  if(log[row.digest]&&log[row.digest]!==row.operation)throw Error('Hãy đối soát mã cũ trước khi gửi.');
  if(!log[row.digest]&&Object.keys(log).length>=100)throw Error('Có 100 tác vụ cần kiểm tra. Hãy mở lịch sử.');
  log[row.digest]=row.operation;
  storage.setItem(key,JSON.stringify(log));
}
export function resolveLog(key:string,operations:string[],storage:Storage){
  const log=readLog(key,storage);
  for(const [digest,id] of Object.entries(log))if(operations.includes(id))delete log[digest];
  storage.setItem(key,JSON.stringify(log));
}
export function savedIds(key:string){
  try{
    const data=JSON.parse(localStorage.getItem(key)??'[]');
    return Array.isArray(data)?[...new Set(data.filter((v):v is string=>typeof v==='string'&&/^[a-z][a-z_0-9]*$/.test(v)))].slice(0,64):[];
  }catch{return []}
}
export function remember(key:string,ids:string[]){
  try{localStorage.setItem(key,JSON.stringify(ids))}catch{/* In memory only. */}
}
