import {useEffect,useState} from 'react';
import type {DockviewApi} from 'dockview-react';
import {panelKey} from '../registries';
import {chromeOptions,type Chrome} from './layoutProfiles';

export function useGisLayout(dock:DockviewApi|undefined,scope?:string){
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
  function restore(){
    if(dock?.hasMaximizedGroup())dock.exitMaximizedGroup();
    setFocus(undefined);
  }
  function toggle(target:'panels'|'canvas'){
    const map=find();
    if(!dock||!map||map.api.location.type!=='grid')return;
    if(focus===target){restore();return}
    map.api.setActive();
    if(!map.api.isMaximized())dock.maximizeGroup(map);
    if(map.api.isMaximized())setFocus(target);
  }
  return {chrome,change,focus,restore,toggle};
}
