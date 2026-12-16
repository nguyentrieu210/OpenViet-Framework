import type {GisClient,GisGeometry} from './api';
import {readShape,unproject,project,type XY} from './mapGeometry';

export type Drawing=Awaited<ReturnType<GisClient['drawings']>>[number];
export type Trace={kind:'points'|'line'|'area';points:XY[]};
export type Entities={id:string;layer:string;name:string;parts:Trace[]};
export type CadFrame={drawing:Drawing;units:string;factor:number;angle:number;origin:XY;target:XY;
  scale:number;rms:number;features:Entities[];partial:boolean;active:string;radius?:number};
type Row=Record<string,unknown>;
const valid=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e9;
const pair=(x:unknown):x is XY=>Array.isArray(x)&&x.length===2&&x.every(valid);
const fail=():never=>{throw Error('Không xác minh được phiên bản, đơn vị hoặc phép đặt CAD.')};
export function traces(g:GisGeometry|null):Trace[]{
  const shape=readShape(g);
  if(!shape)throw Error('Dạng hình học chưa hỗ trợ.');
  const out:Trace[]=[];
  if(shape.points.length)out.push({kind:'points',points:shape.points});
  for(const points of shape.lines)out.push({kind:'line',points});
  for(const poly of shape.polygons)for(const points of poly)out.push({kind:'area',points});
  return out;
}
export function parseFrame(raw:unknown,drawing:Drawing):CadFrame{
  const a=raw as Row,p=a?.placement as Row;
  if(!p||a.ok!==true||a.survey_grade!==false||a.read_only!==true||a.sha256!==drawing.hash||a.document_id!==drawing.id||
      a.version!==drawing.version||a.crs_code!==3857||p.crs_code!==3857||p.cad_document_id!==drawing.id||
      p.cad_document_version!==drawing.version||p.algorithm!=='similarity-grid-2d-v1'||p.survey_grade!==false||
      !pair(p.origin_m)||!pair(p.translation)||!valid(p.rotation_radians)||!valid(p.scale)||p.scale<=0||
      !valid(p.rmse_grid_m)||p.rmse_grid_m<0||!Array.isArray(a.features)||a.features.length>5000)return fail();
  const factor=p.units==='meter'?1:p.units==='centimeter'?100:p.units==='millimeter'?1000:fail();
  const units=factor===1?'m':factor===100?'cm':'mm';
  const unitCode=factor===1?6:factor===100?5:4;
  if(a.declared_insunits!=null&&a.declared_insunits!==0&&a.declared_insunits!==unitCode)fail();
  const keys=new Set<string>();
  let remaining=60000;
  function read(points:unknown,depth=0):unknown{
    if(pair(points)){
      if(--remaining<0||points.some(x=>Math.abs(x)>20037508.35))fail();
      return unproject(points);
    }
    if(!Array.isArray(points)||depth>3||!points.length)return fail();
    return points.map(p=>read(p,depth+1));
  }
  const features:Entities[]=a.features.map((r:Row)=>{
    const g=r.geometry as Row;
    if(typeof r.handle!=='string'||!/^[0-9A-F]{1,32}$/.test(r.handle)||keys.has(r.handle)||!g||typeof g.type!=='string')return fail();
    keys.add(r.handle);
    return {id:r.handle,layer:String(r.layer),name:String(r.entity),parts:traces({type:g.type,coordinates:read(g.coordinates)})};
  });
  const counts=Object.values((a.entity_counts??{}) as Row);
  const total=counts.length&&counts.every(valid)?counts.reduce((n,x)=>n+x,0):0;
  return {features,drawing,units,factor,scale:p.scale,origin:p.origin_m,target:p.translation,angle:p.rotation_radians,
    rms:p.rmse_grid_m,active:'',partial:total!==features.length||!total,
    radius:valid(p.local_radius_grid_m)?p.local_radius_grid_m:undefined};
}
export function toDrawing(f:CadFrame,point:XY):XY{
  const [x,y]=project(point).map((n,i)=>n-f.target[i]);
  const c=Math.cos(f.angle),s=Math.sin(f.angle);
  if(f.radius&&Math.hypot(x,y)>f.radius)throw Error('Vượt phạm vi đặt bản vẽ.');
  const u=(f.origin[0]+(x*c+y*s)/f.scale)*f.factor,v=(f.origin[1]+(y*c-x*s)/f.scale)*f.factor;
  if(!valid(u)||!valid(v))throw Error('Tọa độ ngoài giới hạn bản vẽ.');
  return [u,-v];
}
export function georef(raw:string,units:string,native=false){
  const controls=raw.trim().split(/\r?\n/).map(line=>{
    const a=line.trim().split(/[;\s]+/).map(Number);
    if(native&&(a.length!==6||!a.every(valid)))throw Error('Cần 6 số trên mỗi dòng, gồm X Y bản vẽ, X Y VN-2000 và X Y bản đồ.');
    if(!native&&(a.length!==4||!a.every(valid)))throw Error('Mỗi dòng cần X, Y bản vẽ và X, Y EPSG:3857 cách nhau bằng khoảng trắng.');
    return [[a[0],a[1]],[a[2],a[3]],[a[4],a[5]]];
  });
  if(controls.length<3||controls.length>32)throw Error('Cần 3 đến 32 điểm khống chế.');
  return {units,crs_code:native?5899:3857,controls:controls.map(([p,q])=>[p,q]),tolerance_m:.1,max_scale_deviation:.01,
    ...(native?{web_controls:controls.map(([p,,web])=>[p,web])}:{})};
}
