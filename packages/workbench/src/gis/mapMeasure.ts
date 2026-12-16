import type { XY } from './mapGeometry';

const radians = Math.PI / 180;
const radius = 6371008.8; // Mean Earth radius in metres. Do not measure projected Web Mercator pixels.
type Vector = [number, number, number];
function unit([lon, lat]: XY): Vector {
  const c = Math.cos(lat * radians);
  return [c * Math.cos(lon * radians), c * Math.sin(lon * radians), Math.sin(lat * radians)];
}
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const difference = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// Signed spherical excess of a triangle. Subtract the anchor before the cross
// product to keep small parcels precise. Reversed edges cancel in a concave ring.
function excess(a: Vector, b: Vector, c: Vector) {
  const [x, y, z] = difference(b, a);
  const [u, v, w] = difference(c, a);
  const determinant = dot(a, [y*w - z*v, z*u - x*w, x*v - y*u]);
  return 2 * Math.atan2(determinant, 1 + dot(a,b) + dot(b,c) + dot(c,a));
}

export function measurePath(vertices: XY[], closed: boolean) {
  const points = vertices.map(unit);
  let total = 0, angle = 0;
  const ring = closed && points.length >= 3;
  for (let i = 1; i < points.length + Number(ring); i++) {
    const a = points[i - 1], b = points[i % points.length];
    const chord = Math.hypot(...difference(a,b));
    // Half-angle via the sum stays sensitive when the chord rounds to 2.
    total += chord <= 1 ? 2 * Math.asin(chord / 2)
      : 2 * Math.atan2(chord, Math.hypot(a[0]+b[0],a[1]+b[1],a[2]+b[2]));
    if (ring && i > 1 && i < points.length) angle += excess(points[0], a, b);
  }
  const solidAngle = Math.abs(angle) % (4 * Math.PI);
  return {
    metres: total * radius,
    squareMetres: Math.min(solidAngle, 4 * Math.PI - solidAngle) * radius ** 2,
  };
}

const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
export function distanceText(m: number) {
  return m >= 1000 ? format.format(m / 1000) + ' km' : format.format(m) + ' m';
}
export function areaText(m2: number) {
  if (m2 >= 1e6) return format.format(m2 / 1e6) + ' km²';
  if (m2 >= 1e4) return format.format(m2 / 1e4) + ' ha';
  return format.format(m2) + ' m²';
}

export type Reading={metres:number;squareMetres:number;azimuth?:number;warning?:string};
export type Method={name:string;description:string;path:(vertices:XY[],closed:boolean)=>Reading};
export type Units='auto'|'metric'|'km'|'ha';
const angle=(a:number)=>((a%360)+360)%360;
export function bearingText(a?:number){
  return a==null||!Number.isFinite(a)?'':format.format(angle(Math.round(a*100)/100))+'°';
}
export function unitFormat(unit:Units){
  return {
    distance:(m:number)=>!Number.isFinite(m)?'—':unit==='auto'?distanceText(m):unit==='km'?format.format(m/1000)+' km':format.format(m)+' m',
    area:(m:number)=>!Number.isFinite(m)?'—':unit==='auto'?areaText(m):unit==='km'?format.format(m/1e6)+' km²':unit==='ha'?format.format(m/1e4)+' ha':format.format(m)+' m²'
  };
}
function sphericalBearing([x,y]:XY,[u,v]:XY){
  const d=(u-x)*radians, a=y*radians,b=v*radians;
  const east=Math.sin(d)*Math.cos(b);
  const north=Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(d);
  return Math.hypot(east,north)<1e-14?undefined:angle(Math.atan2(east,north)/radians);
}
export const sphere:Method={
  name:'Mặt cầu',description:'Bán kính 6 371 008,8 m · Bắc thật · Bỏ qua độ cao',
  path(points,closed){
    const n=points.length;
    return {...measurePath(points,closed),azimuth:n>1?sphericalBearing(points[n-2],points[n-1]):undefined};
  }
};
export const unavailable=(warning:string):Reading=>({metres:NaN,squareMetres:NaN,warning});
export async function surveyMethod(id:string):Promise<Method>{
  if(id==='sphere')return sphere;
  if(id==='wgs84'){
    const {default:lib}=await import('geographiclib-geodesic');
    const earth=lib.Geodesic.WGS84;
    return {name:'WGS 84',description:'Trắc địa trên ellipsoid WGS 84 · Bắc thật · Bỏ qua độ cao',
      path(points,closed){
        const n=points.length,ring=closed&&n>=3;
        if(n<2)return {metres:0,squareMetres:0};
        const [x,y]=points[n-2],[u,v]=points[n-1];
        const last=earth.Inverse(y,x,v,u);
        const azimuth=last.s12!>1e-8?angle(last.azi1!):undefined;
        if(n===2)return {metres:last.s12!,squareMetres:0,azimuth};
        const polygon=earth.Polygon(!ring);
        for(const [lon,lat] of points)polygon.AddPoint(lat,lon);
        const result=polygon.Compute(false,true);
        return {metres:result.perimeter,squareMetres:ring?Math.abs(result.area!):0,azimuth};
      }};
  }
  const {catalog,conversion,outside}=await import('./displayCrs');
  const crs=catalog.find(c=>String(c.code)===id&&c.code!==4326);
  if(!crs)throw Error('Cần hệ tọa độ phẳng theo mét');
  const transform=await conversion(crs);
  return {name:'EPSG:'+crs.code,description:crs.name+' · Đo phẳng · Bắc lưới',
    path(points,closed){
      if(points.some(p=>outside(crs,p)))return unavailable('Ngoài múi EPSG:'+id+' · Chọn hệ khác');
      const ring=closed&&points.length>=3;
      let xy:XY[];
      try{xy=points.map<XY>(p=>{const [x,y]=transform(p);return [x,y]})}catch{return unavailable('Lỗi chuyển hệ tọa độ')}
      if(xy.some(p=>!Number.isFinite(p[0])||!Number.isFinite(p[1])))return unavailable('Tọa độ ngoài phạm vi');
      let metres=0,twice=0,azimuth:number|undefined;
      for(let i=1;i<xy.length+Number(ring);i++){
        const [x,y]=xy[i-1],[u,v]=xy[i%xy.length];
        const edge=Math.hypot(u-x,v-y);
        metres+=edge;
        if(i===xy.length-1&&edge>1e-8)azimuth=angle(Math.atan2(u-x,v-y)/radians);
        if(ring)twice+=(x-xy[0][0])*(v-xy[0][1])-(y-xy[0][1])*(u-xy[0][0]);
      }
      return {metres,squareMetres:Math.abs(twice)/2,azimuth,warning:crs.code===3857?'Web Mercator biến dạng theo vĩ độ':undefined};
    }};
}
export function polygonReading(polygons:XY[][][],method:Method){
  let metres=0,squareMetres=0,warning:string|undefined;
  for(const polygon of polygons)for(const [i,ring] of polygon.entries()){
    const part=method.path(ring.slice(0,-1),true);
    if(!Number.isFinite(part.metres))return part;
    metres+=part.metres;squareMetres+=(i?-1:1)*part.squareMetres;
    warning??=part.warning;
  }
  return {metres,squareMetres,warning};
}
