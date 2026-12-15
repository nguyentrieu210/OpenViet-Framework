import type {MapView} from './mapGeometry';

// Map coordinates use spherical Mercator. cos(latitude) = sech(y / R).
// The denominator is nominal at 96 CSS dpi; the distance bar always uses
// the actual metres per screen pixel, including during magnification.
export function scaleAt(view:MapView){
  return view.resolution*96/.0254/Math.cosh(view.center[1]/6378137);
}
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max));
export function displayScale(input:MapView,factor:number,lock?:number){
  if(lock===undefined)return {view:input,magnitude:factor,denominator:scaleAt(input)*factor};
  const base=lock/scaleAt({...input,resolution:1});
  const resolution=clamp(input.resolution,Math.max(.005,base/10),Math.min(500000,base/.1));
  const view=resolution===input.resolution?input:{...input,resolution};
  const magnitude=clamp(base/resolution,.1,10);
  return {view,magnitude,denominator:scaleAt(view)*magnitude};
}

export function magnify(view:MapView,current:number,percent:number){
  if(!Number.isFinite(percent)||percent<=0)return {view,magnitude:current};
  const base=view.resolution*current;
  const resolution=clamp(base/clamp(percent/100,.1,10),.005,500000);
  return {view:{...view,resolution},magnitude:base/resolution};
}
