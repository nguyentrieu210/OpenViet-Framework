import type {GisGeometry} from './api';
import {readShape,type XY,type DrawKind,type MapSize,finishDraft} from './mapGeometry';
import {simpleRegion} from './mapSelection';
import {bearingText,polygonReading} from './mapMeasure';
import {original,useMetric,type Measuring} from './MeasureOptions';
import './drawing.css';

const coord=([x,y]:XY)=>x.toFixed(6)+'°, '+y.toFixed(6)+'°';
export function geometryText(geometry:GisGeometry|null,metric:Measuring=original){
  const shape=readShape(geometry);
  if(!shape)return '';
  if(shape.points.length)return shape.points.length===1?coord(shape.points[0]):shape.points.length+' điểm';
  if(shape.lines.length){
    const parts=shape.lines.map(line=>metric.path(line,false));
    const error=parts.find(v=>!Number.isFinite(v.metres));
    if(error)return error.warning??'Không đo được';
    return 'Dài ≈ '+metric.distance(parts.reduce((sum,v)=>sum+v.metres,0))+(parts[0].warning?' · '+parts[0].warning:'');
  }
  const value=polygonReading(shape.polygons,metric);
  if(!Number.isFinite(value.metres))return value.warning??'Không đo được';
  return 'Diện tích ≈ '+metric.area(value.squareMetres)+' · Chu vi ≈ '+metric.distance(value.metres)+(value.warning?' · '+value.warning:'');
}

export function validSketch(kind:DrawKind,vertices:XY[]){
  const geometry=finishDraft({kind,vertices});
  if(!geometry||kind!=='Polygon')return geometry;
  const ring=(geometry.coordinates as XY[][])[0].slice(0,-1);
  return simpleRegion(ring,Infinity,0)?geometry:null;
}
type Props={kind:DrawKind;vertices:XY[];anchor:number;pointer?:XY;screen:(p:XY)=>XY;size:MapSize};
export function LiveMeasurements({kind,vertices,anchor,pointer,screen,size}:Props){
  const metric=useMetric();
  const start=vertices[anchor],polygon=kind==='Polygon';
  const point=kind==='Point';
  const before=start&&screen(start);
  const next=pointer&&screen(pointer);
  const preview=pointer&&next&&(!before||Math.hypot(before[0]-next[0],before[1]-next[1])>4)?pointer:null;
  const path=!preview?vertices:point?[preview]:[...vertices.slice(0,anchor+1),preview,...vertices.slice(anchor+1)];
  if(!path.length)return null;
  const pixels=path.map(screen);
  const boxes:number[][]=[];
  const tags:React.ReactNode[]=[];
  function add(key:string,x:number,y:number,text:string,primary=false){
    const w=Math.ceil(text.length*6.9+20),h=22;
    if(primary){
      x=Math.max(w/2+5,Math.min(size.width-w/2-5,x));
      y=Math.max(h/2+6,Math.min(size.height-h/2-86,y));
    }
    if(x<w/2||y<h/2||x+w/2>size.width||y+h/2>size.height-68||
      boxes.some(([a,b,c])=>Math.abs(a-x)<(c+w)/2+5&&Math.abs(b-y)<h+4))return;
    boxes.push([x,y,w]);
    tags.push(<g key={key} transform={'translate('+x+' '+y+')'} data-primary={primary}>
      <rect x={-w/2} y={-h/2} width={w} height={h} rx={5}/>
      <text textAnchor="middle" y={4}>{text}</text>
    </g>);
  }
  const [x,y]=pixels[preview?anchor+1:Math.max(0,anchor)]??pixels[0];
  if(point)add('point',x,y-26,coord(path[0]),true);
  else if(path.length>1){
    const closed=polygon&&path.length>=3;
    const value=metric.path(path,closed);
    if(!Number.isFinite(value.metres))return null;
    const valid=!closed||!!validSketch(kind,path);
    const mid=pixels.reduce(([a,b],[u,v])=>[a+u/path.length,b+v/path.length],[0,0] as XY);
    if(closed)add('area',mid[0],mid[1],valid?(preview?'Dự kiến ≈ ':'≈ ')+metric.area(value.squareMetres):'Kiểm tra đường bao',true);
    if(preview&&start){
      const edge=metric.path([start,preview],false);
      const direction=bearingText(edge.azimuth);
      add('next',x,y-30,'+ '+metric.distance(edge.metres)+(direction?' · '+direction:''),true);
    }
    if(!polygon)add('total',x,y+28,'Dài ≈ '+metric.distance(value.metres),true);
    for(let i=1;i<path.length+Number(closed)&&boxes.length<32;i++){
      const j=i%path.length;
      if(preview&&i===anchor+1)continue;
      const [a,b]=pixels[i-1],[c,d]=pixels[j];
      if(Math.hypot(c-a,d-b)<88)continue;
      add('edge'+i,(a+c)/2,(b+d)/2-12,metric.distance(metric.path([path[i-1],path[j]],false).metres));
    }
  }
  return <g pointerEvents="none" className="ovg-measure-tags" aria-hidden="true">{tags}</g>;
}
