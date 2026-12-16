import type {LayerState} from './useProject';

export type LayerPreference={locked?:boolean;skip?:boolean;alias?:string};
export function preferences(raw:string|null){
  const result=new Map<string,LayerPreference>();
  try{
    const values=JSON.parse(raw??'[]');
    if(Array.isArray(values))for(const entry of values){
      if(!Array.isArray(entry))continue;
      const [id,value]=entry;
      if(typeof id!=='string'||!id||!value)continue;
      const alias=typeof value.alias==='string'?value.alias.trim().slice(0,100):'';
      if(value.locked===true||value.skip===true||alias)
        result.set(id,{locked:value.locked===true,skip:value.skip===true,alias});
    }
  }catch{/* Corrupt personal settings do not hide a layer. */}
  return result;
}

// The lock can restrict local tools, never grant a missing capability.
export function personalLayer(row:LayerState,pref?:LayerPreference):LayerState{
  if(!row.meta.readable||!pref?.locked||!row.meta.editable)return row;
  return {...row,meta:{...row.meta,editable:false,canCreate:false,canAttributes:false,canGeometry:false,canDelete:false}};
}

type NamedLayer={id:string;name:string};
// Resolve duplicates before matching the query so numbering stays stable as the
// text changes. The caller only supplies layers in the readable project tree.
export function displayTitles(layers:NamedLayer[],prefs:ReadonlyMap<string,LayerPreference>){
  const labels=layers.map(layer=>prefs.get(layer.id)?.alias||layer.name);
  const counts=new Map<string,number>(),seen=new Map<string,number>();
  for(const label of labels)counts.set(label,(counts.get(label)??0)+1);
  const titles=new Map<string,string>();
  layers.forEach((layer,index)=>{
    const label=labels[index],count=counts.get(label)!,position=(seen.get(label)??0)+1;
    seen.set(label,position);
    titles.set(layer.id,count===1?label:position+'/'+count+' · '+label);
  });
  return titles;
}
