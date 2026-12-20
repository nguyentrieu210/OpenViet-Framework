export type Bounds=[number,number,number,number];
// classes, returns and intensity follow the order of points; LAS, LAZ, COPC and EPT sources only.
export type Cloud={points:Float64Array;count:number;inside:number;kind:string;faces?:Uint32Array;
  classes?:Uint8Array;returns?:Uint8Array;intensity?:Uint16Array;epsg?:number};
export function guard(ok:unknown,reason='Tệp 3D không hợp lệ hoặc vượt giới hạn.'):asserts ok{
  if(!ok)throw Error(reason);
}
export const maxPoints=2000000;
export function collector(count:number,limit:number,kind:string,box?:Bounds,attributes=false){
  guard(Number.isSafeInteger(count)&&count>0&&count<=maxPoints&&limit>=100&&limit<=100000);
  const size=Math.min(count,limit),vertices=new Float64Array(size*3);
  const a=attributes?{classes:new Uint8Array(size),returns:new Uint8Array(size),intensity:new Uint16Array(size)}:undefined;
  let inside=0,seed=17;
  return {
    add(x:number,y:number,z:number,cls=0,ret=0,intensity=0){
      guard(Number.isFinite(x+y+z));
      if(box&&(x<box[0]||x>box[2]||y<box[1]||y>box[3]))return;
      inside++;
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const slot=inside<=limit?inside-1:Math.floor(seed/4294967296*inside);
      if(slot>=limit)return;
      vertices[slot*3]=x;vertices[slot*3+1]=y;vertices[slot*3+2]=z;
      if(a){a.classes[slot]=cls;a.returns[slot]=ret;a.intensity[slot]=intensity}
    },
    finish():Cloud{
      guard(inside,'Không có điểm trong vùng đã chọn.');
      const n=Math.min(inside,limit);
      return {kind,count,inside,points:vertices.subarray(0,n*3),
        ...a&&{classes:a.classes.subarray(0,n),returns:a.returns.subarray(0,n),intensity:a.intensity.subarray(0,n)}};
    }
  };
}
// EPSG of a GeoKey directory: geographic 2048 only when the model type 1024 is 2, otherwise projected 3072
// (32767, user-defined, is none). For OGC WKT see root().
export function declared(view:DataView,at:number,size:number,id:number){
  let code:number|undefined;
  if(id===34735&&size>=8){
    const keys=new Map<number,number>(),n=Math.min(view.getUint16(at+6,true),Math.floor((size-8)/8));
    for(let k=0;k<n;k++){
      const p=at+8+k*8;
      if(view.getUint16(p+2,true)===0)keys.set(view.getUint16(p,true),view.getUint16(p+6,true));
    }
    code=keys.get(keys.get(1024)===2?2048:3072);
  }
  if(id===2112)code=root(new TextDecoder().decode(new Uint8Array(view.buffer,view.byteOffset+at,size)));
  return code&&code>0&&code<32767?code:undefined;
}
// EPSG AUTHORITY or ID directly inside the root of OGC WKT 1 or 2, or inside the first (horizontal) part of a
// compound CRS. Datum, unit, base or vertical codes nested deeper never count.
function root(wkt:string){
  const compound=/^\s*(?:COMPD_CS|COMPOUNDCRS)\s*[[(]/i.test(wkt);
  let depth=0,parts=0;
  for(const [token,code] of wkt.matchAll(/"(?:[^"]|"")*"|(?:AUTHORITY|ID)\s*[[(]\s*"EPSG"\s*,\s*"?(\d+)"?|[[(]|[\])]/gi)){
    if(token[0]==='"')continue;
    if(code&&depth===(compound?2:1)&&parts<=1)return Number(code);
    if(token===']'||token===')')depth--;
    else if(++depth===2&&compound)parts++;
  }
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
  let start=header,copc=false,zip=false,epsg:number|undefined;
  guard(u32(100)<=4096);
  // shortcut: VLRs only; a WKT kept in a LAS 1.4 EVLR is not read, add it when such files appear.
  for(let i=0;i<u32(100);i++){
    guard(start+54<=offset);
    const user=new TextDecoder().decode(new Uint8Array(view.buffer,view.byteOffset+start+2,16)).split('\0')[0].trim();
    const id=u16(start+18),length=u16(start+20);
    guard(start+54+length<=offset);
    if(user==='copc'&&id===1)copc=true;
    if(user==='laszip encoded'&&id===22204)zip=true;
    if(user==='LASF_Projection')epsg??=declared(view,start+54,length,id);
    start+=54+length;
  }
  guard(!compressed||zip);
  return {scale,translate,count,offset,stride,format,compressed,epsg,kind:copc?'COPC':compressed?'LAZ':'LAS'};
}
export function vertex(buffer:DataView,at:number,h:ReturnType<typeof lasHeader>,out:ReturnType<typeof collector>){
  const axis=(i:number)=>buffer.getInt32(at+i*4,true)*h.scale[i]+h.translate[i];
  // Formats 0-5: return in bits 0-2 of byte 14, class in bits 0-4 of byte 15. Formats 6-10: bits 0-3, byte 16.
  const wide=h.format>=6,flags=buffer.getUint8(at+14);
  out.add(axis(0),axis(1),axis(2),wide?buffer.getUint8(at+16):buffer.getUint8(at+15)&31,flags&(wide?15:7),buffer.getUint16(at+12,true));
}
// The part of the laz-perf module used here (its own typings need @types/emscripten).
type Laz={_malloc(n:number):number;_free(p:number):void;HEAPU8:Uint8Array;LASZip:new()=>{
  open(p:number,n:number):void;getPoint(p:number):void;getCount():number;getPointLength():number;getPointFormat():number;delete():void}};
// LAS, LAZ or COPC records with their attributes; `laz` loads the decoder for compressed input only.
export async function lasCloud(data:ArrayBuffer,limit:number,kind:string,box:Bounds|undefined,laz:()=>Promise<Laz>){
  const view=new DataView(data),header=lasHeader(view),out=collector(header.count,limit,kind||header.kind,box,true);
  if(!header.compressed){
    for(let i=0;i<header.count;i++)vertex(view,header.offset+header.stride*i,header,out);
  }else{
    const mod=await laz();
    const src=mod._malloc(data.byteLength),dest=mod._malloc(header.stride);
    guard(src&&dest);
    const reader=new mod.LASZip();
    try{
      mod.HEAPU8.set(new Uint8Array(data),src);
      reader.open(src,data.byteLength);
      guard(reader.getCount()===header.count&&reader.getPointLength()===header.stride&&reader.getPointFormat()===header.format);
      for(let i=0;i<header.count;i++){
        reader.getPoint(dest);
        vertex(new DataView(mod.HEAPU8.buffer,dest,header.stride),0,header,out);
      }
    }finally{reader.delete();mod._free(dest);mod._free(src)}
  }
  const cloud=out.finish();
  if(header.epsg)cloud.epsg=header.epsg;
  return cloud;
}
export function limits(raw:string):Bounds|undefined{
  if(!raw.trim())return;
  const a=raw.trim().split(/[\s,;]+/).map(Number);
  guard(a.length===4&&a.every(Number.isFinite)&&a[0]<a[2]&&a[1]<a[3],'Nhập xmin ymin xmax ymax theo hệ gốc.');
  return a as Bounds;
}
