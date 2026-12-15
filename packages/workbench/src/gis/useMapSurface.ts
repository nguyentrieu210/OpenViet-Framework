import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {mountSurface} from './MapLibreSurface';
import type {MapSize,MapView} from './mapGeometry';
type Surface=ReturnType<typeof mountSurface>;

export function useMapSurface(items:Parameters<Surface['draw']>[0],view:MapView,size:MapSize,bearing:number,pitch:number,paused=false,moving=false){
  const host=useRef<HTMLDivElement>(null);
  const [surface,setSurface]=useState<Surface>();
  const [ready,setReady]=useState(false);
  const [failed,fail]=useState(false);
  const awake=size.width>0&&size.height>0;
  useEffect(()=>{
    const el=host.current;
    if(!awake||failed||!el)return;
    let cancelled=false,instance:Surface|undefined;
    const unavailable=()=>{if(!cancelled)fail(true)};
    const timer=setTimeout(unavailable,16000);
    void import('./MapLibreSurface').then(module=>{
      if(cancelled)return;
      instance=module.mountSurface(el,unavailable,()=>{
        clearTimeout(timer);
        if(!cancelled)setReady(true);
      });
      setSurface(instance);
    }).catch(unavailable);
    return ()=>{
      cancelled=true;clearTimeout(timer);instance?.dispose();setSurface(undefined);setReady(false);
    };
  },[awake,failed]);
  useLayoutEffect(()=>{
    if(paused||!awake||failed||!surface)return;
    try{surface.camera(view,size,bearing,pitch,moving)}catch{fail(true)}
  },[surface,view,size,bearing,pitch,awake,failed,paused,moving]);
  useLayoutEffect(()=>{
    if(paused||!awake||failed||!surface)return;
    try{surface.draw(items)}catch{fail(true)}
  },[surface,items,awake,failed,paused]);
  const supported=view.resolution<=2*Math.PI*6378137/128;
  const active=!!surface&&ready&&awake&&supported&&!failed;
  return {host,active,hit:active?surface.hit:null,status:failed||!supported?'svg':active?'maplibre':'loading'};
}
