import {useEffect,useState} from 'react';
import {ToolIcon,type Glyph} from './ToolIcon';
import type {MapView} from './mapGeometry';

type View={view:MapView;bearing:number;pitch:number};
function same(a:View,b:View){
  return a.bearing===b.bearing&&a.pitch===b.pitch&&a.view.resolution===b.view.resolution&&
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
  },[view.center[0],view.center[1],view.resolution,bearing,pitch,stable]);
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
  const button=(title:string,glyph:Glyph,run:()=>void,disabled=false,pressed?:boolean)=>
    <button type="button" title={title} aria-label={title} onClick={run} disabled={disabled}
      aria-pressed={pressed}><ToolIcon name={glyph}/></button>;
  return <div className="ovg-strip" role="group" aria-label="Góc nhìn bản đồ">
    {button('Phóng to','zoomIn',()=>step(.5))}
    {button('Thu nhỏ','zoomOut',()=>step(2))}
    {button('Góc nhìn trước','previous',()=>go(-1),!stable||effective.i<1)}
    {button('Góc nhìn sau','next',()=>go(1),!stable||effective.i+1>=effective.rows.length)}
    {button('Đến đối tượng','selectionFit',focus,!selected)}
    {button('Lưới tọa độ','grid',toggle,false,grid)}
    {button('Nhập tọa độ','locate',locate,false,locating)}
  </div>;
}
