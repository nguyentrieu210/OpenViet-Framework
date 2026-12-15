import type {GisGeometry} from './api';
export type Ground=[number,number,number,number];
export type Fit='affine'|'poly2'|'poly3'|'tps';
export const minimum={affine:3,poly2:6,poly3:10,tps:3};
export function parsePoints(raw:string,mode:Fit='affine',size?:[number,number]){
  const rows=raw.split(/\r?\n/).filter(r=>r.trim()).map(r=>r.trim().split(/[\s;]+/).map(Number));
  if(rows.length<minimum[mode]||rows.length>32||rows.some(p=>p.length!==4||!p.every(Number.isFinite)||
     Math.abs(p[2])>180||Math.abs(p[3])>85.05112878||size&&(p[0]<0||p[1]<0||p[0]>size[0]||p[1]>size[1]))||
     new Set(rows.map(r=>r[0]+','+r[1])).size!==rows.length)
    throw Error('Cần '+minimum[mode]+'–32 điểm khác nhau, mỗi dòng gồm X Y kinh_độ vĩ_độ, dùng dấu chấm thập phân.');
  return rows as Ground[];
}
export function fit(points:Ground[]){
  const center=[0,1,2,3].map(i=>points.reduce((s,p)=>s+p[i],0)/points.length);
  const sx=Math.max(...points.map(p=>Math.abs(p[0]-center[0])));
  const sy=Math.max(...points.map(p=>Math.abs(p[1]-center[1])));
  if(!sx||!sy)throw Error('Điểm khống chế thẳng hàng.');
  const samples=points.map(([x,y,u,v])=>[(x-center[0])/sx,(y-center[1])/sy,u-center[2],v-center[3]]);
  const dot=(i:number,j:number)=>samples.reduce((s,v)=>s+v[i]*v[j],0);
  const xx=dot(0,0),yy=dot(1,1),xy=dot(0,1),det=xx*yy-xy*xy;
  if(!Number.isFinite(det)||det<=1e-10*xx*yy)throw Error('Điểm khống chế gần thẳng hàng.');
  const axis=(i:number)=>[(yy*dot(0,i)-xy*dot(1,i))/det,(xx*dot(1,i)-xy*dot(0,i))/det];
  const [a,b]=axis(2),[c,d]=axis(3);
  if(Math.abs(a*d-b*c)<=1e-10*Math.max(Math.abs(a),Math.abs(b),Math.abs(c),Math.abs(d))**2)throw Error('Phép nắn suy biến.');
  const apply=(x:number,y:number)=>{
    const dx=(x-center[0])/sx,dy=(y-center[1])/sy;
    const u=center[2]+a*dx+b*dy,v=center[3]+c*dx+d*dy;
    if(!Number.isFinite(u+v)||Math.abs(u)>180||Math.abs(v)>85.05112878)throw Error('Tọa độ ngoài miền bản đồ.');
    return [u,v];
  };
  const residuals=points.map(([x,y,u,v])=>{const [p,q]=apply(x,y);return Math.hypot(p-u,q-v)});
  return {apply,residuals,rms:Math.sqrt(residuals.reduce((s,v)=>s+v*v,0)/points.length)};
}
export function warp(g:GisGeometry,apply:(x:number,y:number)=>number[]):GisGeometry{
  let count=0;
  function coordinates(c:unknown,depth:number):unknown{
    if(!Array.isArray(c)||!c.length||depth>4)throw Error('Hình học không hợp lệ.');
    if(Array.isArray(c[0]))return c.map(v=>coordinates(v,depth+1));
    if(c.length!==2||!c.every(Number.isFinite)||++count>200000)throw Error('Chỉ hỗ trợ XY và tối đa 200.000 đỉnh.');
    return apply(c[0],c[1]);
  }
  return {type:g.type,coordinates:coordinates(g.coordinates,0)};
}
export async function sha(blob:Blob){
  const b=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
  return Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
}
export function inspect(p:Record<string,unknown>,hash:string){
  const {width,height,png,bands}=p;
  if(p.persisted!==false||p.source_sha256!==hash||typeof width!=='number'||typeof height!=='number'||typeof bands!=='number'||
    ![width,height,bands].every(n=>Number.isSafeInteger(n)&&n>0)||width*height>2e6||bands>16||
    typeof png!=='string'||png.length>2e6||!png.startsWith('iVBORw0KGgo'))throw Error('Ảnh xem trước không khớp nguồn.');
  return {width,height,png,bands,hash};
}
export async function checkedSolution(v:Record<string,unknown>,hash:string,points:Ground[],model:Fit){
  const p=inspect(v,hash);
  const {tiff,pixel_residuals:residuals,pixel_rms:rms}=v;
  if(v.mode!=='solve'||v.model!==model||v.epsg!==4326||typeof tiff!=='string'||tiff.length>24e6||
    typeof rms!=='number'||!Number.isFinite(rms)||rms<0||!Array.isArray(residuals)||residuals.length!==points.length||
    !residuals.every(n=>Number.isFinite(n)&&n>=0)||Math.abs(Math.sqrt(residuals.reduce((s,n)=>s+n*n,0)/points.length)-rms)>1e-5*Math.max(1,rms))
    throw Error('Sai số hoặc hệ tọa độ không khớp yêu cầu.');
  const raw=atob(tiff);
  if(!['II*\0','MM\0*'].includes(raw.slice(0,4)))throw Error('Kết quả không phải GeoTIFF.');
  const file=new File([Uint8Array.from(raw,c=>c.charCodeAt(0))],'nan-anh.tif',{type:'image/tiff'});
  if(file.size!==v.byte_size||await sha(file)!==v.sha256)throw Error('Tệp sau nắn chưa xác minh được.');
  return {...p,file,residuals:residuals as number[],rms};
}
