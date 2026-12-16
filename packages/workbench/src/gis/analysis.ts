import type {GisClient,GisLayer,GisScope,GisGeometry} from './api';

export type Summary={valid:number;empty:number;invalid:number;metres:number;area:number;vertices:number};
export const blank=():Summary=>({valid:0,empty:0,invalid:0,metres:0,area:0,vertices:0});
export const options=['Giá trị băng','NDVI · Cận hồng ngoại / Đỏ','NDWI · Xanh lá / Cận hồng ngoại','Hiệu A − B','Độ dốc (°)','Hướng dốc (° từ Bắc)','Bóng địa hình · 315° / 45°'];
export type Request=
 | {mode:'vn';x:number;y:number;central:number;tm3:boolean;inverse:boolean}
 | {mode:'grid';file:File;op:number;a:number;b:number;metres:boolean}
 | {mode:'layer';geometries:(GisGeometry|null)[]};
export type AnalysisResult={message:string;image?:Blob;preview?:ImageData;summary?:Summary};

// One in-flight page. Keep cursors, never accumulate features or attributes.
export async function fullLayer(client:Pick<GisClient,'resolveSource'|'features'>,scope:GisScope,layer:GisLayer,
 signal:AbortSignal,calculate:(r:Request)=>Promise<AnalysisResult>,progress:(n:number)=>void){
  async function check(){
    const live=await client.resolveSource(scope,layer.id,signal);
    signal.throwIfAborted();
    if(!live.readable||!live.processable||live.sourceId!==layer.sourceId||
      live.contentRevision!==layer.contentRevision||live.schemaRevision!==layer.schemaRevision||
      live.featureCount!==layer.featureCount)throw Error('Quyền hoặc phiên bản lớp đã thay đổi. Hãy tải lại.');
  }
  await check();
  let cursor:string|undefined,count=0;
  const seen=new Set<string>(),total=blank();
  do{
    signal.throwIfAborted();
    const {features,next}=await client.features(scope,layer,cursor,signal,true);
    signal.throwIfAborted();
    if(features.length>500||next!==null&&(!features.length||!next||seen.has(next)))throw Error('Trang dữ liệu không hợp lệ.');
    const {summary}=await calculate({mode:'layer',geometries:features.map(f=>f.geometry)});
    signal.throwIfAborted();
    if(!summary||summary.valid+summary.empty+summary.invalid!==features.length)throw Error('Không đủ kết quả của trang.');
    for(const key of Object.keys(total) as (keyof Summary)[])total[key]+=summary[key];
    count+=features.length;
    if(layer.featureCount!==null&&count>layer.featureCount)throw Error('Số bản ghi vượt phiên bản lớp.');
    progress(count);cursor=next??undefined;
    if(cursor!==undefined)seen.add(cursor);
  }while(cursor);
  await check();
  if(layer.featureCount!==null&&count!==layer.featureCount)throw Error('Lớp chưa đủ bản ghi. Không dùng tổng tạm.');
  return total;
}
