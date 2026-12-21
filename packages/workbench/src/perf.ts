import {supported} from './rayon';
// A lease covers one task within this Workbench realm. No project data in timings.
let occupied=0, memory=0, gpuBusy=false;
export function reserve(name:string, requested=4, gb=1, gpu=false){
  const n=Math.max(1, navigator.hardwareConcurrency||4);
  const maxRam=(navigator as Navigator & {deviceMemory?:number}).deviceMemory||8;
  const ram=Math.max(1,Math.min(gb,maxRam-memory));
  const threads=Math.max(1,Math.min(requested,n-occupied,ram*4));
  const device=gpu&&!gpuBusy;
  const start=performance.now();
  occupied+=threads; memory+=ram;
  if(device)gpuBusy=true;
  let done=false;
  return {threads,ram,gpu:device,release(){
    if(done)return;
    done=true; occupied-=threads; memory-=ram;
    if(device)gpuBusy=false;
    performance.measure('ov:'+name,{start,detail:{threads,ram,device}});
    if(performance.getEntriesByName('ov:'+name).length>64)performance.clearMeasures('ov:'+name);
  }};
}
export async function transform(kind:'drawing'|'affine',coords:Float64Array,args:number[],signal:AbortSignal){
  if(!supported()||coords.length<65536)return;
  const lease=reserve(kind);
  let worker:Worker|undefined;
  try{
    if(lease.threads<2)return;
    const w=worker=new Worker(new URL('./perf.worker.ts',import.meta.url),{type:'module'});
    return await new Promise<{coords:Float64Array;threads:number}|undefined>((resolve,reject)=>{
      const stop=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort)};
      const abort=()=>{stop();reject(signal.reason)};
      const timer=setTimeout(()=>{stop();resolve(undefined)},6000);
      if(signal.aborted)return abort();
      signal.addEventListener('abort',abort,{once:true});
      w.onerror=w.onmessageerror=()=>{stop();resolve(undefined)};
      w.onmessage=({data})=>{stop();resolve(data)};
      w.postMessage({kind,coords,args,threads:lease.threads},[coords.buffer]);
    });
  }finally{worker?.terminate();lease.release()}
}
