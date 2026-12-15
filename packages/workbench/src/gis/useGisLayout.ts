import {useEffect,useState,useRef,useLayoutEffect} from 'react';
import type {DockviewApi} from 'dockview-react';
import {useDockEdges} from './useDockEdges';
import {panelKey} from '../registries';
import {chromeOptions,type Chrome} from './layoutProfiles';

export function useGisLayout(dock:DockviewApi|undefined,scope?:string){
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
    const canvas=center.element.querySelector<SVGSVGElement>('[data-testid="gis-map-canvas"]');
    (canvas?.getClientRects().length?canvas:center.element).focus({preventScroll:true});
    return ()=>{for(const group of muted)group.element.inert=false};
  },[dock,focus]);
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
