import {useEffect,useRef,useState} from 'react';
import {GisError} from './api';
import {useGis} from './projectModel';
import {type MapSize,type MapView,project} from './mapGeometry';
import {type Surface,colorize} from './raster';

const world=2*Math.PI*6378137;
type Cell={id:string;z:number;x:number;y:number};
function Tile({surface,cell,left,top,side}:{surface:Surface;cell:Cell;left:number;top:number;side:number}){
  const m=useGis(),{x,y,z}=cell;
  const latest=useRef(m);latest.current=m;
  const [blob,set]=useState<Blob|null>(null);
  const [url,display]=useState('');
  const {item,paint}=surface;
  useEffect(()=>{
    const c=new AbortController();
    const timer=setTimeout(()=>{
      void m.gis.rasterTile(m.scope,item.id,z,x,y,c.signal).then(data=>{
        if(!c.signal.aborted)set(data)
      }).catch(err=>{
        if(c.signal.aborted)return;
        if(err instanceof GisError&&err.status===401)latest.current.expire();
        if(err instanceof GisError&&err.status===403)latest.current.paintRaster([]);
      })
    },60);
    return ()=>{clearTimeout(timer);c.abort()};
  },[item.id,m.scope.projectId,m.scope.organizationId,z,x,y]);
  useEffect(()=>{
    if(!blob)return;
    let alive=true,href='';
    const show=(data:Blob|null)=>{if(alive&&data){href=URL.createObjectURL(data);display(href)}};
    if(paint.palette==='native')show(blob);
    else void createImageBitmap(blob).then(image=>{
      try{
        if(!alive)return;
        const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
        const ctx=canvas.getContext('2d')!;
        ctx.drawImage(image,0,0,256,256);
        const pixels=ctx.getImageData(0,0,256,256);
        colorize(pixels.data,item,paint);ctx.putImageData(pixels,0,0);
        canvas.toBlob(show);
      }finally{image.close()}
    }).catch(()=>show(blob));
    return ()=>{alive=false;if(href)URL.revokeObjectURL(href)};
  },[blob,item,paint.palette,paint.low,paint.high]);
  return url?<image href={url} x={left} y={top} width={side+.45} height={side+.45} preserveAspectRatio="none"/>:null;
}

export function RasterSurface({view,size,surface}:{view:MapView;size:MapSize;surface:Surface}){
  const {item,paint}=surface;
  const [west,south,east,north]=item.bounds;
  const z=Math.max(0,Math.min(item.maxzoom,Math.floor(Math.log2(world/256/view.resolution))));
  const total=2**z,step=world/total,side=step/view.resolution;
  const left=(world/2+view.center[0])/view.resolution-size.width/2;
  const top=(world/2-view.center[1])/view.resolution-size.height/2;
  const column=(x:number)=>(project([x,0])[0]+world/2)/step;
  const row=(y:number)=>(world/2-project([0,Math.max(-85.05112878,Math.min(85.05112878,y))])[1])/step;
  const x0=Math.floor(Math.max(0,column(west),left/side));
  const y0=Math.floor(Math.max(0,row(north),top/side));
  const x1=Math.ceil(Math.min(total,column(east),(left+size.width)/side));
  const y1=Math.ceil(Math.min(total,row(south),(top+size.height)/side));
  const cells:Cell[]=[];
  for(let y=y0;y<y1&&cells.length<192;y++)for(let x=x0;x<x1&&cells.length<192;x++)
    cells.push({z,x,y,id:z+'/'+x+'/'+y});
  return <g opacity={paint.opacity/100} pointerEvents="none" data-raster={item.id}>
    {cells.map(c=><Tile key={c.id} surface={surface} cell={c} side={side} left={c.x*side-left} top={c.y*side-top}/>)}
  </g>;
}
