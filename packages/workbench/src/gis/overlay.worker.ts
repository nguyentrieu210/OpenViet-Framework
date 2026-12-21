import {parallel} from '../rayon';
import {combine,type Origin,type Column} from './overlayFields';
const sources:Origin[]=[];
let sourceBytes=0;
import type {GisGeometry} from './api';
type Kernel={memory:WebAssembly.Memory;address():number;add(n:number,side:number):number;
  prepare(op:number):number;next():number;processed():number};
let kernel:Kernel|undefined;
const encoder=new TextEncoder(),decoder=new TextDecoder();
function check(code:number){
  if(code===-2)throw Error('Vượt giới hạn đỉnh hoặc dung lượng hình. Hãy dùng PostGIS.');
  if(code===-3)throw Error('Kiểu hình không phù hợp với phép chồng lớp.');
  if(code<0)throw Error('Hình học lỗi, có Z hoặc vượt đường đổi ngày. Kiểm tra hình học trước khi chạy.');
}
function append(k:Kernel,rows:GisGeometry[],side:number){
  let parts:string[]=[],size=2;
  const flush=()=>{
    if(!parts.length)return;
    const input=encoder.encode('['+parts.join(',')+']');
    if(input.length>4194304)check(-2);
    const p=k.address();
    new Uint8Array(k.memory.buffer,p,input.length).set(input);
    check(k.add(input.length,side));parts=[];size=2;
  };
  for(const row of rows){
    const part=JSON.stringify(row);
    if(part.length+size>=4000000)flush();
    parts.push(part);size+=part.length+1;
  }
  flush();
}
function finish(k:Kernel,op:number,fields?:Column[]){
  check(k.prepare(fields?op+5:op));
  let count=0,bytes=0,last=performance.now(),chunk='{"type":"FeatureCollection","features":[';
  const parts:Blob[]=[];
  const p=k.address();
  for(;;){
    const size=k.next();
    if(!size)break;
    if(performance.now()-last>250){
      self.postMessage({progress:'Đang chồng lớp · '+k.processed()+' hình đã xử lý · '+count+' kết quả'});
      last=performance.now();
    }
    if(size===-4)continue;
    check(size);
    const view=new Uint8Array(k.memory.buffer,p,size);
    let geometry=decoder.decode(view.buffer instanceof ArrayBuffer?view:view.slice());
    let properties='{}';
    if(fields){
      const [i,j,g]=JSON.parse(geometry);
      if(i!==null&&!sources[i]||j!==null&&!sources[j])throw Error('Không khớp bản ghi nguồn.');
      properties=JSON.stringify(combine(fields,i===null?undefined:sources[i],j===null?undefined:sources[j]));
      geometry=JSON.stringify(g);
    }
    bytes+=geometry.length+encoder.encode(properties).length+54;
    if(bytes>64*1024*1024)throw Error('Kết quả vượt 64 MiB. Hãy dùng PostGIS.');
    chunk+=(count++?',':'')+'\n{"type":"Feature","properties":'+properties+',"geometry":'+geometry+'}';
    if(chunk.length>=512*1024){parts.push(new Blob([chunk]));chunk=''}
  }
  const blob=new Blob([...parts,chunk+'\n]}'],{type:'application/geo+json'});
  return {count,blob,heap:k.memory.buffer.byteLength};
}
self.onmessage=async({data})=>{
  try{
    if(!kernel&&data.threads>1&&data.rows?.length>=256){
      const mod=await parallel(data.threads).catch(()=>undefined);
      if(mod)kernel=mod.raw as Kernel;
    }
    if(!kernel){
      const response=await fetch(new URL('./overlay.wasm',import.meta.url));
      if(!response.ok)throw Error('Không tải được mô-đun chồng lớp.');
      const {instance}=await WebAssembly.instantiate(await response.arrayBuffer());
      kernel=instance.exports as unknown as Kernel;
    }
    if(data.rows){
      const before=sourceBytes;
      if(data.attributes){
        sourceBytes+=encoder.encode(JSON.stringify(data.attributes)).length;
        if(sourceBytes>64*1024*1024)throw Error('Thuộc tính nguồn vượt 64 MiB.');
        sources.push(...data.attributes);
      }
      append(kernel,data.rows,data.side);
      function vertices(c:unknown):number{
        if(!Array.isArray(c))return 0;
        return typeof c[0]==='number'?1:c.reduce<number>((n,p)=>n+vertices(p),0);
      }
      const n=data.measure?data.rows.reduce((sum:number,g:GisGeometry)=>sum+vertices(g.coordinates),0):0;
      self.postMessage({ack:true,vertices:n,bytes:data.measure?sourceBytes-before:0});
    }
    else self.postMessage({result:finish(kernel,data.op,data.fields)});
  }catch(error){
    self.postMessage({error:error instanceof WebAssembly.RuntimeError?'Bộ nhớ hoặc độ phức tạp vượt khả năng thiết bị. Dùng PostGIS.':
      error instanceof Error?error.message:'Không xử lý được hình học.'});
  }
};
