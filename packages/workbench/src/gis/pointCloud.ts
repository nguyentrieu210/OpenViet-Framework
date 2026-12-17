import type {Cloud} from './cloudLoad';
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
