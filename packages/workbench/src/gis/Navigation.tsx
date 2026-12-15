import {useMapCommands,type GisAction} from './commands';
import {useEffect,useState} from 'react';
import {ToolIcon,type Glyph} from './ToolIcon';
import type {MapView} from './mapGeometry';

type View={view:MapView;magnitude:number;bearing:number;pitch:number};
function same(a:View,b:View){
  return a.magnitude===b.magnitude&&a.bearing===b.bearing&&a.pitch===b.pitch&&a.view.resolution===b.view.resolution&&
    a.view.center[0]===b.view.center[0]&&a.view.center[1]===b.view.center[1];
}
type History={rows:View[];i:number};
function include(old:History,current:View){
  if(old.i>=0&&same(old.rows[old.i],current))return old;
  const rows=old.rows.slice(0,old.i+1).slice(-39);
  rows.push(current);
  return {rows,i:rows.length-1};
}
export function Navigation({current,restore,stable,zoom,locating,locate,grid,toggle,selected,focus}:{
  current:View;restore:(camera:View)=>void;stable:boolean;zoom:(n:number)=>void;
  locating:boolean;locate:()=>void;grid:boolean;toggle:()=>void;selected:boolean;focus:()=>void;
}){
  const [history,set]=useState<History>({rows:[],i:-1});
  const {view,bearing,pitch}=current;
  useEffect(()=>{
    if(!stable)return;
    const timer=setTimeout(()=>set(old=>include(old,current)),220);
    return ()=>clearTimeout(timer);
  },[view.center[0],view.center[1],view.resolution,bearing,pitch,current.magnitude,stable]);
  // Keep wheel and pan coalescing, but make navigation commands see a
  // pending viewpoint immediately, even within the 220 ms debounce window.
  const effective=stable?include(history,current):history;
  const step=(factor:number)=>{
    if(stable)set(effective);
    zoom(factor);
  };
  const go=(delta:number)=>{
    const i=effective.i+delta;
    if(effective.rows[i]){set({...effective,i});restore(effective.rows[i]);}
  };
  const actions:(GisAction & {glyph:Glyph;pressed?:boolean})[]=[
    {id:'map.zoom_in',title:'Phóng to',glyph:'zoomIn',run:()=>step(.5)},
    {id:'map.zoom_out',title:'Thu nhỏ',glyph:'zoomOut',run:()=>step(2)},
    {id:'map.previous',title:'Góc nhìn trước',glyph:'previous',run:()=>go(-1),off:!stable||effective.i<1},
    {id:'map.next',title:'Góc nhìn sau',glyph:'next',run:()=>go(1),off:!stable||effective.i+1>=effective.rows.length},
    {id:'map.zoom_selection',title:'Đến đối tượng',glyph:'selectionFit',run:focus,off:!selected},
    {id:'map.grid',title:'Lưới tọa độ',glyph:'grid',run:toggle,pressed:grid},
    {id:'map.locate',title:'Nhập tọa độ',glyph:'locate',run:locate,pressed:locating},
  ];
  const keys=useMapCommands('gis.navigation',actions);
  return <div className="ovg-strip" role="group" aria-label="Góc nhìn bản đồ">
    {actions.map(({id,title,glyph,run,off,pressed})=>
      <button key={id} data-command={'gis:'+id} type="button" title={keys?.[id]?title+' · '+keys[id]:title} aria-label={title}
        onClick={run} disabled={off} aria-pressed={pressed}><ToolIcon name={glyph}/></button>)}
  </div>;
}
