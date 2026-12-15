import {configuration,type GisClient,type GisFeature,type GisLayer,type GisManualLayer,type GisScope,type ProjectConfig,type ProjectMap} from './api';
import {readShape} from './mapGeometry';

export const maxArchive=16*1024*1024;
type Entry=GisManualLayer&{id:string;source:string;schema:string;content:string;rows:GisFeature[]};
type Archive={format:'ov-postgis/1';origin:GisScope;map:string;revision:number;config:ProjectConfig;layers:Entry[]};
const bytes=(v:unknown)=>new TextEncoder().encode(JSON.stringify(v));
async function digest(payload:Archive){
  const sha=await crypto.subtle.digest('SHA-256',bytes(payload));
  return Array.from(new Uint8Array(sha),b=>b.toString(16).padStart(2,'0')).join('');
}
function check(v:unknown,detail='Bản sao không hợp lệ hoặc chưa được hỗ trợ.'):asserts v{
  if(!v)throw Error(detail);
}
const safe=(s:string)=>typeof s==='string'&&s.trim()===s&&s.length>0&&Array.from(s).length<=200&&!s.includes('\0');
const uuid=(s:string)=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
const pin=(s:string)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const types=['text','decimal','integer','boolean','timestamp'];
function validate(entry:Entry){
  const {rows,fields,name,geometryType}=entry;
  check(uuid(entry.id)&&uuid(entry.source)&&pin(entry.schema)&&pin(entry.content)&&safe(name));
  check(['Point','LineString','Polygon'].includes(geometryType)&&Array.isArray(fields)&&fields.length<=100);
  check(new Set(fields.map(f=>f.id)).size===fields.length&&new Set(fields.map(f=>f.name.toLowerCase())).size===fields.length);
  for(const f of fields)check(typeof f.id==='string'&&/^[a-z][a-z0-9_]{0,63}$/i.test(f.id)&&!Object.hasOwn(Object.prototype,f.id)
    &&types.includes(f.type)&&safe(f.name)&&typeof f.nullable==='boolean','Trường chưa hỗ trợ trong lớp '+name);
  check(Array.isArray(rows)&&rows.length<=2000&&new Set(rows.map(r=>r.id)).size===rows.length);
  check(bytes(rows).length<7*1024*1024,'Lớp vượt 7 MiB.');
  for(const r of rows){
    const props=r.properties;
    const shape=readShape(r.geometry);
    check(typeof r.id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(r.id)&&r.geometry?.type===geometryType&&shape&&
      [...shape.points,...shape.lines.flat(),...shape.polygons.flat(2)].every(p=>p.length===2),'Hình học không phù hợp · '+name);
    check(props&&typeof props==='object'&&!Array.isArray(props)&&Object.keys(props).length===fields.length);
    for(const f of fields){
      const v=props[f.id];
      check(Object.hasOwn(props,f.id)&&(v===null?f.nullable:
        f.type==='integer'?Number.isSafeInteger(v):f.type==='decimal'?Number.isFinite(v)||typeof v==='string'&&/^-?\d+(\.\d+)?$/.test(v):
        f.type==='boolean'?typeof v==='boolean':f.type==='timestamp'?typeof v==='string'&&Number.isFinite(Date.parse(v)):typeof v==='string'),
        'Sai giá trị trường '+f.name+' · '+name);
    }
  }
}
const access=(layer:GisLayer|undefined):layer is GisLayer=>!!layer?.readable&&!!layer.canExport&&layer.processable&&layer.nativeCrs===4326;
async function authorize(client:GisClient,p:Archive,signal:AbortSignal,strict:boolean){
  const [live,cat]=await Promise.all([client.readMap(p.origin,signal),client.catalog(p.origin,signal)]);
  check(live.id===p.map&&(!strict||live.revision===p.revision),'Bản đồ nguồn đã thay đổi. Hãy mở lại dự án.');
  for(const entry of p.layers){
    const m=cat.layers.find(r=>r.id===entry.id);
    check(access(m)&&entry.source===m.sourceId&&(!strict||m.contentRevision===entry.content&&m.schemaRevision===entry.schema),
      'Lớp đã thay đổi hoặc không còn quyền xuất · '+entry.name);
  }
}
export async function snapshot(client:GisClient,base:ProjectMap,signal:AbortSignal){
  const origin={organizationId:base.organizationId,projectId:base.projectId};
  const {layers}=await client.catalog(origin,signal);
  const config=configuration(base.config);
  config.layers=config.layers.map(({layer_id,visible,group,style})=>({layer_id,visible,group,style}));
  if(!base.revision&&!config.layers.length){
    config.layers=layers.slice().reverse().map(m=>({layer_id:m.id,visible:true,style:{color:'#2682ca',opacity:1,radius:5,width:2}}));
  }
  check(config.layers.length>0&&config.layers.length<=32,'Bản sao cần từ 1 đến 32 lớp.');
  const payload:Archive={origin,map:base.id,revision:base.revision,format:'ov-postgis/1',config,layers:[]};
  let size=0;
  for(const ref of config.layers){
    const m=layers.find(l=>l.id===ref.layer_id);
    check(access(m),'Cần quyền đọc và xuất trên mọi lớp vector EPSG:4326.');
    const rows:GisFeature[]=[];
    let after:string|null=null;
    do{
      const page=await client.features(origin,m,after??undefined,signal,true);
      rows.push(...page.features);after=page.next;size+=bytes(page.features).length;
      check(rows.length<=2000&&size<maxArchive,'Vượt giới hạn 2.000 đối tượng mỗi lớp hoặc 16 MiB mỗi bản sao.');
    }while(after);
    check(m.featureCount==null||m.featureCount===rows.length,'Chưa đọc đủ dữ liệu lớp.');
    const entry={id:m.id,source:m.sourceId,schema:m.schemaRevision,content:m.contentRevision,name:m.name,fields:m.fields,
      geometryType:m.geometryType as GisManualLayer['geometryType'],rows};
    validate(entry);payload.layers.push(entry);
  }
  await authorize(client,payload,signal,true);
  const sha=await digest(payload),blob=new Blob([bytes({sha,payload})],{type:'application/json'});
  check(blob.size<=maxArchive,'Bản sao vượt 16 MiB.');
  return {sha,blob};
}
export async function inspectArchive(client:GisClient,scope:GisScope,blob:Blob,signal:AbortSignal){
  check(blob.size>0&&blob.size<=maxArchive);
  let envelope:{sha:string;payload:Archive};
  try{envelope=JSON.parse(await blob.text())}catch{throw Error('Không đọc được nội dung bản sao.')}
  const {sha,payload:p}=envelope;
  check(pin(sha)&&p?.format==='ov-postgis/1'&&await digest(p)===sha,'Bản sao bị hỏng hoặc sai phiên bản.');
  check(p.origin.organizationId===scope.organizationId&&uuid(p.origin.projectId)&&uuid(p.map)&&Number.isSafeInteger(p.revision)&&p.revision>=0,
    'Sai tổ chức hoặc dự án nguồn.');
  p.config=configuration(p.config);
  check(Array.isArray(p.layers)&&p.layers.length>0&&p.config.layers.length===p.layers.length);
  p.layers.forEach((layer,i)=>{check(layer.id===p.config.layers[i].layer_id);validate(layer)});
  await authorize(client,p,signal,false);
  return {sha,count:p.layers.reduce((n,l)=>n+l.rows.length,0),payload:p};
}
export async function restoreArchive(client:GisClient,scope:GisScope,blob:Blob,expected:string,name:string,signal:AbortSignal){
  const {sha,payload:p}=await inspectArchive(client,scope,blob,signal);
  check(sha===expected&&safe(name),'Kiểm tra tên và phiên bản đã chọn.');
  const org=scope.organizationId;
  const existing=await client.projects(org,signal);
  check(existing.some(v=>v.id===p.origin.projectId)&&!existing.some(v=>v.name===name),'Nguồn không còn hoặc tên dự án đã dùng.');
  const created=await client.createProject(org,name,'gis-'+crypto.randomUUID(),signal);
  const dest={organizationId:org,projectId:created.id};
  check(!existing.some(v=>v.id===dest.projectId)&&created.name===name,'Không xác minh được dự án mới.');
  let done=0;
  try{
    const base=await client.readMap(dest,signal);
    check(!base.revision&&!base.config.layers.length&&!(await client.catalog(dest,signal)).layers.length);
    const refs:ProjectConfig['layers']=[];
    for(const entry of p.layers){
      const link=await client.createLayer(dest,entry,crypto.randomUUID(),signal);
      const layer=(await client.catalog(dest,signal)).layers.find(l=>l.id===link.layerId);
      check(layer&&layer.sourceId===link.sourceId&&layer.geometryType===entry.geometryType&&layer.featureCount===0);
      if(entry.rows.length)await client.restoreRows(dest,layer,entry.rows,signal);
      const {visible,group,style}=p.config.layers[done++];
      refs.push({visible,group,style,layer_id:layer.id});
    }
    const view=p.config.default_viewpoint;
    const saved=await client.saveMap(dest,{base,operation:crypto.randomUUID(),layers:refs,view:view?{mode:'set',value:view}:{mode:'clear'}},signal);
    const live=await client.readMap(dest,signal);
    check(saved===live.revision&&live.config.layers.length===refs.length&&refs.every((r,i)=>r.layer_id===live.config.layers[i].layer_id));
    return created;
  }catch{
    throw Error('Dự án '+name+' đã tạo. Đã xác nhận '+done+'/'+p.layers.length+' lớp. Kiểm tra trước khi thao tác tiếp.');
  }
}
