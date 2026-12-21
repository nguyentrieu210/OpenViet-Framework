import type {Output} from './overlayPages';
export function lanes(op:number,keep:boolean,kind:string,a:number,b:number,threads:number,gb:number){
  // Union and symmetric difference own whole connected components. Only independent rows can split.
  if(op!==0&&!(keep&&(op===1||op===2)))return 1;
  if(a<12000||b<8||b>1000||gb<4||kind.endsWith('Point'))return 1;
  return Math.max(1,Math.min(threads,gb>=8?4:2));
}
export function combineParts(outputs:Output[]){
  if(outputs.length===1)return outputs[0];
  const prefix='{"type":"FeatureCollection","features":[';
  const body:BlobPart[]=[prefix];
  let count=0,heap=0;
  for(const o of outputs){
    heap+=o.heap;
    if(!o.count)continue;
    if(count)body.push(',');
    body.push(o.blob.slice(prefix.length,-3));
    count+=o.count;
  }
  body.push('\n]}');
  const blob=new Blob(body,{type:'application/geo+json'});
  if(blob.size>64*1024*1024)throw Error('Kết quả vượt 64 MiB. Hãy dùng PostGIS.');
  return {count,heap,blob,empty:0};
}
