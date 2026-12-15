import {useEffect,useRef,useLayoutEffect,useState} from 'react';
import type {MapView,MapSize} from '@openviet-framework/workbench/gis/map';

export type {Terrain as Source} from '@openviet-framework/workbench/gis/map';
type Google='google-hybrid'|'google-satellite';

// Keep healthy neighbours. On error, retry just this cell, then crop the
// matching quadrant of its parent image. Never change providers or add labels.
function Tile({source,col,row,zoom,x,y,size,settled}:{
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
}

export function GoogleTiles({view,size,source,failed}:{
  view:MapView;size:MapSize;source:Google;failed:()=>void;
}){
  const world=2*Math.PI*6378137;
  const z=Math.max(0,Math.min(20,Math.floor(Math.log2(world/256/view.resolution))));
  const count=2**z;
  const width=world/count/view.resolution;
  const left=(view.center[0]+world/2)/view.resolution-size.width/2;
  const top=(world/2-view.center[1])/view.resolution-size.height/2;
  const tiles=[];
  const container=useRef<SVGGElement>(null);
  const last=useRef(failed);
  last.current=failed;
  const bounds=[Math.max(0,Math.floor(left/width)),Math.max(0,Math.floor(top/width)),
    Math.min(count,Math.ceil((left+size.width)/width)),Math.min(count,Math.ceil((top+size.height)/width))];
  const signature=[source,z,...bounds].join('/');
  const check=useRef<number|undefined>(undefined);
  // Re-evaluate the mounted viewport only. A stale error from a previous zoom
  // must not replace a healthy basemap. Allow rapid navigation to settle.
  function settled(){
    window.clearTimeout(check.current);
    check.current=window.setTimeout(()=>{
      const root=container.current;
      if(root?.isConnected&&root.querySelector('image[data-missing]')&&!root.querySelector('image:not([data-missing])'))last.current();
    },300);
  }
  useEffect(()=>{
    settled();
    return ()=>window.clearTimeout(check.current);
  },[signature]);
  for(let y=bounds[1];y<bounds[3];y++)for(let x=bounds[0];x<bounds[2];x++){
    tiles.push(<Tile key={[source,z,x,y].join('/')} source={source} col={x} row={y} zoom={z}
      x={x*width-left} y={y*width-top} settled={settled} size={width+.65}/>);
  }
  return <g ref={container} data-testid="gis-google-tiles" pointerEvents="none">{tiles}</g>;
}
