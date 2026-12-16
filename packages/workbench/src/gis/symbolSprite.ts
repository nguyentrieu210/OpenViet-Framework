import type {Map} from 'maplibre-gl';
import {marker,hatch} from './symbolGeometry';

// One reusable distance field per point symbol. Colours stay data-driven in GL.
function distanceField(path:string){
  const ctx=document.createElement('canvas').getContext('2d')!;
  const size=48,shape=new Path2D(path),pixels=ctx.createImageData(size,size);
  const inside=Array.from({length:size*size},(_,i)=>ctx.isPointInPath(shape,(i%size-23.5)/1.6,(Math.floor(i/size)-23.5)/1.6,'evenodd'));
  for(let i=0;i<inside.length;i++){
    const x=i%size,y=Math.floor(i/size);
    let best=64;
    for(let dy=Math.max(-8,-y);dy<=Math.min(8,size-1-y);dy++)
      for(let dx=Math.max(-8,-x);dx<=Math.min(8,size-1-x);dx++){
        const d=dx*dx+dy*dy;
        if(d<best&&inside[i+dy*size+dx]!==inside[i])best=d;
      }
    pixels.data[4*i+3]=192+(inside[i]?1:-1)*(Math.sqrt(best)-.5)*32;
  }
  return pixels;
}
export function registerSymbol(map:Map,key:string,glyph:string,point:boolean){
  if(map.hasImage(key))return;
  if(point){
    const path=marker(glyph);
    if(path)map.addImage(key,distanceField(path),{sdf:true});
    return;
  }
  const line=hatch(glyph);
  if(!line)return;
  const ctx=document.createElement('canvas').getContext('2d')!;
  ctx.scale(2,2);ctx.strokeStyle='#253849';ctx.lineWidth=glyph==='dots'?2.4:1;ctx.lineCap='round';
  ctx.stroke(new Path2D(line));
  map.addImage(key,ctx.getImageData(0,0,16,16),{pixelRatio:2});
}
