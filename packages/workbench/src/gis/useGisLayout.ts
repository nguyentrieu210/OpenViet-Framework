import {useEffect,useState,useRef,useLayoutEffect} from 'react';
import type {DockviewApi} from 'dockview-react';
import {useDockEdges} from './useDockEdges';
import {panelKey} from '../registries';
import {chromeOptions,type Chrome} from './layoutProfiles';

export function useGisLayout(dock:DockviewApi|undefined,scope?:string,globe=false){
  useDockEdges(dock);
  const key=scope&&scope+':bars';
  const [chrome,set]=useState(()=>{
    try{return chromeOptions(key&&localStorage.getItem(key)?JSON.parse(localStorage.getItem(key)!):undefined)}
    catch{return chromeOptions()}
  });
  function change(value:Partial<Chrome>){
    const next=chromeOptions({...chrome,...value});
    set(next);
    if(key)try{localStorage.setItem(key,JSON.stringify(next))}catch{/* Restricted storage. */}
  }
  const [focus,setFocus]=useState<'panels'|'canvas'>();
  const find=()=>dock?.getPanel(panelKey('openviet_gis','map'));
  useEffect(()=>{
    if(!dock)return;
    const sync=()=>{if(!find()?.api.isMaximized())setFocus(undefined)};
    const sub=dock.onDidMaximizedGroupChange(sync);
    const changed=dock.onDidActivePanelChange(()=>{if(!find()?.api.isActive)sync()});
    return ()=>{sub.dispose();changed.dispose()};
  },[dock]);
  const previous=useRef<HTMLElement|SVGSVGElement|null>(null);
  function remember(){
    const el=document.activeElement;
    if(!focus&&(el instanceof HTMLElement||el instanceof SVGSVGElement)){
      previous.current=el.closest('[role=menu]')?.parentElement?.querySelector('button')??el;
    }
  }
  useLayoutEffect(()=>{
    if(!dock||!focus)return;
    const center=find()?.group;
    if(!center)return;
    const muted=dock.groups.filter(g=>g!==center&&!g.element.inert);
    for(const group of muted)group.element.inert=true;
    const host=center.element;
    const selector=globe?'[data-testid="gis-globe-canvas"]':'[data-testid="gis-map-canvas"]';
    const origin=document.activeElement;
    function focusSurface(){
      const canvas=host.querySelector<SVGSVGElement|HTMLCanvasElement>(selector);
      if(!canvas?.getClientRects().length)return false;
      if(!canvas.closest('[inert]')&&!document.querySelector('dialog[open]')&&
        (document.activeElement===origin||document.activeElement===document.body)){
        canvas.focus({preventScroll:true});
      }
      return true;
    }
    // A lazy globe may arrive after the shortcut. Never take focus back from a later interaction.
    let observer:MutationObserver|undefined;
    function stop(){
      observer?.disconnect();
      document.removeEventListener('focusin',stop,true);
      document.removeEventListener('pointerdown',stop,true);
      window.removeEventListener('blur',stop);
    }
    if(!focusSurface()){
      observer=new MutationObserver(()=>{if(focusSurface())stop()});
      observer.observe(host,{childList:true,subtree:true,attributes:true,attributeFilter:['data-globe','hidden']});
      document.addEventListener('focusin',stop,true);
      document.addEventListener('pointerdown',stop,true);
      window.addEventListener('blur',stop);
    }
    return ()=>{stop();for(const group of muted)group.element.inert=false};
  },[dock,focus,globe]);
  useLayoutEffect(()=>{
    if(focus||!previous.current)return;
    const el=previous.current;
    previous.current=null;
    if(el.isConnected&&el.getClientRects().length&&!document.querySelector('dialog[open]'))el.focus({preventScroll:true});
  },[focus]);
  function restore(){
    if(dock?.hasMaximizedGroup())dock.exitMaximizedGroup();
    setFocus(undefined);
  }
  function toggle(target:'panels'|'canvas'){
    const map=find();
    if(!dock||!map||map.api.location.type!=='grid')return;
    if(focus===target){restore();return}
    remember();
    map.api.setActive();
    if(!map.api.isMaximized())dock.maximizeGroup(map);
    if(map.api.isMaximized())setFocus(target);
  }
  return {chrome,change,focus,restore,toggle};
}
