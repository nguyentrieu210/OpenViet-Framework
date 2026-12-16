import {memo,useCallback,useRef,useLayoutEffect,useState,type ReactElement} from 'react';
import type {MapView,MapSize} from '@openviet-framework/workbench/gis/map';

export type {Terrain as Source} from '@openviet-framework/workbench/gis/map';
type Google='google-hybrid'|'google-satellite';

// Keep healthy neighbours. On error, retry just this cell, then crop the
// matching quadrant of its parent image. Never change providers or add labels.
const Tile=memo(function Tile({source,col,row,zoom,x,y,size,settled}:{
  source:Google;col:number;row:number;zoom:number;x:number;y:number;size:number;settled:()=>void;
}){
  const node=useRef<SVGImageElement>(null);
  const [attempt,retry]=useState(0);
  const depth=Math.max(0,attempt-1);
  const factor=2**depth;
  const url='https://mt0.google.com/vt/lyrs='+(source==='google-hybrid'?'y':'s')+
    '&x='+Math.floor(col/factor)+'&y='+Math.floor(row/factor)+'&z='+(zoom-depth);
  const report=useRef(settled);
  report.current=settled;
  useLayoutEffect(()=>{
    const image=node.current!;
    let timer:number,done=false;
    const ready=()=>{
      if(done||!image.isConnected)return;
      done=true;window.clearTimeout(timer);
      image.setAttribute('data-loaded','true');
      report.current();
    };
    const fail=()=>{
      if(done||!image.isConnected)return;
      done=true;window.clearTimeout(timer);
      if(attempt<1+Math.min(2,zoom)){
        timer=window.setTimeout(()=>retry(attempt+1),attempt===0?420:150);
      }else{
        image.setAttribute('data-missing','true');
        report.current();
      }
    };
    image.addEventListener('load',ready);
    image.addEventListener('error',fail);
    timer=window.setTimeout(fail,attempt===0?10000:4500);
    image.setAttribute('href',url);
    return ()=>{
      done=true;window.clearTimeout(timer);
      image.removeEventListener('load',ready);
      image.removeEventListener('error',fail);
    };
  },[url,attempt,zoom]);
  return <svg x={x} y={y} width={size} height={size} overflow="hidden" preserveAspectRatio="none"
    viewBox={[col%factor,row%factor,1,1].join(' ')}>
    <image key={attempt} ref={node} data-depth={depth} width={factor} height={factor} preserveAspectRatio="none"/>
  </svg>;
});

type Frame={source:Google;z:number;ox:number;oy:number;tiles:ReactElement[];key:string};

export function GoogleTiles({view,size,source,progress,failed}:{
  view:MapView;size:MapSize;source:Google;progress?:(value:string)=>void;failed:()=>void;
}){
  const world=2*Math.PI*6378137;
  const z=Math.max(0,Math.min(20,Math.floor(Math.log2(world/256/view.resolution))));
  const count=2**z;
  const width=world/count/view.resolution;
  const left=(view.center[0]+world/2)/view.resolution-size.width/2;
  const top=(world/2-view.center[1])/view.resolution-size.height/2;
  const tiles:ReactElement[]=[];
  // Reuse the loaded SVG nodes until the next zoom has painted. Never mix
  // providers. One completed level plus the current level bounds memory.
  const current=useRef<Frame|null>(null);
  const [painted,keep]=useState<Frame|null>(null);
  const container=useRef<SVGGElement>(null);
  const last=useRef(failed);
  last.current=failed;
  const bounds=[Math.max(0,Math.floor(left/width)),Math.max(0,Math.floor(top/width)),
    Math.min(count,Math.ceil((left+size.width)/width)),Math.min(count,Math.ceil((top+size.height)/width))];
  const signature=[source,z,...bounds].join('/');
  const check=useRef<number|undefined>(undefined);
  // Re-evaluate the mounted viewport only. A stale error from a previous zoom
  // must not replace a healthy basemap. Allow rapid navigation to settle.
  const pending=useRef<number|undefined>(undefined);
  const settled=useCallback(()=>{
    if(progress&&pending.current===undefined)pending.current=requestAnimationFrame(()=>{
      pending.current=undefined;
      const root=container.current;
      if(root?.isConnected)progress(root.querySelector('image:not([data-loaded]):not([data-missing])')
        ?'Đang tải ảnh':root.querySelector('image[data-missing]')?'Thiếu ô ảnh':'');
    });
    window.clearTimeout(check.current);
    const active=container.current;
    if(active?.querySelector('image[data-loaded]')&&!active.querySelector('image:not([data-loaded])')){
      const frame=current.current;
      if(frame)keep(old=>old?.key===frame.key?old:frame);
      return;
    }
    check.current=window.setTimeout(()=>{
      const root=container.current;
      if(root?.isConnected&&root.querySelector('image[data-missing]')&&!root.querySelector('image:not([data-missing])'))last.current();
    },300);
  },[progress]);
  // Clip requests against the convex footprint, not its large enclosing box.
  // A small margin keeps the next tile ready during a drag.
  const edges=size.footprint?.map(([x,y],i,points)=>{
    const [u,v]=points[(i+1)%points.length];
    const a=y-v,b=u-x;
    return {a,b,min:a*x+b*y-(Math.abs(a)+Math.abs(b))*(width/2+8)};
  });
  // Reposition the group, keeping per-cell props stable through pan and zoom.
  // Rebase every 32 tiles to retain subpixel precision at street level.
  const ox=Math.floor(bounds[0]/32)*32,oy=Math.floor(bounds[1]/32)*32;
  for(let y=bounds[1];y<bounds[3];y++)for(let x=bounds[0];x<bounds[2];x++){
    if(edges?.some(({a,b,min})=>a*((x+.5)*width-left)+b*((y+.5)*width-top)<min))continue;
    tiles.push(<Tile key={[source,z,x,y].join('/')} source={source} col={x} row={y} zoom={z}
      x={(x-ox)*256} y={(y-oy)*256} settled={settled} size={256.65}/>);
  }
  const key=signature+':'+tiles.map(t=>t.key).join(',');
  useLayoutEffect(()=>{
    current.current={source,z,ox,oy,tiles,key};
    settled();
    return ()=>{
      window.clearTimeout(check.current);
      if(pending.current!==undefined)cancelAnimationFrame(pending.current);
      pending.current=undefined;
    };
  },[key,settled]);
  function paint(level:number,baseX:number,baseY:number,items:ReactElement[],active:boolean){
    const step=world/(2**level)/view.resolution;
    return <g key={source+level} ref={active?container:null} data-testid={active?'gis-google-tiles':'gis-previous-tiles'}
      pointerEvents="none" transform={`translate(${baseX*step-left} ${baseY*step-top}) scale(${step/256})`}>{items}</g>;
  }
  const previous=painted?.source===source&&painted.z!==z?painted:null;
  return <>{[previous&&paint(previous.z,previous.ox,previous.oy,previous.tiles,false),paint(z,ox,oy,tiles,true)]}</>;
}
