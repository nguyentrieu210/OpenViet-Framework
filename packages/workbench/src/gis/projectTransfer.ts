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
type FilePin={size:number;sha:string;format:string};
export async function filePin(file:File){
  requireValue(file.size>0&&file.size<=8*1024*1024-8192,'Tệp trống hoặc vượt giới hạn 8 MiB gồm cả dữ liệu gửi kèm.');
  const ext=file.name.toLowerCase().split('.').pop();
  const format=ext==='gpkg'?'geopackage':ext==='zip'?'shapefile_zip':ext==='geojson'||ext==='json'?'geojson':'';
  requireValue(format,'Chọn GeoJSON, GeoPackage hoặc Shapefile ZIP.');
  const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return {size:file.size,sha:Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join(''),format};
}
export function report(scope:GisScope,data:Wire,file:FilePin,settings:Settings,previous?:string){
  const asset=obj(data.asset),r=obj(data.inspection);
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
  const fields=list(r.fields).map(f=>({name:str(f.name),type:str(f.type),source:String(f.source_name??f.name),nullable:bool(f.nullable)}));
  const source=code(r.resolved_source_crs),target=code(r.target_crs);
  const needSource=bool(r.requires_crs_resolution),needEncoding=bool(r.requires_encoding_resolution);
  const ready=bool(r.confirmable)&&!bool(r.requires_member_selection)&&!needSource&&!needEncoding&&!!source&&!!target&&
    members.some(m=>m.name===member&&m.enabled)&&!findings.some(f=>f.level==='error');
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
