import type {Cloud} from './cloudLoad';
import {catalog} from './displayCrs';
/** ASPRS LAS 1.4 R15 standard classes 0–18; codes above 18 are user or reserved. */
export const ASPRS:readonly (readonly [name:string,color:string])[]=[
  ['Chưa từng phân loại','#9e9e9e'],['Không phân loại','#cfcfcf'],['Mặt đất','#a0692f'],['Thực vật thấp','#9be06a'],
  ['Thực vật trung bình','#4cbb33'],['Thực vật cao','#1b7a1b'],['Nhà, công trình','#e2533a'],['Nhiễu thấp','#ff00ff'],
  ['Dự phòng (điểm khóa)','#8080e6'],['Mặt nước','#3373f2'],['Đường sắt','#8c5a99'],['Mặt đường','#595959'],
  ['Dự phòng (chồng phủ)','#f2d94c'],['Dây chống sét','#f2b233'],['Dây dẫn','#ffd900'],['Cột, tháp truyền tải','#d9801a'],
  ['Đầu nối dây','#b3b333'],['Mặt cầu','#99664d'],['Nhiễu cao','#ff3399']
];
export const asprs=(code:number)=>ASPRS[code]??['Lớp '+code+' (người dùng)','#6d6d8a'] as const;
/** Classes present in the sample with their point counts, ascending by code. */
export function classCounts(classes:Uint8Array):[code:number,count:number][]{
  const n=new Uint32Array(256);
  for(const c of classes)n[c]++;
  return [...n].flatMap((count,code)=>count?[[code,count] as [number,number]]:[]);
}
export type Span=readonly [number,number];
export type Filter={hidden:readonly number[];height?:Span;intensity?:Span};
/** Inclusive range from two inputs. An empty end is open; both empty means no filter. */
export function span(lo:string,hi:string,label:string):Span|undefined{
  if(!lo.trim()&&!hi.trim())return;
  const [a,b]=[lo,hi].map((s,i)=>s.trim()?Number(s.trim().replace(',','.')):i?Infinity:-Infinity);
  if(Number.isNaN(a)||Number.isNaN(b)||lo.trim()&&!Number.isFinite(a)||hi.trim()&&!Number.isFinite(b))
    throw Error(label+': nhập số hữu hạn.');
  if(a>b)throw Error(label+': giá trị nhỏ nhất lớn hơn lớn nhất.');
  return [a,b];
}
/** 1 for each point that passes the filter, in point order. Attributes a source lacks do not filter. */
export function visibleMask(c:Cloud,f:Filter){
  const n=c.points.length/3,mask=new Uint8Array(n),hidden=new Set(f.hidden);
  const [zLo,zHi]=f.height??[-Infinity,Infinity],[iLo,iHi]=f.intensity??[-Infinity,Infinity];
  let shown=0;
  for(let i=0;i<n;i++){
    const z=c.points[i*3+2],v=c.intensity?.[i];
    if(c.classes&&hidden.has(c.classes[i])||z<zLo||z>zHi||v!==undefined&&(v<iLo||v>iHi))continue;
    mask[i]=1;shown++;
  }
  return {mask,shown};
}

export type XYZ=readonly [number,number,number];
type XY=readonly [number,number];
/** Metric for projected codes of displayCrs.ts (3857 measured on the ellipsoid, see local), geographic for 4326 and 4756,
 * otherwise source units. */
export const frame=(epsg?:number)=>epsg===4326||epsg===4756?'geographic':catalog.some(c=>c.code===epsg)?'metric':'source';
const A=6378137,E2=(2-1/298.257223563)/298.257223563,D=Math.PI/180;
function ecef([lon,lat,h]:XYZ){
  if(!(Math.abs(lon)<=180&&Math.abs(lat)<=90))throw Error('Tọa độ không phải kinh độ, vĩ độ.');
  const s=Math.sin(lat*D),n=A/Math.sqrt(1-E2*s*s),r=(n+h)*Math.cos(lat*D);
  return [r*Math.cos(lon*D),r*Math.sin(lon*D),(n*(1-E2)+h)*s];
}
const mercator=([x,y,h]:XYZ):XYZ=>[x/A/D,Math.atan(Math.sinh(y/A))/D,h];
/** Cartesian offsets from `origin`: east, north, up of the local tangent plane for geographic CRS and Web Mercator,
 * source axes otherwise. */
export function local(epsg:number|undefined,origin:XYZ):(p:XYZ)=>XYZ{
  // Web Mercator grid lengths grow by 1/cos(latitude): go back to longitude, latitude (exact spherical inverse).
  if(epsg===3857){const to=local(4326,mercator(origin));return p=>to(mercator(p))}
  if(frame(epsg)!=='geographic')return p=>[p[0]-origin[0],p[1]-origin[1],p[2]-origin[2]];
  const o=ecef(origin),sl=Math.sin(origin[1]*D),cl=Math.cos(origin[1]*D),so=Math.sin(origin[0]*D),co=Math.cos(origin[0]*D);
  return p=>{
    const q=ecef(p),x=q[0]-o[0],y=q[1]-o[1],z=q[2]-o[2];
    return [-so*x+co*y,-sl*co*x-sl*so*y+cl*z,cl*co*x+cl*so*y+sl*z];
  };
}
/** Visible point within `radius` of (x, y) on screen, nearest the viewer first, then nearest the cursor; -1 when none. */
export function pick(xy:Float32Array,depth:Float32Array,mask:Uint8Array,x:number,y:number,radius:number){
  let best=-1,near=Infinity;
  for(let i=0;i<mask.length;i++){
    if(!mask[i])continue;
    const d=Math.hypot(xy[2*i]-x,xy[2*i+1]-y);
    if(d<=radius&&(best<0||depth[i]>depth[best]||depth[i]===depth[best]&&d<near)){best=i;near=d}
  }
  return best;
}
/** Horizontal area of a simple polygon; self-intersecting, repeated-vertex or zero-area rings are refused. */
export function area(p:readonly XY[]){
  const n=p.length,cross=(a:XY,b:XY,c:XY)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const meets=(a:XY,b:XY,c:XY,d:XY)=>Math.max(a[0],b[0])>=Math.min(c[0],d[0])&&Math.max(c[0],d[0])>=Math.min(a[0],b[0])&&
    Math.max(a[1],b[1])>=Math.min(c[1],d[1])&&Math.max(c[1],d[1])>=Math.min(a[1],b[1])&&cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0;
  let bad=new Set(p.map(v=>v.join())).size!==n;
  for(let i=0;i<n&&!bad;i++)for(let j=i+2;j<n;j++)if(!(i===0&&j===n-1)&&meets(p[i],p[i+1],p[j],p[(j+1)%n]))bad=true;
  if(bad)throw Error('Đa giác tự cắt, trùng đỉnh hoặc chạm cạnh không liền kề.');
  let twice=0;
  for(let i=0;i<n;i++){const a=p[i],b=p[(i+1)%n];twice+=(a[0]-p[0][0])*(b[1]-p[0][1])-(b[0]-p[0][0])*(a[1]-p[0][1])}
  if(Math.abs(twice)<1e-9)throw Error('Đa giác có diện tích bằng 0.');
  return Math.abs(twice)/2;
}
export type Leg={sd:number;hd:number;dh:number};
/** Survey convention: SD the 3D chord, ΔH the height difference, HD = √(SD²−ΔH²); polygons also give the horizontal area. */
export function measure(points:readonly XYZ[],epsg?:number,polygon=false){
  if(points.length<(polygon?3:2)||points.length>500)throw Error(polygon?'Chọn 3–500 đỉnh cho đa giác.':'Chọn 2–500 điểm để đo.');
  const q=points.map(local(epsg,points[0])),ring=[...points.keys(),...polygon?[0]:[]];
  const legs:Leg[]=ring.slice(1).map((j,k)=>{
    const i=ring[k],sd=Math.hypot(q[j][0]-q[i][0],q[j][1]-q[i][1],q[j][2]-q[i][2]),dh=points[j][2]-points[i][2];
    return {sd,hd:Math.sqrt(Math.max(0,sd*sd-dh*dh)),dh};
  });
  const sum=(k:keyof Leg)=>legs.reduce((s,l)=>s+l[k],0);
  return {legs,sd:sum('sd'),hd:sum('hd'),dh:points[points.length-1][2]-points[0][2],
    area:polygon?area(q.map(p=>[p[0],p[1]] as const)):undefined,unit:frame(epsg)==='source'?'đơn vị nguồn':'m'};
}
const at=(c:Cloud,i:number):XYZ=>[c.points[3*i],c.points[3*i+1],c.points[3*i+2]];
export type Row={station:number;offset:number;height:number;classification:number;x:number;y:number};
/** Visible points of the corridor of full `width` along a→b, from station 0 to the segment length, sorted by station. */
export function profile(c:Cloud,mask:Uint8Array,a:XYZ,b:XYZ,width:number,epsg?:number){
  if(!(width>=.1&&width<=1000))throw Error('Bề rộng hành lang 0,1–1000 m.');
  const to=local(epsg,a),[e,n]=to(b),length=Math.hypot(e,n),rows:Row[]=[];
  if(!(length>0))throw Error('Hai điểm mặt cắt trùng nhau theo phương ngang.');
  for(let i=0;i<mask.length;i++){
    if(!mask[i])continue;
    const p=at(c,i),[pe,pn]=to(p),station=(pe*e+pn*n)/length,offset=(pn*e-pe*n)/length;
    if(station>=0&&station<=length&&Math.abs(offset)<=width/2)rows.push({station,offset,height:p[2],classification:c.classes?.[i]??0,x:p[0],y:p[1]});
  }
  return {rows:rows.sort((p,q)=>p.station-q.station),length};
}
/** CSV of a profile; longitude and latitude stay empty without a known inverse transform. */
export function profileCsv(rows:readonly Row[],lonlat?:(p:[number,number])=>[number,number]){
  return 'station_m,offset_m,height_m,classification,longitude,latitude\n'+rows.map(r=>{
    const g=lonlat?.([r.x,r.y]);
    return [r.station.toFixed(3),r.offset.toFixed(3),r.height.toFixed(3),r.classification,g?g[0].toFixed(8):'',g?g[1].toFixed(8):''].join(',');
  }).join('\n')+'\n';
}
export type Sight={state:'visible'|'blocked'|'unknown';length:number;samples:number;unknown:number;station?:number;height?:number;fraction?:number};
/** Sight line a→b over the visible points, endpoints excluded. A sample takes the highest point within half a step of it.
 * shortcut: a fixed 0.5 m step (or length/1024) reports sparse clouds as unknown; derive it from point density if that bites. */
export function lineOfSight(c:Cloud,mask:Uint8Array,a:XYZ,b:XYZ,epsg?:number):Sight{
  const to=local(epsg,a),[e,n,u]=to(b),length=Math.hypot(e,n);
  if(!(length>0))throw Error('Hai điểm tầm nhìn trùng nhau theo phương ngang.');
  const samples=Math.max(2,Math.min(1024,Math.ceil(length/.5))),step=length/samples,top=new Float64Array(samples).fill(-Infinity);
  for(let i=0;i<mask.length;i++){
    if(!mask[i])continue;
    const [pe,pn,pu]=to(at(c,i)),s=(pe*e+pn*n)/length,o=(pn*e-pe*n)/length,k=Math.round(s/step);
    if(k>0&&k<samples&&Math.hypot(s-k*step,o)<=step/2&&pu>top[k])top[k]=pu;
  }
  let unknown=0;
  for(let k=1;k<samples;k++){
    if(top[k]===-Infinity){unknown++;continue}
    if(top[k]>u*k/samples)return {state:'blocked',length,samples,unknown,station:k*step,height:a[2]+top[k],fraction:k/samples};
  }
  return {state:unknown?'unknown':'visible',length,samples,unknown};
}
