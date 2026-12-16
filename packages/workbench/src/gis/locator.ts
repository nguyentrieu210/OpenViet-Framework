import {displayTitles} from './layerPreferences';
import {normalizeSearchText,type WorkbenchCommand} from '../registries';
import type {useGis} from './projectModel';

type Model=ReturnType<typeof useGis>;
const decimal='([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+))';
const pair=new RegExp('^'+decimal+'\\s*[,;]\\s*'+decimal+'$');

export function locate(m:Model,query:string):WorkbenchCommand[]{
  if(!m.scope.projectId||m.busy||m.failure||m.loading||!query.trim())return [];
  const text=normalizeSearchText(query);
  const prefix=/^(lop|layer|doi tuong|feature|xy|toa do)\s*:\s*(.*)$/.exec(text);
  const term=prefix?prefix[2]:text;
  const hits:WorkbenchCommand[]=[];
  function add(id:string,title:string,subtitle:string,run:()=>void){
    hits.push({id:'gis:locator.'+id,title,subtitle,group:'GIS',keywords:[],run});
  }
  if(prefix?.[1]==='xy'||prefix?.[1]==='toa do'||(!prefix&&pair.test(term))){
    const match=pair.exec(term);
    if(match){
      const x=Number(match[1]),y=Number(match[2]);
      if(Math.abs(x)<=180&&Math.abs(y)<=85.05112878){
        add('xy','Đến '+x+', '+y,'Kinh độ, vĩ độ · WGS 84',()=>m.locate([x,y]));
      }
    }
    return hits;
  }
  if(!term&&!prefix)return [];
  const words=term.split(/\s+/);
  const match=(value:string)=>{
    const normalized=normalizeSearchText(value);
    return words.every(word=>normalized.includes(word));
  };
  const readable=m.layers.filter(row=>row.meta.readable&&
    row.meta.projectId===m.scope.projectId&&row.meta.organizationId===m.scope.organizationId);
  const titles=displayTitles(readable.map(r=>r.meta),m.prefs);
  const allowed=new Map(readable.filter(row=>!row.pending&&!row.error).map(row=>[row.meta.id,row.meta]));
  if(prefix?.[1]!=='doi tuong'&&prefix?.[1]!=='feature'){
    const candidates=[...allowed.values()];
    const exact=(layer:typeof candidates[number])=>normalizeSearchText(layer.name)===term||
      normalizeSearchText(m.prefs.get(layer.id)?.alias??'')===term;
    // Rank full names before partial matches, including beyond the 12-row cap.
    const ordered=term?candidates.filter(exact).concat(candidates.filter(layer=>!exact(layer))):candidates;
    for(const layer of ordered){
      const alias=m.prefs.get(layer.id)?.alias;
      if(match(layer.name)||(alias&&match(alias)))add('layer.'+layer.id,titles.get(layer.id)!,
        alias&&alias!==layer.name?'Lớp dữ liệu · '+layer.name:'Lớp dữ liệu',()=>{
        m.activate(layer.id,false);
        m.open('layers');
      });
      if(hits.length===12)break;
    }
  }
  if(prefix?.[1]==='lop'||prefix?.[1]==='layer'||(!prefix&&term.length<2))return hits;
  for(const layer of m.mapLayers){
    const meta=allowed.get(layer.id);
    if(!meta)continue;
    for(const feature of layer.features){
      const fields=meta.fields.map(field=>feature.properties[field.id])
        .filter(value=>typeof value==='string'||typeof value==='number');
      if(!match([feature.id,...fields].join(' ')))continue;
      const title=fields.find(value=>typeof value==='string'&&value.trim());
      add('feature.'+layer.id+'.'+feature.id,String(title||feature.id),titles.get(layer.id)!,()=>{
        m.switchView(false);
        m.choose({layerId:layer.id,featureId:feature.id},true);
      });
      if(hits.length>=24)return hits;
    }
  }
  return hits;
}
