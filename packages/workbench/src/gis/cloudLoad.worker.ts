import createLaz from 'laz-perf/lib/worker/laz-perf.js';
import wasm from 'laz-perf/lib/worker/laz-perf.wasm?url';
import {lasHeader,vertex,guard,collector,limits,type Cloud} from './cloudLoad';
import {netcdf,glb} from './cloudMesh';

type Request={files:File[];limit:number;region:string};
async function decode({files,limit,region}:Request):Promise<Cloud>{
  const box=limits(region);
  guard(files.length>0&&files.length<=64);
  const root=files.find(f=>/^(ept|tileset)\.json$/i.test(f.name));
  let file=files[0],kind='';
  if(root){
    guard(root.size<=1024*1024);
    const meta=JSON.parse(await root.text());
    if(root.name.toLowerCase()==='ept.json'){
      guard(meta.dataType==='laszip'&&Array.isArray(meta.bounds)&&meta.bounds.length===6);
      const tile=files.find(f=>f.name==='0-0-0-0.laz');
      guard(tile,'Chọn kèm ô gốc 0-0-0-0.laz của EPT.');file=tile;kind='EPT · ô gốc';
    }else{
      const uri=meta.root?.content?.uri;
      guard(typeof uri==='string'&&/^[\w-]+\.glb$/i.test(uri),'Cần ô GLB gốc cùng thư mục với tileset.json.');
      const tile=files.find(f=>f.name===uri);
      guard(tile,'Thiếu tệp GLB của ô gốc.');file=tile;kind='3D Tiles · ô gốc';
    }
  }else guard(files.length===1,'Chỉ chọn một nguồn mỗi lần.');
  guard(file.size>0&&file.size<=64*1024*1024,'Mỗi nguồn tối đa 64 MiB.');
  const data=await file.arrayBuffer(),view=new DataView(data);
  if(/\.nc$/i.test(file.name))return netcdf(view,limit,box);
  if(/\.glb$/i.test(file.name)){
    const cloud=glb(view,limit,box);if(kind)cloud.kind=kind+' · tọa độ cục bộ';return cloud;
  }
  const header=lasHeader(view),out=collector(header.count,limit,kind||header.kind,box);
  if(!header.compressed){
    for(let i=0;i<header.count;i++)vertex(view,header.offset+header.stride*i,header,out);
  }else{
    const mod=await createLaz({locateFile:()=>wasm});
    const src=mod._malloc(file.size),dest=mod._malloc(header.stride);
    guard(src&&dest);
    const reader=new mod.LASZip();
    try{
      mod.HEAPU8.set(new Uint8Array(data),src);
      reader.open(src,file.size);
      guard(reader.getCount()===header.count&&reader.getPointLength()===header.stride&&reader.getPointFormat()===header.format);
      for(let i=0;i<header.count;i++){
        reader.getPoint(dest);
        vertex(new DataView(mod.HEAPU8.buffer,dest,header.stride),0,header,out);
      }
    }finally{reader.delete();mod._free(dest);mod._free(src)}
  }
  return out.finish();
}
self.onmessage=async({data}:MessageEvent<Request>)=>{
  try{
    const cloud=await decode(data);
    self.postMessage({cloud},{transfer:[cloud.points.buffer,...cloud.faces?[cloud.faces.buffer]:[]]});
  }catch(e){self.postMessage({error:e instanceof Error&&e.message.length<120?e.message:'Không giải mã được nguồn.'})}
};
