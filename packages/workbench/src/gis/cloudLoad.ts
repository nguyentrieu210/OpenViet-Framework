export type Bounds=[number,number,number,number];
export type Cloud={points:Float64Array;count:number;inside:number;kind:string;faces?:Uint32Array};
export function guard(ok:unknown,reason='Tệp 3D không hợp lệ hoặc vượt giới hạn.'):asserts ok{
  if(!ok)throw Error(reason);
}
export const maxPoints=2000000;
export function collector(count:number,limit:number,kind:string,box?:Bounds){
  guard(Number.isSafeInteger(count)&&count>0&&count<=maxPoints&&limit>=100&&limit<=100000);
  const vertices=new Float64Array(Math.min(count,limit)*3);
  let inside=0,seed=17;
  return {
    add(x:number,y:number,z:number){
      guard(Number.isFinite(x+y+z));
      if(box&&(x<box[0]||x>box[2]||y<box[1]||y>box[3]))return;
      inside++;
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const slot=inside<=limit?inside-1:Math.floor(seed/4294967296*inside);
      if(slot>=limit)return;
      vertices[slot*3]=x;vertices[slot*3+1]=y;vertices[slot*3+2]=z;
    },
    finish():Cloud{
      guard(inside,'Không có điểm trong vùng đã chọn.');
      return {kind,count,inside,points:vertices.subarray(0,Math.min(inside,limit)*3)};
    }
  };
}
export function lasHeader(view:DataView){
  guard(view.byteLength>=227&&view.getUint32(0)===0x4c415346&&view.getUint8(24)===1);
  const u16=(i:number)=>view.getUint16(i,true),u32=(i:number)=>view.getUint32(i,true);
  const header=u16(94),offset=u32(96),stride=u16(105),raw=view.getUint8(104),format=raw&63;
  const extended=view.getUint8(25)===4;
  guard(view.getUint8(25)<=4&&header>=(extended?375:227)&&offset>=header&&offset<view.byteLength);
  const count=(extended?Number(view.getBigUint64(247,true)):0)||u32(107);
  guard(count>0&&count<=maxPoints,'Hỗ trợ tối đa 2 triệu điểm mỗi nguồn.');
  const compressed=(raw&128)!==0;
  guard(!(raw&64)&&format<=10&&stride>=[20,28,26,34,57,63,30,36,38,59,67][format]&&stride<=512);
  guard(compressed||offset+stride*count<=view.byteLength);
  const scale=[131,139,147].map(i=>view.getFloat64(i,true)),translate=[155,163,171].map(i=>view.getFloat64(i,true));
  guard(scale.every(v=>Number.isFinite(v)&&v>0)&&translate.every(Number.isFinite));
  let start=header,copc=false,zip=false;
  guard(u32(100)<=4096);
  for(let i=0;i<u32(100);i++){
    guard(start+54<=offset);
    const user=new TextDecoder().decode(new Uint8Array(view.buffer,view.byteOffset+start+2,16)).split('\0')[0].trim();
    const length=u16(start+20);
    if(user==='copc'&&u16(start+18)===1)copc=true;
    if(user==='laszip encoded'&&u16(start+18)===22204)zip=true;
    start+=54+length;guard(start<=offset);
  }
  guard(!compressed||zip);
  return {scale,translate,count,offset,stride,format,compressed,kind:copc?'COPC':compressed?'LAZ':'LAS'};
}
export function vertex(buffer:DataView,at:number,h:ReturnType<typeof lasHeader>,out:ReturnType<typeof collector>){
  const axis=(i:number)=>buffer.getInt32(at+i*4,true)*h.scale[i]+h.translate[i];
  out.add(axis(0),axis(1),axis(2));
}
export function limits(raw:string):Bounds|undefined{
  if(!raw.trim())return;
  const a=raw.trim().split(/[\s,;]+/).map(Number);
  guard(a.length===4&&a.every(Number.isFinite)&&a[0]<a[2]&&a[1]<a[3],'Nhập xmin ymin xmax ymax theo hệ gốc.');
  return a as Bounds;
}
