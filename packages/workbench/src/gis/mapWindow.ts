import type {WindowBounds,GisLayer} from './api';
import {fromScreen,mapPlane,type XY,type MapSize,type MapView} from './mapGeometry';

export function canWindow(meta:GisLayer){
  const n=meta.featureCount;
  return meta.windowSource===true&&meta.readable&&meta.processable&&n!=null&&n>1000&&n<=50000;
}

export function visibleBounds(view:MapView,size:MapSize,bearing:number,pitch:number):WindowBounds|null{
  const {width:w,height:h}=size;
  if(!(w>0&&h>0&&view.resolution>0))return null;
  const plane=mapPlane(size,bearing,pitch);
  const corners:XY[]=[[0,0],[w,0],[w,h],[0,h]];
  const points=corners.map(p=>fromScreen(plane.ground(p),view,size));
  const x=points.map(p=>p[0]),y=points.map(p=>p[1]);
  const max=85.0511287798066;
  const west=Math.max(-180,Math.min(...x)),east=Math.min(180,Math.max(...x));
  const south=Math.max(-max,Math.min(...y)),north=Math.min(max,Math.max(...y));
  return west<east&&south<north?[west,south,east,north]:null;
}

export function mergeFeatures<T extends {id:string}>(current:T[],rows:T[]){
  if(!current.length)return rows;
  const ids=new Set(current.map(f=>f.id));
  return current.concat(rows.filter(r=>!ids.has(r.id)));
}
