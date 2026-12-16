import type {XY} from './mapGeometry';

// Ownership transfers to the worker. Never detach the map's own coordinates.
export function packPath(path:XY[]){
  const packet=new ArrayBuffer(1+path.length*16);
  const view=new DataView(packet);
  view.setUint8(0,1);
  for(let i=0;i<path.length;i++){
    view.setFloat64(1+i*16,path[i][0],true);
    view.setFloat64(9+i*16,path[i][1],true);
  }
  return packet;
}
