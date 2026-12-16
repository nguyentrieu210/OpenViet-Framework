import type {GisClient,GisFeature,GisLayer,GisScope} from './api';

const day=86400000;
export const maxRows=5000;
export function instant(value:unknown) {
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value))return null;
  const date=value.slice(0,10), midnight=new Date(date+'T00:00:00Z');
  // Reject e.g. Feb 30, which JS rolls into March.
  if(date.startsWith('0000')||!Number.isFinite(+midnight)||midnight.toISOString().slice(0,10)!==date)return null;
  const ms=Date.parse(value);
  return Number.isFinite(ms)?ms:null;
}

export const eligible=(layer:GisLayer)=>layer.readable&&layer.processable&&layer.fields.some(f=>f.type==='timestamp');

// Fetch through the normal scope + revision checks, independent of the paged list.
// No partial result is published when the source changes between requests.
export async function completeSeries(client:Pick<GisClient,'features'>,scope:GisScope,layer:GisLayer,signal:AbortSignal){
  if(!eligible(layer))throw Error('Lớp chưa sẵn sàng hoặc thiếu trường thời điểm.');
  const expected=layer.featureCount;
  if(expected===null||!Number.isSafeInteger(expected)||expected<0||expected>maxRows)
    throw Error('Cần lớp có số lượng xác định, tối đa 5.000 đối tượng.');
  const unique=new Map<string,GisFeature>();
  const mismatch='Dữ liệu lớp chưa đầy đủ. Hãy làm mới dự án.';
  let cursor:string|undefined;
  do{
    signal.throwIfAborted();
    const page=await client.features(scope,layer,cursor,signal);
    signal.throwIfAborted();
    for(const item of page.features){
      if(!item.id||unique.has(item.id)||unique.size>=expected)throw Error(mismatch);
      unique.set(item.id,item);
    }
    if(page.next!==null&&(!page.next||page.next!==page.features.at(-1)?.id||unique.size>=expected))throw Error(mismatch);
    cursor=page.next??undefined;
  }while(cursor);
  if(unique.size!==expected)throw Error(mismatch);
  return [...unique.values()];
}

export type Period={from:string;until:string;minutes:number;endField:string};
export function timeline(rows:GisFeature[],field:string,period?:Period){
  const entries=rows.flatMap(row=>{
    const start=instant(row.properties[field]);
    const end=period?.endField?instant(row.properties[period.endField]):start;
    return start===null||end===null||end<start?[]:[{row,start,end}];
  });
  const invalid=rows.length-entries.length;
  let frames:number[],step=day,limit=Infinity;
  if(period){
    const from=instant(period.from),until=instant(period.until);
    step=period.minutes*60000;
    if(from===null||until===null||from>=until)throw Error('Nhập khoảng thời gian tăng dần, gồm cả múi giờ.');
    if(!Number.isInteger(period.minutes)||step<60000||step>366*day)throw Error('Bước từ 1 phút đến 366 ngày.');
    const count=Math.ceil((until-from)/step);
    if(count>5000)throw Error('Quá 5.000 khung. Hãy tăng bước hoặc rút ngắn khoảng xem.');
    limit=until;
    frames=Array.from({length:count},(_,i)=>from+i*step);
  }else{
    frames=[...new Set(entries.map(e=>Math.floor(e.start/day)*day))].sort((a,b)=>a-b);
  }
  return {frames,invalid,at(index:number){
    const lo=frames[index],hi=Math.min(lo+step,limit);
    return entries.filter(e=>e.start<hi&&(e.start===e.end?e.start>=lo:e.end>lo)).map(e=>e.row);
  }};
}
