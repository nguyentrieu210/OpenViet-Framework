export function supported(){
  return globalThis.crossOriginIsolated && typeof SharedArrayBuffer==='function' &&
    WebAssembly.validate(Uint8Array.of(0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11));
}
export async function parallel(threads:number){
  if(threads<2||!supported())return;
  const path='/assets/perf204/ovperf.js';
  const api=await import(/* @vite-ignore */path);
  const raw=await api.default();
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    await Promise.race([api.initThreadPool(threads),new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('Rayon timeout')),4000)})]);
    return {api,raw};
  }finally{clearTimeout(timer)}
}
