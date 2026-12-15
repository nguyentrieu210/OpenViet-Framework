import {collector,guard,type Bounds,type Cloud} from './cloudLoad';
type Column={name:string;shape:number[];read:(i:number)=>number;start?:number};
// Classic, fixed-size NetCDF with a triangular node connectivity variable.
export function netcdf(v:DataView,limit:number,box?:Bounds):Cloud{
  guard(v.getUint32(0)===0x43444601&&v.getUint32(4)===0,'Chỉ hỗ trợ NetCDF classic CDF-1 tĩnh.');
  let pos=8;
  const u=()=>{pos+=4;return v.getUint32(pos-4)};
  const str=()=>{const len=u();guard(len<=1024);const a=new Uint8Array(v.buffer,v.byteOffset+pos,len);pos+=Math.ceil(len/4)*4;return new TextDecoder().decode(a).toLowerCase()};
  const list=(tag:number)=>{const id=u(),n=u();guard((id===tag||!id&&!n)&&n<=512);return n};
  const size=(t:number)=>{guard(t>=1&&t<=6);return [0,1,1,2,4,4,8][t]};
  const attrs=()=>{
    let start=0;
    for(let i=list(12);i--;){
      const name=str(),t=u(),n=u();
      if(name==='start_index'&&t===4&&n===1)start=v.getInt32(pos);
      pos+=Math.ceil(n*size(t)/4)*4;guard(pos<=v.byteLength);
    }
    return start;
  };
  const dims:number[]=[],cols:Column[]=[];
  for(let i=list(10);i--;){str();dims.push(u())}
  attrs();
  for(let i=list(11);i--;){
    const name=str(),n=u();guard(n<9);
    const shape=Array.from({length:n},()=>dims[u()]);
    const start=attrs(),t=u(),stride=size(t),len=u(),offset=u();
    guard(offset+len<=v.byteLength&&shape.every(k=>k>0)&&shape.reduce((a,b)=>a*b,1)*stride<=len);
    const read=(i:number)=>{
      const p=offset+i*stride;
      guard([3,4,5,6].includes(t));
      return t===3?v.getInt16(p):t===4?v.getInt32(p):t===5?v.getFloat32(p):v.getFloat64(p);
    };
    cols.push({name,shape,start,read});
  }
  const axis=(pattern:RegExp)=>cols.find(c=>c.shape.length===1&&pattern.test(c.name));
  const x=axis(/^(x|lon|longitude|.*_node_x)$/),y=axis(/^(y|lat|latitude|.*_node_y)$/),z=axis(/^(z|elevation|depth|.*_node_z)$/);
  const mesh=cols.find(c=>c.shape.length===2&&c.shape[1]===3&&/face_nodes|triangles|connectivity/.test(c.name));
  guard(x&&y&&z&&mesh&&x.shape[0]===y.shape[0]&&x.shape[0]===z.shape[0]&&mesh.shape[0]<=2000000,'Cần nút X, Y, Z và liên kết tam giác.');
  const count=x.shape[0],out=collector(count,limit,'NetCDF',box);
  for(let i=0;i<count;i++)out.add(x.read(i),y.read(i),z.read(i));
  const cloud=out.finish();
  if(cloud.inside===count&&count<=limit&&mesh.shape[0]<=60000){
    cloud.faces=Uint32Array.from({length:mesh.shape[0]*3},(_,i)=>{
      const node=mesh.read(i)-(mesh.start??0);guard(Number.isInteger(node)&&node>=0&&node<count);return node;
    });
  }
  return cloud;
}
// Embedded GLB positions only. Never resolve an external buffer or image.
export function glb(v:DataView,limit:number,box?:Bounds){
  guard(v.getUint32(0)===0x676c5446&&v.getUint32(4,true)===2&&v.getUint32(8,true)===v.byteLength&&v.getUint32(16)===0x4a534f4e);
  const json=v.getUint32(12,true),binary=28+json;
  guard(json<=2097152&&v.getUint32(binary-4)===0x42494e00&&binary+v.getUint32(binary-8,true)===v.byteLength);
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(v.buffer,v.byteOffset+20,json)));
  const primitive=doc.meshes?.[0]?.primitives?.[0];
  guard(doc.meshes?.length===1&&doc.meshes[0].primitives.length===1&&!doc.buffers?.[0]?.uri);
  const a=doc.accessors[primitive.attributes.POSITION],b=doc.bufferViews[a.bufferView];
  const stride=b.byteStride??12,offset=binary+(b.byteOffset??0)+(a.byteOffset??0);
  guard(a.componentType===5126&&a.type==='VEC3'&&!a.sparse&&b.buffer===0&&Number.isSafeInteger(stride)&&stride>=12&&
    Number.isSafeInteger(offset)&&offset>=binary&&offset+(a.count-1)*stride+12<=v.byteLength);
  const out=collector(a.count,limit,'GLB · tọa độ cục bộ',box);
  for(let i=0;i<a.count;i++){
    const p=offset+i*stride;out.add(v.getFloat32(p,true),v.getFloat32(p+4,true),v.getFloat32(p+8,true));
  }
  return out.finish();
}
