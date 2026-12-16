import type {GisField,GisLayer} from './api';
export type Origin={id:string;properties:Record<string,unknown>};
export type Column=GisField&{side:number;source?:string};
export function columns(layers:GisLayer[],op:number):Column[]{
  const used=new Set<string>(),names=new Set<string>(),out:Column[]=[];
  function unique(set:Set<string>,base:string,max:number){
    let key=base.slice(0,max);
    for(let n=2;set.has(key.toLowerCase());n++){
      const suffix='_'+n;
      key=base.slice(0,max-suffix.length)+suffix;
    }
    set.add(key.toLowerCase());return key;
  }
  layers.forEach((layer,side)=>{
    if(side===1&&(op===0||op===2))return;
    const prefix=side?'b_':'a_';
    out.push({id:unique(used,prefix+'fid',60),name:unique(names,prefix+'fid',90),side,type:'text',nullable:true});
    for(const f of layer.fields){
      const id=unique(used,prefix+f.id.replace(/[^A-Za-z0-9_]/g,'_'),60);
      const name=unique(names,prefix+f.name.trim(),90);
      out.push({id,name,source:f.id,side,type:f.type,nullable:true});
    }
  });
  return out;
}
export function combine(fields:Column[],a?:Origin,b?:Origin){
  return Object.fromEntries(fields.map(f=>{
    const row=f.side?b:a;
    const v=!row?null:f.source===undefined?row.id:Object.hasOwn(row.properties,f.source)?row.properties[f.source]:null;
    if(typeof v==='number'&&Number.isInteger(v)&&!Number.isSafeInteger(v))throw Error('Số nguyên quá lớn để giữ chính xác. Hãy dùng PostGIS.');
    return [f.id,v??null];
  }));
}
