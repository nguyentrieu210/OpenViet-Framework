import {readGeoJson} from '@openviet-framework/workbench/gis/map';
import type {LocalLayer} from './HostedGis';
import {collection} from './localEdits';

export type Camera = {center:[number,number]; resolution:number; bearing:number; pitch?:number};
type Project = {layers:LocalLayer[]; camera:Camera; grid:boolean};
const format = 'OpenVietGIS';
const mib = 1024 * 1024;
const invalid = 'Dự án .ovgis không hợp lệ hoặc khác phiên bản.';
const tooBig = 'Giới hạn 8 MiB dữ liệu mỗi lớp và 32 MiB mỗi dự án.';

function check(ok:unknown, message=invalid): asserts ok {
  if (!ok) throw new Error(message);
}

function object(value:unknown): value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value);
}

function range(value:unknown, min:number, max:number): value is number {
  return typeof value==='number' && Number.isFinite(value) && value>=min && value<=max;
}

function cameraOf(value:unknown): Camera {
  const error='Tâm, độ phân giải hoặc góc xoay bản đồ không hợp lệ.';
  check(object(value),error);
  const {center,resolution,bearing,pitch}=value;
  check(Array.isArray(center) && center.length===2 && range(center[0],-180,180) &&
    range(center[1],-85.05112878,85.05112878) && range(resolution,0.005,500000) && range(bearing,-360,360) && (pitch===undefined||range(pitch,0,60)),error);
  return {center:[center[0],center[1]],resolution,bearing,...(pitch?{pitch}:{})};
}

function caption(value:unknown): value is string {
  return typeof value==='string' && !!value.trim() && value.length<=256 && !/[\u0000-\u001f\u007f]/.test(value);
}

// Copy only presentation settings. Never spread serialized objects into the
// live layer (file, history, source credentials and external tiles are session-only).
function settings(value:unknown) {
  check(object(value));
  const {name,group,color,visible,style}=value;
  check(caption(name) && (group===undefined || caption(group)) && typeof visible==='boolean' &&
    typeof color==='string' && /^#[0-9a-f]{6}$/i.test(color),'Tên, nhóm hoặc màu lớp không hợp lệ.');
  const result:Pick<LocalLayer,'name'|'group'|'color'|'visible'|'style'> = {name,group,color,visible};
  if (style!==undefined) {
    check(object(style));
    const {opacity,width,radius,label}=style;
    check((opacity===undefined || range(opacity,0.1,1)) && (width===undefined || range(width,0.5,6)) &&
      (radius===undefined || range(radius,2,12)) && (label===undefined || label==='' || caption(label)),
      'Kiểu hiển thị lớp không hợp lệ.');
    result.style={opacity,width,radius,label};
  }
  return result;
}

function serialize(value:unknown) {
  try {
    return JSON.stringify(value,(_key,v)=>{
      if (typeof v==='number' && !Number.isFinite(v)) throw new Error(invalid);
      return v;
    });
  } catch {
    throw new Error('Dữ liệu chứa số không hợp lệ hoặc thuộc tính lồng nhau quá sâu.');
  }
}

function normalize(rows:unknown) {
  check(Array.isArray(rows) && rows.length<=20,'Dự án chỉ hỗ trợ tối đa 20 lớp.');
  const used={parts:0,vertices:0,bytes:0};
  return rows.map(row=>{
    check(object(row));
    const metadata=settings(row);
    const {data}=row;
    check(object(data) && data.type==='FeatureCollection' && Array.isArray(data.features) && data.crs==null);
    const parsed=data.features.length ? readGeoJson(data,used) : {parts:0,vertices:0,features:[]};
    const canonical=collection(parsed.features);
    const json=serialize(canonical);
    const bytes=new Blob([json]).size;
    used.bytes+=bytes;
    used.parts+=parsed.parts;
    used.vertices+=parsed.vertices;
    check(bytes<=8*mib && used.bytes<=32*mib,tooBig);
    return {metadata,parsed,canonical,json};
  });
}

export function saveProject(layers:LocalLayer[],camera:Camera,grid:boolean):Blob {
  check(typeof grid==='boolean' && layers.length<=20);
  const normalized=normalize(layers.map(layer=>({...settings(layer),data:collection(layer.features)})));
  const rows=normalized.map(({metadata,canonical})=>({...metadata,data:canonical}));
  const json=serialize({format,version:1,camera:cameraOf(camera),grid,layers:rows});
  const blob=new Blob([json],{type:'application/json;charset=utf-8'});
  check(blob.size<=32*mib,tooBig);
  return blob;
}

export async function readProject(file:File):Promise<Project> {
  check(file.size>0 && file.size<=32*mib,tooBig);
  let parsed:unknown;
  try {
    parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));
  } catch { throw new Error(invalid); }
  check(object(parsed) && parsed.format===format && parsed.version===1 && typeof parsed.grid==='boolean');
  const camera=cameraOf(parsed.camera);
  const layers=normalize(parsed.layers).map(({metadata,parsed,json},index)=>{
    const base=metadata.name.replace(/\.(geojson|json|zip|kml|gpx|csv)$/i,'').replace(/[<>:"/\\|?*]/g,'_').slice(0,140);
    const file=new File([json],(base||'layer-'+(index+1))+'.geojson',{type:'application/geo+json'});
    return {...metadata,...parsed,id:String(index+1),file};
  });
  return {camera,grid:parsed.grid,layers};
}
