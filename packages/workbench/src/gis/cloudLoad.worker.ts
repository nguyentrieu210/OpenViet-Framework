import createLaz from 'laz-perf/lib/worker/laz-perf.js';
import wasm from 'laz-perf/lib/worker/laz-perf.wasm?url';
import {guard,limits,lasCloud,type Cloud} from './cloudLoad';
import {netcdf,glb} from './cloudMesh';
import {objMaxBytes,objToGlb} from './objGlb';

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
  if(/\.obj$/i.test(file.name)){
    guard(file.size<=objMaxBytes,'OBJ rỗng hoặc vượt quá 10 MiB.');
    const cloud=glb(new DataView(objToGlb(new TextDecoder().decode(data))),limit,box);cloud.kind='OBJ → GLB · tọa độ cục bộ';return cloud;
  }
  if(/\.glb$/i.test(file.name)){
    const cloud=glb(view,limit,box);if(kind)cloud.kind=kind+' · tọa độ cục bộ';return cloud;
  }
  return lasCloud(data,limit,kind,box,()=>createLaz({locateFile:()=>wasm}));
}
self.onmessage=async({data}:MessageEvent<Request>)=>{
  try{
    const cloud=await decode(data);
    const extra=[cloud.faces,cloud.classes,cloud.returns,cloud.intensity].flatMap(a=>a?[a.buffer]:[]);
    self.postMessage({cloud},{transfer:[cloud.points.buffer,...extra]});
  }catch(e){self.postMessage({error:e instanceof Error&&e.message.length<120?e.message:'Không giải mã được nguồn.'})}
};
