import {erpFetch} from '@openviet-framework/workbench';
import { apiUrl, csvCell, downloadBlob, type ListResult } from '@openviet-framework/workbench';

export type Pair = {warehouse: string; item: string};
export type Balance = Pair & {quantity: string};
export type Report = {movements: number; rows: Balance[]};
export type Level = 'all' | 'negative' | 'empty' | 'positive';
export const levels = {all:'Tất cả', negative:'Tồn âm', empty:'Hết hàng', positive:'Còn hàng'};
export const pairKey = (row:Pair) => JSON.stringify([row.warehouse,row.item]);

// All quantities are plain decimal strings from the Rust report, including values beyond Number precision.
export function level(q:string) {
  return !/[1-9]/.test(q) ? 'empty' : q.startsWith('-') ? 'negative' : 'positive';
}
export function formatQuantity(q:string) {
  const [units,fraction] = q.split('.');
  return units.replace(/\B(?=(\d{3})+(?!\d))/g,'.') + (fraction ? ','+fraction : '');
}
export function compareQuantity(a:string,b:string) {
  const sign=(q:string)=>level(q)==='empty'?0:q.startsWith('-')?-1:1;
  const dir=sign(a);
  if(dir!==sign(b)) return dir-sign(b);
  const [x,p='']=a.replace(/^-?0*/,'').split('.');
  const [y,q='']=b.replace(/^-?0*/,'').split('.');
  const frac=p.padEnd(q.length,'0'), other=q.padEnd(p.length,'0');
  return dir * (x.length-y.length || (x<y?-1:x>y?1:frac<other?-1:frac>other?1:0));
}
export function exportStock(rows:Balance[]) {
  const lines = rows.map(r=>[csvCell(r.warehouse),csvCell(r.item),csvCell(r.quantity,'decimal'),csvCell(levels[level(r.quantity)])].join(','));
  downloadBlob(new Blob(['\uFEFFKho,Mã hàng,Số lượng tồn,Trạng thái\r\n',lines.join('\r\n')],
    {type:'text/csv;charset=utf-8'}),'ton-kho.csv');
}

export async function get(path:string,token:string,signal:AbortSignal) {
  const response=await erpFetch(apiUrl(path),{
    signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),cache:'no-store',headers:{Authorization:'Bearer '+token},
  });
  if(response.status===401) throw Error('Phiên đăng nhập đã hết hạn.');
  if(response.status===403) throw Error('Bạn chưa có quyền đọc dữ liệu kho.');
  if(response.status===409) throw Error('Dữ liệu vừa thay đổi hoặc vượt giới hạn báo cáo. Hãy tải lại hoặc xuất phiếu theo bộ lọc.');
  if(!response.ok) throw Error('Không tải được dữ liệu kho (HTTP '+response.status+').');
  return response.json();
}

export async function balances(token:string,signal:AbortSignal):Promise<Report> {
  const report:Report=await get('/api/erp/inventory/balances',token,signal);
  if(!Array.isArray(report?.rows) || !Number.isSafeInteger(report.movements) || report.movements<0 ||
     !report.rows.every(row=>typeof row?.warehouse==='string' && typeof row.item==='string' &&
       typeof row.quantity==='string' && /^-?\d+(\.\d+)?$/.test(row.quantity)))
    throw Error('Báo cáo tồn kho không hợp lệ.');
  return report;
}

export const pageSize=25;
export type ItemInfo = {name:string; unit:string};

// Read just the visible page of codes via the current user's document permissions.
export async function itemDetails(codes:string[],token:string,signal:AbortSignal) {
  const info=new Map<string,ItemInfo>();
  if(!codes.length)return info;
  const params=new URLSearchParams({limit:String(pageSize),filters:JSON.stringify([{field:'code',op:'in',value:codes}])});
  const result:ListResult=await get('/api/docs/inventory/Item?'+params,token,signal);
  for(const {data} of result.items) {
    const {code,description_vi,uom}=data;
    if(typeof code==='string' && codes.includes(code))
      info.set(code,{name:typeof description_vi==='string'?description_vi:'',unit:typeof uom==='string'?uom:''});
  }
  return info;
}

export async function movements(row:Pair,direction:string,offset:number,token:string,signal:AbortSignal):Promise<ListResult> {
  const filters = Object.entries({warehouse:row.warehouse,item:row.item,...(direction?{direction}:{})})
    .map(([field,value])=>({field,op:'eq',value}));
  const params=new URLSearchParams({status:'submitted',filters:JSON.stringify(filters),
    sort_by:'posting_date',sort_dir:'desc',limit:String(pageSize),offset:String(offset)});
  const list:ListResult=await get('/api/docs/inventory/StockMovement?'+params,token,signal);
  if(!Array.isArray(list?.items) || !Number.isSafeInteger(list.total) || list.total<0 ||
    !list.items.every(doc=>doc?.app==='inventory' && doc.doctype==='StockMovement' &&
      doc.status==='submitted' && doc.data?.warehouse===row.warehouse && doc.data.item===row.item &&
      (!direction || doc.data.direction===direction)))
    throw Error('Không xác nhận được phạm vi phiếu nhập xuất.');
  return list;
}
