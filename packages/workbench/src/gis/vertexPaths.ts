import type {GisGeometry} from './api';
import {isPosition,readShape,type XY} from './mapGeometry';
import {inside,simpleRegion,touches} from './mapSelection';

export type VertexPath={points:XY[];part:number;ring:number;closed:boolean;isolated:boolean;openRing?:boolean};

export function pathsOf(geometry:GisGeometry):VertexPath[]{
  const shape=readShape(geometry);
  if(!shape)return [];
  if(shape.points.length)return [{points:shape.points,part:0,ring:0,closed:false,isolated:true}];
  if(shape.lines.length)return shape.lines.map((points,part)=>({points,part,ring:0,closed:false,isolated:false}));
  return shape.polygons.flatMap((polygon,part)=>polygon.map((points,ring)=>({
    points,part,ring,closed:true,isolated:false,
  })));
}

export function neighbours(path:VertexPath,i:number){
  const {points,isolated,closed}=path;
  const end=points.length-(closed&&!path.openRing?2:1);
  if(isolated||i<0||i>end)return {};
  return {previous:points[i===0&&closed?end:i-1],next:points[i===end&&closed?0:i+1]};
}

const same=(a:XY,b:XY)=>a[0]===b[0]&&a[1]===b[1];
const inArea=(p:XY,rings:XY[][])=>inside(p,rings[0])&&!rings.slice(1).some(r=>inside(p,r));

// A single changed ring cannot cross a sibling border or change which holes
// belong to its outer boundary. The server still validates the whole feature.
function validateRing(parts:XY[][][],part:number,index:number){
  const polygon=parts[part],ring=polygon[index];
  const size=parts.reduce((n,p)=>n+p.reduce((m,r)=>m+r.length,0),0);
  if(ring.length>4097||ring.length*(size-ring.length)>3_000_000)
    throw Error('Quá nhiều cạnh để kiểm tra vòng trên thiết bị.');
  if(!simpleRegion(ring.slice(0,-1),4096,0))throw Error('Vòng tự cắt, trùng đỉnh hoặc không có diện tích.');
  for(const rings of parts){
    for(const other of rings){
      if(other===ring)continue;
      for(let a=1;a<ring.length;a++)for(let b=1;b<other.length;b++)
        if(touches(ring[a-1],ring[a],other[b-1],other[b]))throw Error('Đỉnh mới làm các đường biên chạm hoặc cắt nhau.');
      if(rings!==polygon)continue;
      if(!index||other===polygon[0]){
        const hole=index?ring:other;
        if(!inside(hole[0],polygon[0]))throw Error('Vòng trong phải nằm bên trong vùng.');
      }else if(inside(ring[0],other)||inside(other[0],ring))throw Error('Hai vòng trong chồng nhau.');
    }
    if(rings!==polygon&&(inArea(rings[0][0],polygon)||inArea(polygon[0][0],rings)))
      throw Error('Hai phần của vùng bị chồng nhau.');
  }
}

export function moveXY(geometry:GisGeometry,pathIndex:number,i:number,p:XY):GisGeometry{
  const paths=pathsOf(geometry),path=paths[pathIndex];
  if(!Number.isInteger(pathIndex)||!path||!Number.isInteger(i)||i<0||i>=path.points.length-Number(path.closed)||!isPosition(p)||p.length!==2)
    throw Error('Đỉnh hoặc tọa độ không hợp lệ.');
  if(paths.some(row=>row.points.some(v=>v.length!==2)))throw Error('Chỉ sửa tọa độ XY.');
  if(same(path.points[i],p))throw Error('Tọa độ chưa thay đổi.');
  const next=path.points.slice();
  next[i]=p;
  if(path.closed&&i===0)next[next.length-1]=p;
  if(!path.isolated&&[next[i-1],next[i+1]].some(v=>v&&same(v,p)))throw Error('Trùng đỉnh liền kề.');
  const shape=readShape(geometry)!;
  if(path.closed){
    const parts=shape.polygons.slice();
    parts[path.part]=parts[path.part].slice();
    parts[path.part][path.ring]=next;
    validateRing(parts,path.part,path.ring);
    return {...geometry,coordinates:geometry.type==='Polygon'?parts[0]:parts};
  }
  if(path.isolated)return {...geometry,coordinates:geometry.type==='Point'?p:next};
  const lines=shape.lines.slice();
  lines[path.part]=next;
  return {...geometry,coordinates:geometry.type==='LineString'?next:lines};
}
