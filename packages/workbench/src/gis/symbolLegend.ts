import {classesFor,distribution} from './classification';
import {matchesRule,rulesFor} from './mapLabels';
import {counts,renderer} from './styleRules';
import type {LayerState} from './useProject';

export type KeyEntry={name:string;color:string;count:number;outline?:string;opacity:number;size:number};
export function displaySet(row:LayerState){
  const rule=rulesFor(row);
  const features=rule.filterField?row.features.filter(f=>matchesRule(f.properties,rule)):row.features;
  return features===row.features?row:{...row,features};
}
export function outsideScale(row:LayerState,zoom?:number){
  if(!row.visible||zoom===undefined)return false;
  const {minZoom,maxZoom}=rulesFor(row);
  return zoom<minZoom||zoom>maxZoom;
}
export function symbolLegend(row:LayerState,source=row){
  const spec=renderer(row),style=row.ref?.style,classes=classesFor(row);
  const point=row.meta.geometryType.endsWith('Point');
  const items=spec?.rules.length?counts(row,spec):classes?distribution(row,classes,source):[];
  const entries:KeyEntry[]=[];
  for(const [index,item] of items.entries()){
    if(index===items.length-1&&!item.count)continue;
    const r=spec?.rules[index];
    entries.push({...item,outline:r?.outline,opacity:r?.opacity??style?.opacity??1,
      size:r?.size??(point?style?.radius:style?.width)??(point?5:2)});
  }
  return {entries,variable:!!spec&&Object.keys(spec.data).length>0};
}
