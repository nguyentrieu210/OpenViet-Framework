import type {GisClient,GisScope} from './api';

type Wire=Record<string,unknown>;
const fail='Kết quả kiểm tra không khớp với nguồn của dự án.';
function requireValue(v:unknown,reason=fail):asserts v{if(!v)throw Error(reason)}
function obj(v:unknown){requireValue(v&&typeof v==='object'&&!Array.isArray(v));return v as Wire}
function list(v:unknown){requireValue(Array.isArray(v));return v.map(obj)}
function str(v:unknown){requireValue(typeof v==='string'&&v.length>0);return v}
function bool(v:unknown){requireValue(typeof v==='boolean');return v}
function count(v:unknown){requireValue(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0);return v}
function code(v:unknown){return v==null?null:count(v)}
function epsg(v:string){
  if(!v.trim())return undefined;
  requireValue(/^[1-9]\d{0,5}$/.test(v.trim()),'Nhập mã EPSG bằng số.');
  return Number(v);
}
export type Settings={member:string;source:string;target:string;encoding:string};
export const initial:Settings={member:'',source:'',target:'',encoding:''};
export type Report=ReturnType<typeof report>;
type FilePin={size:number;sha:string;format:string;source?:string};
// The server converts these to GeoJSON on upload (OpenVietGis SPEC 091).
const converted=['kml','kmz','csv','fgb','parquet'];
export async function filePin(file:File){
  requireValue(file.size>0&&file.size<=8*1024*1024-8192,'Tệp trống hoặc vượt giới hạn 8 MiB gồm cả dữ liệu gửi kèm.');
  const ext=file.name.toLowerCase().split('.').pop()??'';
  const source=converted.includes(ext)?ext:undefined;
  const format=source?'geojson':ext==='gpkg'?'geopackage':ext==='zip'?'shapefile_zip':ext==='geojson'||ext==='json'?'geojson':'';
  requireValue(format,'Chọn GeoJSON, GeoPackage, Shapefile ZIP, KML, KMZ, CSV, FlatGeobuf hoặc GeoParquet.');
  const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return {size:file.size,sha:Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join(''),format,...(source?{source}:{})};
}
export function report(scope:GisScope,data:Wire,uploaded:FilePin,settings:Settings,previous?:string){
  const asset=obj(data.asset),r=obj(data.inspection);
  let file=uploaded;
  if(uploaded.source){
    // A converted upload stores GeoJSON: tie it to the bytes sent, then pin the stored asset from here on.
    const sent=obj(data.source_file);
    requireValue(sent.format===uploaded.source&&sent.sha256===uploaded.sha&&sent.byte_size===uploaded.size&&
      typeof asset.sha256==='string'&&hex.test(asset.sha256));
    file={size:count(asset.byte_size),sha:asset.sha256,format:'geojson'};
  }
  const id=str(asset.id),fingerprint=str(r.inspection_fingerprint);
  requireValue(asset.organization_id===scope.organizationId&&asset.project_id===scope.projectId&&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)&&(!previous||id===previous)&&
    asset.byte_size===file.size&&asset.sha256===file.sha&&asset.detected_format===file.format&&
    r.asset_sha256===file.sha&&r.detected_format===file.format&&/^[a-f0-9]{64}$/.test(fingerprint));
  const members=list(r.members).map(m=>({name:str(m.name),enabled:bool(m.eligible),
    reason:String(m.reason??''),type:String(m.geometry_family??''),dims:String(m.dimensions??''),
    count:count(m.feature_count),crs:code(m.detected_crs)}));
  const member=r.selected_member==null?'':str(r.selected_member);
  requireValue(new Set(members.map(m=>m.name)).size===members.length&&(!settings.member||settings.member===member));
  const findings=list(r.findings).map(f=>({level:str(f.severity),code:str(f.code),message:str(f.message)}));
  const conversions=list(r.conversions).map(c=>({code:str(c.code),message:str(c.message),required:bool(c.requires_approval),
    fields:Array.isArray(c.affected_fields)?c.affected_fields.map(str):[]}));
  const fields=list(r.fields).map(f=>({id:str(f.field_id),name:str(f.name),type:str(f.type),source:String(f.source_name??f.name),nullable:bool(f.nullable)}));
  requireValue(new Set(fields.map(f=>f.id)).size===fields.length);
  const selected=members.find(m=>m.name===member);
  const xy=r.dimensions==='XY'&&selected?.dims==='XY';
  if(selected?.enabled&&!xy) findings.push({level:'error',code:'UNSUPPORTED_DIMENSIONS',
    message:'Chỉ nhập được lớp XY. Hãy kiểm tra số chiều của dữ liệu gốc.'});
  const source=code(r.resolved_source_crs),target=code(r.target_crs);
  const needSource=bool(r.requires_crs_resolution),needEncoding=bool(r.requires_encoding_resolution);
  const ready=bool(r.confirmable)&&!bool(r.requires_member_selection)&&!needSource&&!needEncoding&&!!source&&!!target&&
    xy&&selected?.enabled===true&&!findings.some(f=>f.level==='error');
  if(ready)requireValue((!settings.source||source===epsg(settings.source))&&(!settings.target||target===epsg(settings.target)));
  return {id,file,scope,settings:{...settings,member},fingerprint,fields,members,member,source,target,needSource,needEncoding,
    encoding:String(r.resolved_encoding??''),ready,findings,conversions,count:count(r.feature_count),sample:bool(r.sample_only),
    type:String(r.geometry_family??''),dims:String(r.dimensions??'')};
}
function options(id:string,s:Settings){
  return {source_asset_id:id,selected_member:s.member||undefined,declared_source_crs:epsg(s.source),
    target_crs:epsg(s.target),declared_encoding:s.encoding.trim()||undefined};
}
export async function inspect(client:GisClient,scope:GisScope,input:File|Report,settings:Settings,signal:AbortSignal){
  requireValue((await client.rights(scope,signal)).edit,'Bạn không có quyền nhập lớp.');
  if('fingerprint' in input){
    requireValue(input.scope.organizationId===scope.organizationId&&input.scope.projectId===scope.projectId);
    const result=await client.inspectSource(scope,options(input.id,settings),signal);
    return report(scope,result,input.file,settings,input.id);
  }
  const file=await filePin(input);
  const result=await client.uploadSource(scope,input,signal);
  return report(scope,result,file,initial);
}
export function confirmation(r:Report,name:string,approved:string[],operation:string){
  const required=[...new Set(r.conversions.filter(c=>c.required).map(c=>c.code))];
  requireValue(r.ready&&name.trim()&&name.trim().length<=200,'Kiểm tra nguồn và tên lớp trước khi nhập.');
  requireValue(required.every(code=>approved.includes(code)),'Cần chấp thuận các chuyển đổi bắt buộc.');
  return {...options(r.id,r.settings),operation_id:operation,source_name:name.trim(),layer_name:name.trim(),
    approved_conversions:required,inspection_fingerprint:r.fingerprint};
}

type ImportIntent=ReturnType<typeof confirmation>;
export type PendingSource={id:string;file:FilePin;operation:string;digest:string};
const guid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hex=/^[a-f0-9]{64}$/;
const damaged='Chưa đọc được mã nhập. Hãy kiểm tra danh mục lớp trước khi tiếp tục.';
export function pendingSource(key:string,storage:Storage):PendingSource|undefined{
  requireValue(key,damaged);
  const raw=storage.getItem(key);
  if(raw===null)return;
  try{
    const r=obj(JSON.parse(raw)),f=obj(r.file);
    const id=str(r.id),operation=str(r.operation),digest=str(r.digest);
    const file={size:count(f.size),format:str(f.format),sha:str(f.sha)};
    requireValue(guid.test(id)&&guid.test(operation)&&hex.test(digest)&&hex.test(file.sha)&&
      file.size>0&&file.size<=25*1024*1024&&['geopackage','geojson','shapefile_zip'].includes(file.format));
    return {id,file,operation,digest};
  }catch{throw Error(damaged)}
}
export async function reopenSource(client:GisClient,scope:GisScope,pending:PendingSource,signal:AbortSignal){
  requireValue((await client.rights(scope,signal)).edit,'Quyền nhập đã thay đổi.');
  const data=await client.inspectSource(scope,{source_asset_id:pending.id},signal);
  return report(scope,data,pending.file,initial,pending.id);
}
export async function reserveSource(key:string,storage:Storage,r:Report,intent:ImportIntent,expected?:PendingSource){
  requireValue(key&&guid.test(intent.operation_id)&&intent.source_asset_id===r.id&&r.fingerprint===intent.inspection_fingerprint);
  // Keep a digest, never the name, conversion choices or field values.
  const {size,sha,format}=r.file;
  const body=new TextEncoder().encode(JSON.stringify([key,size,sha,format,intent]));
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',body)),v=>v.toString(16).padStart(2,'0')).join('');
  const previous=pendingSource(key,storage);
  if(expected||previous){
    requireValue(expected&&previous&&previous.operation===expected.operation&&previous.id===r.id&&
      previous.operation===intent.operation_id&&previous.digest===expected.digest&&previous.digest===digest&&
      previous.file.sha===sha&&previous.file.format===format&&previous.file.size===size,
      'Yêu cầu khác lần trước. Kiểm tra lại tên lớp, hệ tọa độ và chuyển đổi.');
    return previous;
  }
  const receipt={id:r.id,operation:intent.operation_id,file:{size,sha,format},digest};
  storage.setItem(key,JSON.stringify(receipt));
  requireValue(pendingSource(key,storage)?.digest===digest,damaged);
  return receipt;
}
export function clearSource(key:string,storage:Storage,previous:PendingSource){
  const now=pendingSource(key,storage);
  requireValue(now?.operation===previous.operation&&now?.digest===previous.digest,damaged);
  storage.removeItem(key);
}
// A raster report result enters the usual GeoJSON import (upload, inspect, confirm) with its attributes.
export function reportFile(collection:{type:'FeatureCollection';features:unknown[]},name:string){
  const base=name.trim().replace(/[^\p{L}\p{N} _-]+/gu,'').slice(0,120)||'ket-qua-raster';
  return new File([JSON.stringify(collection)],base+'.geojson',{type:'application/geo+json'});
}
