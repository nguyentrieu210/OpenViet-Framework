import {useEffect,useState} from 'react';
import {ToolIcon,type Glyph} from './ToolIcon';
import type {MapView} from './mapGeometry';

type View={view:MapView;bearing:number;pitch:number};
function same(a:View,b:View){
  return a.bearing===b.bearing&&a.pitch===b.pitch&&a.view.resolution===b.view.resolution&&
    a.view.center[0]===b.view.center[0]&&a.view.center[1]===b.view.center[1];
}
export function Navigation({current,restore,stable,zoom,locating,locate,grid,toggle,selected,focus}:{
  current:View;restore:(camera:View)=>void;stable:boolean;zoom:(n:number)=>void;
  locating:boolean;locate:()=>void;grid:boolean;toggle:()=>void;selected:boolean;focus:()=>void;
}){
  const [history,set]=useState<{rows:View[];i:number}>({rows:[],i:-1});
  const {view,bearing,pitch}=current;
  useEffect(()=>{
    if(!stable)return;
    const timer=setTimeout(()=>set(old=>{
      if(old.i>=0&&same(old.rows[old.i],current))return old;
      const rows=old.rows.slice(0,old.i+1).slice(-39);
      rows.push(current);return {rows,i:rows.length-1};
    }),220);
    return ()=>clearTimeout(timer);
  },[view.center[0],view.center[1],view.resolution,bearing,pitch,stable]);
  const go=(delta:number)=>{
    const i=history.i+delta;
    if(history.rows[i]){set({...history,i});restore(history.rows[i]);}
  };
  const button=(title:string,glyph:Glyph,run:()=>void,disabled=false,pressed?:boolean)=>
    <button type="button" title={title} aria-label={title} onClick={run} disabled={disabled}
      aria-pressed={pressed}><ToolIcon name={glyph}/></button>;
  return <div className="ovg-strip" role="group" aria-label="Góc nhìn bản đồ">
    {button('Phóng to','zoomIn',()=>zoom(.5))}
    {button('Thu nhỏ','zoomOut',()=>zoom(2))}
    {button('Góc nhìn trước','previous',()=>go(-1),!stable||history.i<1)}
    {button('Góc nhìn sau','next',()=>go(1),!stable||history.i+1>=history.rows.length)}
    {button('Đến đối tượng','selectionFit',focus,!selected)}
    {button('Lưới tọa độ','grid',toggle,false,grid)}
    {button('Nhập tọa độ','locate',locate,false,locating)}
  </div>;
}
