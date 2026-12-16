import type {DocumentRecord, ListResult} from '@openviet-framework/workbench';

export function directionOf(record:DocumentRecord) {
  if(record.app==='purchasing' && record.doctype==='PurchaseOrder')return 'Nhập';
  if(record.app==='sales' && record.doctype==='SalesOrder')return 'Xuất';
}

function decimal(value:unknown, allowZero=false):string {
  if(typeof value!=='string' || !/^\d+(?:\.\d+)?$/.test(value) || (!allowZero && !/[1-9]/.test(value)))
    throw Error(allowZero?'Không đọc được đơn giá.':'Số lượng phải lớn hơn 0.');
  return value;
}

export function orderFields(order:DocumentRecord) {
  const direction=directionOf(order);
  const {item,warehouse,unit_price}=order.data;
  if(!direction || order.status!=='submitted' || !order.doc_no ||
    !item || typeof item!=='string' || !warehouse || typeof warehouse!=='string')
    throw Error('Cần đơn đã xác nhận, có số đơn, mã hàng và kho.');
  return {item,warehouse,direction,reference:order.doc_no,unit_price:decimal(unit_price,true)};
}

function scaleOf(s:string) {return s.split('.')[1]?.length??0;}
function units(s:string,scale:number) {return BigInt(s.replace('.',''))*10n**BigInt(scale-scaleOf(s));}
function print(n:bigint,scale:number) {
  const digits=String(n).padStart(scale+1,'0');
  return scale ? (digits.slice(0,-scale)+'.'+digits.slice(-scale)).replace(/\.?0+$/,'') : digits;
}

// Totals must come from a single complete permission-scoped snapshot. Never assume
// a missing page or an unreadable quantity means zero.
export function progress(order:DocumentRecord,list:ListResult) {
  const fields=orderFields(order);
  const ordered=decimal(order.data.quantity);
  if(!Array.isArray(list?.items) || list.total!==list.items.length ||
    new Set(list.items.map(r=>r.id)).size!==list.total)
    throw Error('Danh sách phiếu chưa đầy đủ. Hãy kiểm tra tại Kho.');
  const posted:string[]=[];
  const pending:DocumentRecord[]=[];
  for(const row of list.items){
    if(!row.id || row.tenant_id!==order.tenant_id || row.app!=='inventory' || row.doctype!=='StockMovement' ||
       row.data.reference!==fields.reference)throw Error('Không xác định được phiếu của đơn.');
    if(row.status==='cancelled')continue;
    if(row.data.warehouse!==fields.warehouse || row.data.item!==fields.item || row.data.direction!==fields.direction)
      throw Error('Có phiếu cùng số đơn nhưng khác kho, hàng hoặc chiều nhập xuất. Hãy kiểm tra tại Kho.');
    if(row.status==='submitted')posted.push(decimal(row.data.quantity));
    else if(row.status==='draft')pending.push(row);
    else throw Error('Không xác định được trạng thái phiếu.');
  }
  const scale=Math.max(scaleOf(ordered),...posted.map(scaleOf));
  const done=posted.reduce((n,s)=>n+units(s,scale),0n);
  const left=units(ordered,scale)-done;
  if(left<0n)throw Error('Số lượng đã xác nhận vượt số đặt. Hãy đối chiếu phiếu kho.');
  return {fields,ordered,done:print(done,scale),remaining:print(left,scale),pending,rows:list.items,
    key:['order-stock',order.id,order.version,list.total,print(done,scale)].join(':')};
}

export function validateTransfer(state:ReturnType<typeof progress>,data:Record<string,unknown>,stock?:string) {
  if(state.pending.length)throw Error('Đã có phiếu đang xử lý cho đơn này.');
  if(Object.entries(state.fields).some(([k,v])=>data[k]!==v))throw Error('Phiếu không khớp đơn đã xác nhận.');
  const q=decimal(data.quantity);
  const scale=Math.max(scaleOf(q),scaleOf(state.remaining),scaleOf(stock??'0'));
  if(units(q,scale)>units(state.remaining,scale))throw Error('Số lượng vượt phần còn lại của đơn.');
  if(state.fields.direction==='Xuất' && (stock===undefined || units(q,scale)>units(stock,scale)))
    throw Error('Kho không đủ hàng cho số lượng này.');
}
