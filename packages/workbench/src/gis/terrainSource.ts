import {addProtocol,removeProtocol} from 'maplibre-gl';
import {GisError,type GisClient,type GisScope} from './api';
import type {Raster} from './raster';

// Reconstruct approximate view heights only, never feed these into analysis.
export function terrainSource(client:GisClient,scope:GisScope,item:Raster,rejected:(status:number)=>void){
  const name='ovdem'+crypto.randomUUID().replaceAll('-','');
  const [low,high]=item.legend;
  let active=true;
  const requests=new Set<AbortController>();
  addProtocol(name,async({url},controller)=>{
    const path=url.split('://')[1];
    if(!active||!/^tiles\/\d+\/\d+\/\d+$/.test(path))throw Error('Tile');
    const [z,x,y]=path.split('/').slice(1).map(Number);
    if(z>item.maxzoom)throw Error('Zoom');
    requests.add(controller);
    try{
      const blob=await client.rasterTile(scope,item.id,z,x,y,controller.signal);
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=256;
      const ctx=canvas.getContext('2d')!;
      if(blob){
        const image=await createImageBitmap(blob);
        try{
          if(image.width!==256||image.height!==256)throw Error('Tile size');
          ctx.drawImage(image,0,0);
        }finally{image.close()}
      }
      controller.signal.throwIfAborted();
      const pixels=ctx.getImageData(0,0,256,256);
      const bytes=pixels.data;
      for(let i=0;i<bytes.length;i+=4){
        const h=bytes[i+3]?low+(high-low)*bytes[i]/255:0;
        const n=Math.round((h+10000)*10);
        bytes[i]=n>>16;bytes[i+1]=(n>>8)&255;bytes[i+2]=n&255;bytes[i+3]=255;
      }
      ctx.putImageData(pixels,0,0);
      const data=await new Promise<Blob>((ok,fail)=>canvas.toBlob(b=>b?ok(b):fail(Error('PNG'))));
      controller.signal.throwIfAborted();
      return {data:await data.arrayBuffer()};
    }catch(e){
      if(active&&!controller.signal.aborted)rejected(e instanceof GisError?e.status:0);
      throw e;
    }finally{requests.delete(controller)}
  });
  return {url:name+'://tiles/{z}/{x}/{y}',dispose(){
    active=false;for(const request of requests)request.abort();removeProtocol(name);
  }};
}
