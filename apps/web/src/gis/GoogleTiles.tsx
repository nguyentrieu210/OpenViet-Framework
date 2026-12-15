import {useEffect,useRef} from 'react';
import type {MapView,MapSize} from '@openviet-framework/workbench/gis/map';

export type {Terrain as Source} from '@openviet-framework/workbench/gis/map';

// Same image endpoint as the previous desktop GIS. Opt-in only. No layer contents,
// session credentials, provider proxy, background prefetch or offline tile store.
export function GoogleTiles({view,size,source,failed}:{
  view:MapView;size:MapSize;source:'google-hybrid'|'google-satellite';failed:()=>void;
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
  useEffect(()=>{
    const timer=setTimeout(()=>{
      if(container.current?.querySelector('image:not([data-loaded])'))last.current();
    },14000);
    return ()=>clearTimeout(timer);
  },[signature]);
  for(let y=bounds[1];y<bounds[3];y++)for(let x=bounds[0];x<bounds[2];x++){
    const url='https://mt0.google.com/vt/lyrs='+(source==='google-hybrid'?'y':'s')+'&x='+x+'&y='+y+'&z='+z;
    tiles.push(<image key={url} href={url} x={x*width-left} y={y*width-top}
      onLoad={e=>e.currentTarget.setAttribute('data-loaded','true')}
      onError={e=>{if(e.currentTarget.isConnected)last.current()}}
      width={width+.3} height={width+.3} preserveAspectRatio="none"/>);
  }
  return <g ref={container} data-testid="gis-google-tiles" pointerEvents="none">{tiles}</g>;
}
