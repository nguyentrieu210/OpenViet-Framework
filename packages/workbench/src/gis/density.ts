import type {LayerState} from './useProject';
import type {XY} from './mapGeometry';
export type Density={mode:'cluster';radius:number;limit:number;minimum:number}|{mode:'heat';radius:number;intensity:number;weight:string};
const positive=(n:unknown,min:number,max:number):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
export function density(row:LayerState,value:unknown=row.ref?.display?.density):Density|undefined{
  if(!row.meta.readable||!row.meta.geometryType.endsWith('Point')||!value||typeof value!=='object')return;
  const d=value as Record<string,unknown>,r=d.radius;
  if(!positive(r,2,200)||!Number.isInteger(r))return;
  if(d.mode==='cluster'&&r>=10&&positive(d.limit,0,21)&&Number.isInteger(d.limit)&&
    positive(d.minimum,2,100)&&Number.isInteger(d.minimum))return {mode:d.mode,radius:r,minimum:d.minimum,limit:d.limit};
  if(d.mode==='heat'&&r<=80&&positive(d.intensity,.1,5)&&typeof d.weight==='string'&&
    (!d.weight||row.meta.fields.some(f=>f.id===d.weight&&/^(integer|float|number|decimal|double|real|numeric)$/.test(f.type))))
    return {mode:d.mode,radius:r,intensity:d.intensity,weight:d.weight};
}
export function weightOf(value:unknown){
  const n=typeof value==='string'&&/^[+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())?Number(value):value;
  return typeof n==='number'&&Number.isFinite(n)&&n>0?n:0;
}
export type Bubble={id:string;position:XY;count:number;limit:number};
type Point={ref:{layerId:string};style?:{density?:Density};shape:{points:XY[]}};
const mercator=([x,y]:XY):XY=>[(x+180)/360,(1-Math.asinh(Math.tan(y*Math.PI/180))/Math.PI)/2];
const geographic=([x,y]:XY):XY=>[360*x-180,Math.atan(Math.sinh((1-2*y)*Math.PI))*180/Math.PI];
// World coordinates stop groups jumping between cells on pan. No synthetic FID.
export function groupPoints<T extends Point>(items:T[],level:number){
  type Group={origin:XY;sum:XY;members:{item:T;index:number}[];limit:number;minimum:number};
  const bins=new Map<string,Group[]>(),all:Group[]=[];
  const width=512*2**level;
  for(const item of items){
    const d=item.style?.density;
    if(d?.mode!=='cluster'||level>d.limit)continue;
    const key=(x:number,y:number)=>JSON.stringify([item.ref.layerId,x,y]);
    const distance=d.radius/width;
    item.shape.points.forEach((p,index)=>{
      const [u,v]=mercator(p),x=Math.floor(u/distance),y=Math.floor(v/distance);
      let match:Group|undefined;
      for(let a=x-1;!match&&a<=x+1;a++)for(let b=y-1;!match&&b<=y+1;b++)
        match=bins.get(key(a,b))?.find(g=>Math.hypot(g.origin[0]-u,g.origin[1]-v)<=distance);
      if(!match){
        match={origin:[u,v],sum:[0,0],members:[],limit:d.limit,minimum:d.minimum};
        const id=key(x,y),bin=bins.get(id)??[];bin.push(match);bins.set(id,bin);all.push(match);
      }
      match.sum[0]+=u;match.sum[1]+=v;match.members.push({item,index});
    });
  }
  const bubbles:Bubble[]=[],hidden=new Map<T,Set<number>>();
  for(const group of all){
    const count=group.members.length;
    if(count<group.minimum)continue;
    bubbles.push({id:String(bubbles.length),count,position:geographic([group.sum[0]/count,group.sum[1]/count]),limit:group.limit});
    for(const {item,index} of group.members){
      const members=hidden.get(item)??new Set<number>();members.add(index);hidden.set(item,members);
    }
  }
  const visible:T[]=[];
  if(hidden.size)for(const item of items){
    const mask=hidden.get(item);
    if(!mask){visible.push(item);continue}
    const points=item.shape.points.filter((_,i)=>!mask.has(i));
    if(points.length)visible.push({...item,shape:{...item.shape,points},geometry:{type:'MultiPoint',coordinates:points}});
  }
  return {bubbles,visible:hidden.size?visible:items};
}
