import {guard} from './cloudLoad';
// Wavefront OBJ geometry (v and polygon f records) to one GLB mesh with an embedded buffer, after gltf.ts of 0c49d376.
// Polygons are fan-triangulated; normals, textures and materials are ignored.
export const objMaxBytes=10*1024*1024,objMaxTriangles=100000;
export function objToGlb(text:string):ArrayBuffer{
  guard(text.length>0&&text.length<=objMaxBytes,'OBJ rỗng hoặc vượt quá 10 MiB.');
  const v:number[]=[],ids:number[]=[];
  for(const raw of text.split('\n')){
    const t=raw.trim().split(/\s+/);
    if(t[0]==='v'){
      const p=t.slice(1,4).map(Number);
      guard(p.length===3&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<3e38),'Đỉnh OBJ không hợp lệ.');
      v.push(...p);
    }else if(t[0]==='f'){
      const n=v.length/3,face=t.slice(1).map(s=>{
        const k=Number(s.split('/')[0]),i=k<0?n+k:k-1;
        guard(Number.isInteger(k)&&k!==0&&i>=0&&i<n,'Chỉ số đỉnh OBJ ngoài khoảng.');return i;
      });
      guard(face.length>=3,'Mặt OBJ cần ít nhất 3 đỉnh.');
      for(let k=1;k+1<face.length;k++)ids.push(face[0],face[k],face[k+1]);
      guard(ids.length<=objMaxTriangles*3,'OBJ vượt quá 100 000 tam giác.');
    }
  }
  guard(ids.length,'OBJ không có mặt.');
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  v.forEach((x,i)=>{lo[i%3]=Math.min(lo[i%3],x);hi[i%3]=Math.max(hi[i%3],x)});
  const posBytes=v.length*4,binLength=posBytes+ids.length*4;
  const json=new TextEncoder().encode(JSON.stringify({asset:{version:'2.0',generator:'OpenViet OBJ'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1,mode:4}]}],buffers:[{byteLength:binLength}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:posBytes},{buffer:0,byteOffset:posBytes,byteLength:ids.length*4}],
    accessors:[{bufferView:0,componentType:5126,count:v.length/3,type:'VEC3',min:lo,max:hi},{bufferView:1,componentType:5125,count:ids.length,type:'SCALAR'}]}));
  const jsonLength=Math.ceil(json.length/4)*4,total=20+jsonLength+8+binLength,out=new ArrayBuffer(total),d=new DataView(out),u=new Uint8Array(out);
  d.setUint32(0,0x46546c67,true);d.setUint32(4,2,true);d.setUint32(8,total,true);d.setUint32(12,jsonLength,true);d.setUint32(16,0x4e4f534a,true);
  u.fill(32,20,20+jsonLength);u.set(json,20);d.setUint32(20+jsonLength,binLength,true);d.setUint32(24+jsonLength,0x004e4942,true);
  const bin=28+jsonLength;
  v.forEach((x,i)=>d.setFloat32(bin+i*4,x,true));ids.forEach((x,i)=>d.setUint32(bin+posBytes+i*4,x,true));
  return out;
}
