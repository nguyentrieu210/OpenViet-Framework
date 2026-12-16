import type {LayerState} from './useProject';
import type {XY} from './mapGeometry';
import type {formula} from './expressions';

export type Band={min:number;max:number;field:string;expression:string;size:number;color:string};
export type RevisionLabels={layer:string;source:string;schema:string;revision:string;items:Adjustment[]};
export type Adjustment={id:string;hidden?:boolean;position?:XY;rotation?:number;callout?:boolean;text?:string};
export type Caption={text:string;color?:string;size?:number;rotation?:number;position?:XY;callout?:boolean};
export type LabelPlan=(id:string,properties:Record<string,unknown>,base:string)=>(zoom:number)=>Caption|undefined;
const range=(n:unknown,min:number,max:number):n is number=>typeof n==='number'&&n>=min&&n<=max;

export function bands(raw:unknown,fields?:string[],parse?:typeof formula):Band[]{
  if(raw===undefined)return [];
  if(!Array.isArray(raw)||raw.length>8)throw Error('Tối đa 8 dải zoom.');
  const sorted:Band[]=raw.map(r=>{
    if(!r||typeof r!=='object'||!range(r.min,0,24)||!range(r.max,0,24)||r.min>=r.max)
      throw Error('Zoom từ 0 đến 24, mốc đầu phải nhỏ hơn mốc cuối.');
    if(!Number.isInteger(r.size)||!range(r.size,8,32)||typeof r.color!=='string'||!/^#[a-f0-9]{6}$/i.test(r.color))
      throw Error('Cỡ chữ từ 8 đến 32 px và màu dạng #RRGGBB.');
    if(typeof r.field!=='string'||typeof r.expression!=='string'||r.field.length>128||r.expression.length>500||
      (r.field?r.expression!=='' : !r.expression.trim()))throw Error('Chọn trường hoặc nhập biểu thức cho từng dải.');
    if(r.field&&fields&&!fields.includes(r.field))throw Error('Trường nhãn không còn trong lớp.');
    if(r.expression)parse?.(r.expression,fields,false);
    return {min:r.min,max:r.max,field:r.field,expression:r.expression,size:r.size,color:r.color};
  });
  sorted.sort((a,b)=>a.min-b.min);
  if(sorted.some((r,i)=>i>0&&r.min<sorted[i-1].max))throw Error('Các dải zoom đang chồng lấn.');
  return sorted;
}
export function atScale(list:Band[],zoom:number){
  return list.find(b=>zoom>=b.min&&(zoom<b.max||b.max===24&&zoom===24));
}
export function validPosition(p:unknown):p is XY{
  return Array.isArray(p)&&p.length===2&&range(p[0],-180,180)&&range(p[1],-90,90);
}
export function bind(row:LayerState,items:Adjustment[]):RevisionLabels{
  const {sourceId,schemaRevision,contentRevision}=row.meta;
  return {layer:row.meta.id,source:sourceId,schema:schemaRevision,revision:contentRevision,items};
}
export function adjustments(row:LayerState):Adjustment[]|undefined{
  const v=row.ref?.display?.labelOverrides as RevisionLabels|undefined;
  if(v===undefined)return [];
  const m=row.meta;
  if(!m.readable||!v||v.layer!==m.id||v.source!==m.sourceId||v.schema!==m.schemaRevision||v.revision!==m.contentRevision||
    !Array.isArray(v.items)||v.items.length>500)return;
  const ids=new Set<string>();
  for(const item of v.items){
    if(!item||typeof item.id!=='string'||!item.id||item.id.length>600||ids.has(item.id)||
      item.text!==undefined&&(typeof item.text!=='string'||item.text.length>150)||
      item.position!==undefined&&!validPosition(item.position)||
      item.rotation!==undefined&&!range(item.rotation,-180,180)||
      item.hidden!==undefined&&typeof item.hidden!=='boolean'||item.callout!==undefined&&typeof item.callout!=='boolean')return;
    ids.add(item.id);
  }
  return v.items;
}
// PostgreSQL jsonb emits a space after separators. Exclude punctuation in quoted strings.
export function displayBytes(display:Record<string,unknown>){
  const json=JSON.stringify(display);
  const structural=json.replace(/"(?:[^"\\]|\\.)*"/g,'');
  return new TextEncoder().encode(json).length+(structural.match(/[,:]/g)?.length??0);
}
export function planLabels(row:LayerState,compile:typeof formula):LabelPlan|undefined{
  const display=row.ref?.display;
  if(!row.meta.readable||!display||display.labelHidden===true||(display.labelRules===undefined&&display.labelOverrides===undefined))return;
  const fields=row.meta.fields.map(f=>f.id);
  const local=new Map(adjustments(row)?.map(a=>[a.id,a] as const));
  try{
    const ranges=bands(display.labelRules,fields);
    const funcs=ranges.map(b=>b.expression?compile(b.expression,fields,false):undefined);
    return (id,props,base)=>{
      const a=local.get(id);
      let last:Band|undefined,result:Caption|undefined;
      return zoom=>{
        if(a?.hidden)return;
        const band=atScale(ranges,zoom);
        if(!band&&ranges.length)return;
        if(result&&last===band)return result;
        let text=a?.text??base;
        if(band&&a?.text===undefined){
          const fn=funcs[ranges.indexOf(band)];
          try{
            const v=fn?fn(props):Object.hasOwn(props,band.field)?props[band.field]:null;
            text=v==null||typeof v==='object'?'':String(v).slice(0,150);
          }catch{return}
        }
        if(!text)return;
        last=band;
        return result={text,color:band?.color,size:band?.size,rotation:a?.rotation,position:a?.position,callout:a?.callout};
      };
    };
  }catch{return ()=>()=>undefined}
}
