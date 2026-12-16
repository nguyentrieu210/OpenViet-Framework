import type {GisFeature,GisGeometry,GisLayer,ShapeOperation} from './api';
import {readShape,type XY,type DrawKind} from './mapGeometry';
import {inside,simpleRegion,touches} from './mapSelection';

export const captions={
  split:'Chia đối tượng',merge:'Ghép đối tượng',hole:'Vẽ vòng trong',fill:'Xóa vòng trong',
  append:'Thêm phần',detach:'Xóa phần',delete:'Xóa tập chọn',topology:'Kiểm tra cấu trúc hình học'
};
export type Mode=keyof typeof captions;
export type Work={kind:Mode;layer:GisLayer;rows:GisFeature[];sketch?:GisGeometry};
export function pencil(kind:Mode,type:string):DrawKind|null{
  return kind==='split'?'LineString':kind==='hole'?'Polygon':
    kind==='append'?type.slice(5) as DrawKind:null;
}
export function enabled(kind:Mode,l:GisLayer,rows:GisFeature[]){
  if(!l.readable||!l.processable||l.nativeCrs!==4326)return false;
  if(kind==='topology')return true;
  const n=rows.length;
  if(kind==='delete')return l.canDelete&&n>0&&n<=2000;
  if(!l.canGeometry||!n||n>16||rows.some(f=>!f.geometry||f.geometry.type!==l.geometryType))return false;
  const type=l.geometryType;
  if(kind==='split'||kind==='merge')return (type==='Polygon'||type==='LineString')&&
    (kind==='split'?n===1&&l.canCreate:n>=2&&l.canDelete);
  if(n!==1)return false;
  const parts=rows[0].geometry?.coordinates;
  if(!Array.isArray(parts))return false;
  if(kind==='hole'||kind==='fill')return type==='Polygon'&&(kind==='hole'||parts.length>1);
  return ['MultiPoint','MultiLineString','MultiPolygon'].includes(type)&&(kind==='append'||parts.length>1);
}

function checked(g:GisGeometry,type:string){
  const shape=readShape(g);
  if(!shape||g.type!==type)throw Error('Kết quả không đúng kiểu hình của lớp.');
  for(const path of [shape.points,...shape.lines,...shape.polygons.flat()])
    if(path.some(p=>p.length!==2))throw Error('Chỉ hỗ trợ hình XY, không bỏ cao độ hoặc giá trị M.');
  return g;
}
function insertHole(rings:XY[][],hole:XY[]){
  const n=hole.length;
  if(!simpleRegion(hole.slice(0,-1),4096,0))throw Error('Vòng trong tự cắt hoặc quá phức tạp.');
  if(rings.reduce((total,r)=>total+r.length,0)*n>3_000_000)throw Error('Quá nhiều cạnh để kiểm tra vòng trong.');
  for(const [index,border] of rings.entries()){
    if(index===0?!inside(hole[0],border):inside(hole[0],border)||inside(border[0],hole))
      throw Error('Vòng mới phải nằm trong vùng và ngoài các lỗ hiện có.');
    for(let i=1;i<n;i++)for(let j=1;j<border.length;j++)
      if(touches(hole[i-1],hole[i],border[j-1],border[j]))throw Error('Vòng mới chạm hoặc cắt biên đã có.');
  }
  return [...rings,hole];
}
export function planShapes(work:Work,remote:GisGeometry[],index:number):ShapeOperation[]{
  const {kind,layer,rows,sketch}=work;
  if(kind==='topology'||!enabled(kind,layer,rows))throw Error('Tập chọn hoặc quyền sửa không còn phù hợp.');
  const drop=(r:GisFeature):ShapeOperation=>({kind:'delete',id:r.id});
  if(kind==='delete')return rows.map(drop);
  const type=layer.geometryType;
  for(const r of rows)checked(r.geometry!,type);
  const update=(r:GisFeature,geometry:GisGeometry):ShapeOperation=>({kind:'update',id:r.id,geometry:checked(geometry,type)});
  const first=rows[0];
  if(kind==='split'){
    if(remote.length<2||remote.length>16||!remote[index])throw Error('Cần từ 2 đến 16 phần.');
    return remote.map((g,i)=>i===index?update(first,g):{
      kind:'create',id:crypto.randomUUID(),geometry:checked(g,type),properties:{...first.properties}});
  }
  if(kind==='merge'){
    if(remote.length!==1||!rows[index])throw Error('Cần một hình liền và một đối tượng giữ lại.');
    return [update(rows[index],remote[0]),...rows.filter((_,i)=>i!==index).map(drop)];
  }
  if(remote.length===1){
    // Only use the worker result after the same dimension and strict ring checks.
    if(kind==='hole')insertHole(first.geometry!.coordinates as XY[][],(checked(sketch!,'Polygon').coordinates as XY[][])[0]);
    if(kind==='append')checked(sketch!,pencil(kind,type)!);
    return [update(first,remote[0])];
  }
  const parts=first.geometry!.coordinates as unknown[];
  let coordinates:unknown[];
  if(kind==='hole'||kind==='append'){
    const drawn=checked(sketch!,pencil(kind,type)!);
    coordinates=kind==='hole'?insertHole(parts as XY[][],(drawn.coordinates as XY[][])[0]):[...parts,drawn.coordinates];
  }else{
    if(!Number.isInteger(index)||index<(kind==='fill'?1:0)||index>=parts.length)throw Error('Chọn phần cần gỡ.');
    coordinates=parts.filter((_,i)=>i!==index);
  }
  return [update(first,{type,coordinates})];
}
