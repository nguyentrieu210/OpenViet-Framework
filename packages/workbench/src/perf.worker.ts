import {parallel} from './rayon';
self.onmessage=async({data:{kind,coords,args,threads}})=>{
  try{
    const mod=await parallel(threads);
    if(mod&&(kind==='drawing'||kind==='affine')){
      mod.api[kind](coords,...args);
      self.postMessage({coords,threads},{transfer:[coords.buffer]});
      return;
    }
  }catch{/* Parent retains the original geometry. */}
  self.postMessage(undefined);
};
