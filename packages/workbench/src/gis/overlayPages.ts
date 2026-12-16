import type {Origin} from "./overlayFields";
import type {GisClient,GisLayer,GisScope,GisGeometry} from './api';

export const operations=['Cắt A theo B','Giao A ∩ B','Trừ A − B','Hợp A ∪ B','Khác biệt đối xứng A △ B'];
export type Output={blob:Blob;count:number;heap:number;empty:number};
type Client=Pick<GisClient,'features'|'resolveSource'>;
export async function verifyLayers(client:Pick<Client,'resolveSource'>,scope:GisScope,layers:GisLayer[],signal:AbortSignal){
  for(const original of layers){
    const live=await client.resolveSource(scope,original.id,signal);
    signal.throwIfAborted();
    if(!live.readable||!live.processable||!live.canExport||live.sourceId!==original.sourceId||
       live.schemaRevision!==original.schemaRevision||live.contentRevision!==original.contentRevision||
       live.featureCount!==original.featureCount)throw Error('Quyền xuất hoặc phiên bản lớp đã thay đổi. Hãy tải lại.');
  }
}

export async function pages(client:Client,scope:GisScope,layers:GisLayer[],signal:AbortSignal,
  send:(side:number,rows:GisGeometry[],attributes:Origin[])=>Promise<void>,progress:(label:string)=>void){
  if(layers.length!==2||layers[0].id===layers[1].id)throw Error('Cần hai lớp khác nhau.');
  await verifyLayers(client,scope,layers,signal);
  let empty=0,total=0;
  for(const [side,layer] of layers.entries()){
    const cursors=new Set<string>();
    let after:string|undefined,count=0;
    do{
      signal.throwIfAborted();
      const {features,next}=await client.features(scope,layer,after,signal,true);
      signal.throwIfAborted();
      if(features.length>500||next!==null&&(!next||!features.length||cursors.has(next)))throw Error('Trang dữ liệu bị lặp hoặc không hợp lệ.');
      total+=features.length;count+=features.length;
      if(total>200000)throw Error('Tổng hai lớp vượt 200.000 bản ghi. Dùng PostGIS.');
      const shapes:GisGeometry[]=[],attributes:Origin[]=[];
      for(const {geometry,id,properties} of features){
        if(geometry===null){empty++;continue}
        if(geometry.type.replace(/^Multi/,'')!==layer.geometryType.replace(/^Multi/,''))throw Error('Kiểu hình không khớp lớp.');
        shapes.push(geometry);attributes.push({id,properties});
      }
      if(shapes.length)await send(side,shapes,attributes);
      progress('Đọc lớp '+(side?'B':'A')+' · '+count+' / '+(layer.featureCount??'…'));
      after=next??undefined;
      if(after)cursors.add(after);
    }while(after);
    if(layer.featureCount!==null&&count!==layer.featureCount)throw Error('Không khớp tổng bản ghi của lớp '+layer.name);
  }
  return empty;
}
