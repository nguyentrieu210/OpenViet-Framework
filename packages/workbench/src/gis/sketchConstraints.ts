import {fast,fastPair,isPosition,project,unproject,type XY} from './mapGeometry';

export type Direction='parallel'|'perpendicular'|number;
export type Locks={
  frame?:AngleFrame;
  relativeX?:boolean;relativeY?:boolean;
  x?:number;y?:number;distance?:number;azimuth?:number;
  direction?:Direction;
  // Unit vector in the unrotated Web Mercator plane. No source geometry is retained.
  reference?:XY;
  picking?:boolean;
  repeat?:boolean;
};
export const constrained=(c:Locks)=>c.x!=null||c.y!=null||c.distance!=null||c.azimuth!=null||!!c.direction;
export const decimal=(raw:string)=>/^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$/.test(raw.trim())?Number(raw.replace(',','.')):NaN;
export function relativeXY(origin:XY,dx:number,dy:number):XY|null{
  if(!isPosition(origin)||!Number.isFinite(dx)||!Number.isFinite(dy))return null;
  const [x,y]=project(origin);
  const point=unproject(fast?[fast.offset(x,dx,1),fast.offset(y,dy,1)]:[x+dx,y+dy]);
  return isPosition(point)?point:null;
}
// Absolute axes stay in degrees. Independent deltas are plane offsets, not ground distance.
export function axisPoint(raw:XY,origin:XY|undefined,locks:Locks):XY|null{
  const {x,y}=locks;
  const dx=locks.relativeX&&x!=null,dy=locks.relativeY&&y!=null;
  const moved=dx||dy?origin&&isPosition(origin)&&relativeXY(origin,dx?x:0,dy?y:0):undefined;
  if((dx||dy)&&!moved)return null;
  const result:XY=[dx&&moved?moved[0]:x??raw[0],dy&&moved?moved[1]:y??raw[1]];
  return isPosition(result)?result:null;
}

export function validLock(key:'x'|'y'|'distance'|'azimuth',value:number,frame:AngleFrame='bearing'){
  if(!Number.isFinite(value))return false;
  switch(key){
    case 'distance':return value>0&&value<=20000000;
    case 'azimuth':return value>=(frame==='bearing'?0:-360)&&value<360;
    case 'x':return isPosition([value,0]);
    case 'y':return isPosition([0,value]);
  }
}

const radius=6371008.8,rad=Math.PI/180;
export function inverse([x,y]:XY,[u,v]:XY){
  if(fast){fast.inverse(x,y,u,v);const [distance,azimuth]=fastPair(fast);return {distance,azimuth}}
  const a=y*rad,b=v*rad,d=(u-x)*rad;
  const east=Math.cos(b)*Math.sin(d);
  const north=Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(d);
  const dot=Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(d);
  return {distance:Math.atan2(Math.hypot(east,north),dot)*radius,azimuth:(Math.atan2(east,north)/rad+360)%360};
}

// Spherical offsets are measured in metres, not in projected map units.
export function along([lon,lat]:XY,metres:number,azimuth:number):XY{
  if(fast){fast.along(lon,lat,metres,azimuth);return fastPair(fast)}
  const a=lat*rad,b=azimuth*rad,d=metres/radius;
  const end=Math.asin(Math.sin(a)*Math.cos(d)+Math.cos(a)*Math.sin(d)*Math.cos(b));
  const delta=Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(a),Math.cos(d)-Math.sin(a)*Math.sin(end));
  return [((lon+delta/rad+540)%360)-180,end/rad];
}

export function edgeDirection(a:XY,b:XY):XY|undefined{
  const [x,y]=project(a),[u,v]=project(b);
  const size=Math.hypot(u-x,v-y);
  if(!Number.isFinite(size)||size<1e-7)return;
  return [(u-x)/size,(v-y)/size];
}

function projectedOffset(origin:XY,target:XY,axis:XY,metres?:number):XY|null{
  const [x,y]=project(origin),[u,v]=project(target);
  const dot=(u-x)*axis[0]+(v-y)*axis[1];
  if(Math.abs(dot)<1e-7)return null;
  const point=(length:number)=>unproject(fast?[fast.offset(x,axis[0],length*Math.sign(dot)),fast.offset(y,axis[1],length*Math.sign(dot))]:[x+axis[0]*length*Math.sign(dot),y+axis[1]*length*Math.sign(dot)]);
  if(metres===undefined)return point(Math.abs(dot));
  // Solve along the straight projected ray so a locked length remains a ground distance.
  // Only use the local, monotonic part of that ray; never clamp at the map boundary.
  let lo=0,hi=metres/Math.cos(origin[1]*rad);
  while(hi<40075017&&inverse(origin,point(hi)).distance<metres)hi*=2;
  if(!Number.isFinite(hi)||hi>80150034)return null;
  for(let i=0;i<48;i++){
    const mid=(lo+hi)/2;
    if(inverse(origin,point(mid)).distance<metres)lo=mid;else hi=mid;
  }
  const result=point(hi);
  return Math.abs(inverse(origin,result).distance-metres)<1e-5?result:null;
}

export type AngleFrame='bearing'|'grid'|'relative';
export function gridReading(origin:XY,point:XY,prior?:XY){
  const [x,y]=project(origin),[u,v]=project(point);
  const previous=prior&&edgeDirection(prior,origin);
  const base=previous?Math.atan2(previous[1],previous[0]):0;
  return {distance:Math.hypot(u-x,v-y),azimuth:((Math.atan2(v-y,u-x)-base)/rad+540)%360-180};
}

export function gridEndpoint(origin:XY,metres:number,degrees:number,prior?:XY):XY{
  const previous=prior&&edgeDirection(prior,origin);
  if(prior&&!previous)return [NaN,NaN];
  const theta=degrees*rad+(previous?Math.atan2(previous[1],previous[0]):0);
  return relativeXY(origin,metres*Math.cos(theta),metres*Math.sin(theta))??[NaN,NaN];
}

// Like QgsCadUtils, a locked angle defines a line. The cursor chooses its side.
// Direct numeric entry uses gridEndpoint, which follows the entered direction.
function gridLock(raw:XY,origin:XY,prior:XY|undefined,locks:Locks):XY|null{
  const {direction,distance,azimuth,frame}=locks;
  const [x,y]=project(origin),[u,v]=project(raw);
  const dx=u-x,dy=v-y,len=Math.hypot(dx,dy);
  if(len<1e-7||frame==='relative'&&!prior)return null;
  let axis:XY;
  if(direction&&typeof direction!=='number'){
    const edge=locks.reference??(prior&&edgeDirection(prior,origin));
    if(!edge||azimuth!=null)return null;
    axis=direction==='parallel'?edge:[-edge[1],edge[0]];
  }else if(azimuth!=null||direction!=null){
    const edge=frame==='relative'&&prior?edgeDirection(prior,origin):undefined;
    if(frame==='relative'&&!edge)return null;
    const base=edge?Math.atan2(edge[1],edge[0]):0;
    let angle:number;
    if(azimuth!=null){
      if(direction!=null)return null;
      angle=azimuth*rad+base;
    }else{
      if(typeof direction!=='number'||!Number.isFinite(direction)||direction<=0||direction>180)return null;
      const step=direction*rad;
      angle=Math.round((Math.atan2(dy,dx)-base)/step)*step+base;
    }
    axis=[Math.cos(angle),Math.sin(angle)];
  }else axis=[dx/len,dy/len];
  const dot=dx*axis[0]+dy*axis[1];
  if(Math.abs(dot)<1e-7)return null;
  const scalar=distance==null?dot:Math.sign(dot)*distance;
  return relativeXY(origin,axis[0]*scalar,axis[1]*scalar);
}

// Legacy ORTHO compares the local east/north components, independent of the camera.
// Explicit dimension locks, typed coordinates and existing snap targets take priority.
export function orthoPoint(raw:XY,origin?:XY):XY{
  if(!origin||!isPosition(raw)||!isPosition(origin))return raw;
  const east=Math.abs(raw[0]-origin[0])*Math.cos(origin[1]*rad);
  return east>=Math.abs(raw[1]-origin[1])?[raw[0],origin[1]]:[origin[0],raw[1]];
}

export function constrain(raw:XY,locks:Locks,origin?:XY,prior?:XY):XY|null{
  if(!isPosition(raw))return null;
  const {x,y,distance,azimuth,direction}=locks;
  for(const key of ['distance','azimuth'] as const){
    const value=locks[key];
    if(value!=null&&!validLock(key,value,locks.frame))return null;
  }
  if(x!=null||y!=null){
    if(distance!=null||azimuth!=null||direction)return null;
    return axisPoint(raw,origin,locks);
  }
  if(!constrained(locks))return raw;
  if(!origin||!isPosition(origin))return null;
  if(locks.frame&&locks.frame!=='bearing')return gridLock(raw,origin,prior,locks);
  let result:XY|null;
  if(direction&&typeof direction!=='number'){
    if(azimuth!=null)return null;
    const axis=locks.reference??(prior&&edgeDirection(prior,origin));
    if(!axis)return null;
    result=projectedOffset(origin,raw,direction==='parallel'?axis:[-axis[1],axis[0]],distance);
  }else{
    const free=inverse(origin,raw);
    if(free.distance<1e-7&&(distance==null||azimuth==null))return null;
    let angle=azimuth??free.azimuth;
    if(direction){
      if(azimuth!=null||!Number.isFinite(direction)||direction<=0||direction>180)return null;
      angle=direction*Math.round(angle/direction);
    }
    result=along(origin,distance??free.distance,angle);
  }
  return isPosition(result)?result:null;
}
