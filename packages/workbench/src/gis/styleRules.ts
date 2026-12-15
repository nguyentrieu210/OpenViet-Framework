import {formula,type Formula} from './expressions';
import type {LayerState} from './useProject';

export type SymbolRule={title:string;when:string;color:string;outline:string;size:number;opacity:number};
export type Overrides={color?:string;size?:string;opacity?:string};
export type Renderer={rules:SymbolRule[];data:Overrides};
export type Paint={color:string;outline?:string;opacity:number;radius:number;width:number};
type Props=Record<string,unknown>;
export const swatch=(s:unknown):s is string=>typeof s==='string'&&/^#[a-f\d]{6}$/i.test(s);
const source=(s:unknown)=>typeof s==='string'&&!!s.trim()&&s.length<=500;
const between=(n:unknown,lo:number,hi:number):n is number=>typeof n==='number'&&n>=lo&&n<=hi;
export function renderer(row:LayerState):Renderer|undefined{
  const value=row.meta.readable&&row.ref?.display?.symbols as Renderer|undefined;
  if(!value||!Array.isArray(value.rules)||value.rules.length>12||!value.data||typeof value.data!=='object')return;
  const point=row.meta.geometryType.endsWith('Point');
  if(!value.rules.every(r=>r&&source(r.title)&&r.title.length<=60&&source(r.when)&&swatch(r.color)&&swatch(r.outline)&&
    between(r.size,point?2:1,point?20:12)&&between(r.opacity,0,1)))return;
  if(!Object.entries(value.data).every(([k,v])=>['size','color','opacity'].includes(k)&&source(v)))return;
  return value;
}
export function caption(row:LayerState){
  const text=row.ref?.display?.labelExpression;
  if(!row.meta.readable||row.ref?.display?.labelHidden===true||typeof text!=='string'||!text.trim())return;
  try{
    const value=formula(text,row.meta.fields.map(f=>f.id),false);
    return (props:Props)=>{
      try{return String(value(props)??'').slice(0,96)}catch{return ''}
    };
  }catch{return ()=>''}
}
export function rulePlan(row:LayerState,spec:Renderer){
  const fields=row.meta.fields.map(f=>f.id);
  const conditions=spec.rules.map(r=>formula(r.when,fields,false));
  const props=Object.entries(spec.data).map(([key,s])=>[key,formula(s,fields,false)] as [string,Formula]);
  const point=row.meta.geometryType.endsWith('Point'),base=row.ref?.style;
  function match(values:Props){
    return conditions.findIndex(fn=>{
      const result=fn(values);
      if(result!==null&&typeof result!=='boolean')throw Error('Điều kiện cần trả về đúng hoặc sai.');
      return result===true;
    });
  }
  function paint(values:Props,fallback:string){
    const rule=spec.rules[match(values)];
    const paint:Paint={color:rule?.color??fallback,opacity:rule?.opacity??base?.opacity??1,outline:rule?.outline,
      width:!point&&rule?rule.size:base?.width??2,radius:point&&rule?rule.size:base?.radius??5};
    for(const [key,fn] of props){
      const v=fn(values);
      if(v===null)continue;
      if(key==='color'&&swatch(v))paint.color=v;
      else if(key==='size'&&between(v,point?2:1,point?20:12))paint[point?'radius':'width']=v;
      else if(key==='opacity'&&between(v,0,1))paint.opacity=v;
      else throw Error('Kết quả ký hiệu nằm ngoài giới hạn.');
    }
    return paint;
  }
  return {match,paint};
}
export function paintFor(row:LayerState){
  const spec=renderer(row);
  if(!spec)return;
  try{
    const plan=rulePlan(row,spec);
    return (values:Props,color:string)=>{try{return plan.paint(values,color)}catch{return undefined}};
  }catch{return}
}
export function counts(row:LayerState,spec:Renderer){
  const legend=spec.rules.map(r=>({name:r.title,count:0,color:r.color}));
  legend.push({name:'Mặc định',color:row.color,count:0});
  try{
    const plan=rulePlan(row,spec);
    for(const f of row.features){
      let at=-1;
      try{plan.paint(f.properties,row.color);at=plan.match(f.properties)}catch{}
      legend.at(at)!.count++;
    }
    return legend;
  }catch{return []}
}
