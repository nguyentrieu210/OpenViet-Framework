import type {GisFeature} from './api';
type XY=[number,number];

function firstVertex(coordinates:unknown){
  let p=coordinates;
  for(let depth=0;depth<4&&Array.isArray(p);depth++){
    const [x,y]=p;
    if(typeof x==='number'&&typeof y==='number'&&Math.abs(x)<=180&&Math.abs(y)<=90)return [x,y] as XY;
    p=x;
  }
}

export function sampleRows(features:GisFeature[]){
  return features.slice(0,8).map(f=>({
    id:f.id,name:String(f.properties.name??f.id),type:f.geometry?.type??'—',
    xy:firstVertex(f.geometry?.coordinates)
  }));
}
