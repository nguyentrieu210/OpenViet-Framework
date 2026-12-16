import { RelatedActions } from "./RelatedActions";
import {useEffect, useRef, useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconRefresh, IconRight} from '@arco-design/web-react/icon';
import {canCreate, useDocumentCreation, useWorkbench, type DocumentRecord, type ListResult} from '@openviet-framework/workbench';
import {balances, formatQuantity, get} from './inventory';
import {directionOf, orderFields, progress, validateTransfer} from './orderFlow';
import {StockJournal} from './StockJournal';
import './orderFlow.css';

type Props={record:DocumentRecord};
const stockPath='/api/docs/inventory/StockMovement';
const today=()=>{
  const date=new Date();
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
};
const query=(field:string,value:string)=>'?'+new URLSearchParams({
  filters:JSON.stringify([{field,op:'eq',value}]),limit:'100',
});

async function snapshot(record:DocumentRecord,token:string,signal:AbortSignal) {
  const fields=orderFields(record);
  const [list,report]=await Promise.all([
    get(stockPath+query('reference',fields.reference),token,signal),
    fields.direction==='Xuất'?balances(token,signal):undefined,
  ]);
  const stock=report ? report.rows.find(r=>r.item===fields.item && r.warehouse===fields.warehouse)?.quantity??'0' : undefined;
  return {...progress(record,list),stock};
}

export function OrderActions({record}:Props) {
  const {metadata,workspaceActive,moduleSettings}=useWorkbench();
  if(record.doctype==="Supplier" || record.doctype==="Quotation")return <RelatedActions record={record}/>;
  if(moduleSettings && !moduleSettings.enabled.includes('inventory'))return null;
  const target=metadata.getDocType('inventory','StockMovement');
  if(!target || !workspaceActive || !directionOf(record) || record.status!=='submitted')return null;
  return <Fulfillment record={record}/>;
}

function Fulfillment({record}:Props) {
  const {authToken,metadata,principal,permissions,openDocument,lastRealtimeEvent}=useWorkbench();
  const create=useDocumentCreation();
  const target=metadata.getDocType('inventory','StockMovement');
  const [revision,setRevision]=useState(0);
  const reload=()=>setRevision(n=>n+1);
  const [state,setState]=useState<Awaited<ReturnType<typeof snapshot>>>();
  const [error,setError]=useState('');
  useEffect(()=>{
    if(lastRealtimeEvent?.app==='inventory' && lastRealtimeEvent.doctype==='StockMovement'){
      const timer=setTimeout(reload,300);
      return ()=>clearTimeout(timer);
    }
  },[lastRealtimeEvent]);
  useEffect(()=>{
    const controller=new AbortController();
    setState(undefined);
    setError('');
    snapshot(record,authToken,controller.signal).then(result=>{
      if(!controller.signal.aborted)setState(result);
    }).catch(err=>{
      if(!controller.signal.aborted)setError(err instanceof TypeError?'Không kết nối được máy chủ.':err.message);
    });
    return ()=>controller.abort();
  },[record,authToken,revision]);

  const inbound=directionOf(record)==='Nhập';
  const title=inbound?'Tạo phiếu nhập':'Tạo phiếu xuất';
  function open(row:DocumentRecord){openDocument?.(row.app,row.doctype,row.id);}
  function transfer(){
    if(!target || !state || !create)return;
    create(target,saved=>{reload();open(saved);},{
      title:title+' · '+record.doc_no,key:state.key,idempotencyKey:state.key,
      values:{...state.fields,posting_date:today(),quantity:state.remaining},
      locked:Object.keys(state.fields),
      async validate(data,signal,retryKey){
        validateTransfer(state,data,state.stock);
        const order:DocumentRecord=await get('/api/docs/'+record.app+'/'+record.doctype+'/'+encodeURIComponent(record.id),authToken,signal);
        if(order.id!==record.id || order.tenant_id!==record.tenant_id || order.version!==record.version ||
           order.status!=='submitted' || order.doc_no!==record.doc_no)
          throw Error('Đơn đã thay đổi. Hãy mở lại đơn.');
        const current=await snapshot(order,authToken,signal);
        // The previous POST may have committed before the connection dropped.
        // The server still verifies the original actor and complete payload.
        if(retryKey===state.key && current.rows.some(row=>row.idempotency_key===retryKey))return;
        if(current.key!==state.key || current.pending.length){
          reload();
          throw Error('Phiếu kho đã thay đổi. Hãy đóng và kiểm tra lại đơn.');
        }
        validateTransfer(current,data,current.stock);
      },
    });
  }
  const pending=state?.pending[0];
  return <section className="erp-order-stock" aria-label="Tiến độ kho">
    <header>
      <strong>{inbound?'Nhập kho':'Xuất kho'}</strong>
      {state?.stock!==undefined && <span>Tồn {formatQuantity(state.stock)}</span>}
      <Button size="mini" type="text" aria-label="Cập nhật tiến độ kho" icon={<IconRefresh/>} onClick={reload}/>
      {pending?<Button size="small" onClick={()=>open(pending)}>Mở phiếu chờ <IconRight/></Button>:
        state && (state.remaining==='0'?<b>{inbound?'Đã nhận đủ':'Đã giao đủ'}</b>:
          create && target && canCreate(target,principal,permissions) &&
            <Button type="primary" size="small" onClick={transfer}>{title}</Button>)}
    </header>
    {error?<span role="alert">{error}</span>:!state?<span>Đang đối chiếu phiếu…</span>:<>
      <div className="erp-order-numbers">
        <span>Đặt <strong>{formatQuantity(state.ordered)}</strong></span>
        <span>{inbound?'Đã nhận':'Đã giao'} <strong>{formatQuantity(state.done)}</strong></span>
        <span>Còn lại <strong>{formatQuantity(state.remaining)}</strong></span>
      </div>
      {!!state.rows.length && <details>
        <summary>Phiếu theo quyền xem ({state.rows.length})</summary>
        {state.rows.map(row=><button key={row.id} onClick={()=>open(row)}>
          <strong>{row.doc_no??'Phiếu kho'}</strong>
          <span>{row.status==='submitted'?'Đã xác nhận':row.status==='cancelled'?'Đã hủy':'Chờ xử lý'}</span>
          {typeof row.data.quantity==='string'?formatQuantity(row.data.quantity):'—'} <IconRight/>
        </button>)}
      </details>}
    </>}
  </section>;
}

export function MovementActions({record}:Props) {
  if(record.app!=='inventory' || record.doctype!=='StockMovement')return null;
  return <MovementLinks record={record}/>;
}

function MovementLinks({record}:Props) {
  const {metadata,authToken,principal,permissions,openDocument}=useWorkbench();
  const create=useDocumentCreation();
  const {item,warehouse,quantity,direction,reference}=record.data;
  const inbound=direction==='Nhập';
  const app=inbound?'purchasing':'sales';
  const name=inbound?'PurchaseOrder':'SalesOrder';
  const sale=metadata.getDocType('sales','SalesOrder');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[record,authToken]);
  async function source(){
    if(typeof reference!=='string' || busy)return;
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);
    setError('');
    try {
      const result:ListResult=await get('/api/docs/'+app+'/'+name+query('doc_no',reference),authToken,controller.signal);
      if(controller.signal.aborted)return;
      const row=result.items[0];
      if(result.total!==1 || row?.doc_no!==reference || row.app!==app || row.doctype!==name ||
        row.tenant_id!==record.tenant_id || row.data.item!==item || row.data.warehouse!==warehouse)
        throw Error();
      openDocument?.(app,name,row.id);
    } catch {
      if(!controller.signal.aborted)setError('Không tìm thấy đơn phù hợp trong phạm vi được xem.');
    } finally {setBusy(false);}
  }
  return <div className="erp-movement-links">
    {metadata.getDocType(app,name) && typeof reference==='string' && reference.startsWith(inbound?'PO-':'SO-') &&
      <Button size="small" loading={busy} onClick={source}>{inbound?'Đơn mua':'Đơn bán'} · {reference} <IconRight/></Button>}
    {inbound && record.status==='submitted' && sale && create && canCreate(sale,principal,permissions) &&
      typeof item==='string' && typeof warehouse==='string' && typeof quantity==='string' &&
      <Button type="primary" size="small" onClick={()=>create(sale,saved=>openDocument?.(saved.app,saved.doctype,saved.id),{
        key:'sale:'+record.id,title:'Tạo đơn bán · '+item,values:{item,warehouse,quantity},
      })}>Tạo đơn bán</Button>}
    <StockJournal record={record}/>
    {error && <span role="alert">{error}</span>}
  </div>;
}
