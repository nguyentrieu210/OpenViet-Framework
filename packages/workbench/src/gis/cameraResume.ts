import type {MapTool} from './GisMap';
import type {XY} from './mapGeometry';

const tools:MapTool[]=['select','pan','zoomBox','rect','poly','identify','distance','area'];
const within=(n:unknown,a:number,b:number):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=a&&n<=b;
export type Resume={center:XY;resolution:number;bearing:number;pitch:number;magnitude:number;locked?:number;tool:MapTool;grid:boolean};

export function readResume(raw:string|null):Resume|undefined{
  try{
    const v=JSON.parse(raw??'null');
    if(!Array.isArray(v?.center)||v.center.length!==2||!within(v.center[0],-180,180)||!within(v.center[1],-85.05112878,85.05112878)||
       !within(v.resolution,.005,500000)||!within(v.bearing,-360,360)||!within(v.pitch,0,60)||
       !within(v.magnitude,.1,10)||!tools.includes(v.tool)||typeof v.grid!=='boolean')return;
    return {center:v.center,resolution:v.resolution,bearing:v.bearing,pitch:v.pitch,magnitude:v.magnitude,
      locked:within(v.locked,.001,2e10)?v.locked:undefined,tool:v.tool,grid:v.grid};
  }catch{return}
}
