import {useEffect, useMemo, useState, type ComponentProps} from 'react';
import {IconArrowLeft, IconDownload, IconPlus, IconRefresh, IconSearch, IconStorage} from '@arco-design/web-react/icon';
import {canCreate, detailOf, normalizeSearchText, panelIdForDocType, showDetail, useDocumentCreation,
  useWorkbench, type ListResult, type WorkspacePanel} from '@openviet-framework/workbench';
import {balances, compareQuantity, exportStock, formatQuantity, itemDetails, level, levels, movements, pageSize, pairKey,
  type Balance, type Level, type Report} from './inventory';
import './inventory.css';

type Props=ComponentProps<WorkspacePanel['component']>;
const collator=new Intl.Collator('vi',{numeric:true});
const movementId='StockMovement';

function useStockData<T>(request:(signal:AbortSignal)=>Promise<T>):{data?:T;error?:string} {
  const [result,set]=useState<{request:typeof request; data?:T; error?:string}>();
  useEffect(()=>{
    const controller=new AbortController();
    request(controller.signal).then(data=>{
      if(!controller.signal.aborted)set({request,data});
    }).catch(e=>{
      if(!controller.signal.aborted)set({request,error:e instanceof TypeError?'Không kết nối được máy chủ.':e.message});
    });
    return ()=>controller.abort();
  },[request]);
  return result?.request===request?result:{};
}

export function Pager({offset,total,onChange}:{offset:number;total:number;onChange:(n:number)=>void}) {
  if(total<=pageSize && !offset)return null;
  return <footer>
    <span>{total>offset?offset+1:0}–{Math.min(offset+pageSize,total)} / {total}</span>
    <button disabled={!offset} onClick={()=>onChange(Math.max(0,offset-pageSize))}>Trước</button>
    <button disabled={offset+pageSize>=total} onClick={()=>onChange(offset+pageSize)}>Sau</button>
  </footer>;
}

type CardState={key:string;direction:string;offset:number};

function StockCard({row,unit,back,open,reload,card,select}:{
  row:Balance;unit?:string;back:()=>void;open:(id:string)=>void;reload:()=>void;
  card:CardState;select:(next:CardState)=>void;
}) {
  const {authToken}=useWorkbench();
  const {direction,offset}=card;
  const [retry,refresh]=useState(0);
  const request=useMemo(()=>(signal:AbortSignal)=>movements(row,direction,offset,authToken,signal),
    [row,direction,offset,authToken,retry]);
  const {data,error}=useStockData<ListResult>(request);
  return <>
    <header>
      <button onClick={back} title="Quay lại tồn kho"><IconArrowLeft/>Tồn kho</button>
      <h2>Thẻ kho · {row.item}</h2><span>{row.warehouse}</span>
      <strong className="erp-stock-total" data-level={level(row.quantity)}>Tồn {formatQuantity(row.quantity)} {unit}</strong>
    </header>
    <div className="erp-stock-tools">
      <select aria-label="Nghiệp vụ" value={direction} onChange={e=>select({...card,direction:e.target.value,offset:0})}>
        <option value="">Nhập và xuất</option><option>Nhập</option><option>Xuất</option>
      </select>
      <span>Phiếu đã xác nhận</span>
      <button onClick={reload} aria-label="Cập nhật thẻ kho" title="Cập nhật thẻ kho"><IconRefresh/></button>
    </div>
    {error ? <p role="alert">{error} <button onClick={()=>refresh(n=>n+1)}>Thử lại</button></p> :
      !data ? <p role="status">Đang tải phiếu…</p> : <>
        <div className="erp-stock-scroll"><table aria-label="Phiếu đã xác nhận">
          <thead><tr><th>Ngày ghi nhận</th><th>Số phiếu</th><th>Chứng từ nguồn</th><th>Nghiệp vụ</th><th className="num">Số lượng</th></tr></thead>
          <tbody>{data.items.map(doc=>{
            const {posting_date,reference,direction,quantity}=doc.data;
            return <tr key={doc.id} onClick={()=>open(doc.id)}>
              <td>{typeof posting_date==='string'?posting_date.split('-').reverse().join('/'):'—'}</td>
              <td><button className="erp-stock-link">{doc.doc_no||'Mở phiếu'}</button></td>
              <td>{String(reference??'—')}</td>
              <td>{String(direction??'—')}</td>
              <td className="num">{typeof quantity==='string'?formatQuantity(quantity):'—'}</td>
            </tr>;
          })}</tbody>
        </table>
        {!data.items.length && <p>Không có phiếu phù hợp.</p>}</div>
        <Pager offset={offset} total={data.total} onChange={offset=>select({...card,offset})}/>
      </>}
  </>;
}

export function StockBalances(props:Props) {
  const {authToken,principal,openSessionDialog}=useWorkbench();
  if(!authToken || !principal)return <button onClick={openSessionDialog}>Đăng nhập để xem tồn kho</button>;
  return <StockReport key={JSON.stringify([principal.tenant_id,principal.user_id])} {...props}/>;
}

function StockReport({api,containerApi}:Props) {
  const {authToken,principal,permissions,metadata,commands,openDocument,workspaceActive,lastRealtimeEvent}=useWorkbench();
  const create=useDocumentCreation();
  const doc=metadata.getDocType('inventory',movementId);
  const [rev,refresh]=useState(0);
  const [query,search]=useState('');
  const [store,choose]=useState('');
  const [status,filter]=useState<Level>('all');
  const [sort,order]=useState<{key:keyof Balance;asc:boolean}>({key:'warehouse',asc:true});
  const [offset,move]=useState(0);
  const [card,select]=useState<CardState>();
  const reload=()=>refresh(n=>n+1);
  const request=useMemo(()=>(signal:AbortSignal)=>balances(authToken,signal),[authToken,rev]);
  const {data,error}=useStockData<Report>(request);
  useEffect(()=>{
    if(!workspaceActive)return;
    const sub=api.onDidVisibilityChange(e=>{if(e.isVisible)reload();});
    return ()=>sub.dispose();
  },[workspaceActive,api]);
  useEffect(()=>{
    if(!workspaceActive || lastRealtimeEvent?.app!=='inventory' || lastRealtimeEvent.doctype!==movementId)return;
    const timer=window.setTimeout(reload,300);
    return ()=>window.clearTimeout(timer);
  },[lastRealtimeEvent,workspaceActive]);
  const stores=useMemo(()=>Array.from(new Set(data?.rows.map(row=>row.warehouse))).sort(collator.compare),[data]);
  const current=card && data?.rows.find(row=>pairKey(row)===card.key);
  const {rows,counts}=useMemo(()=>{
    const needle=normalizeSearchText(query);
    const counts={all:0,negative:0,empty:0,positive:0};
    const rows=(data?.rows??[]).filter(row=>{
      if(store && row.warehouse!==store)return false;
      if(needle && !normalizeSearchText(row.warehouse+' '+row.item).includes(needle))return false;
      const group=level(row.quantity);
      counts.all++;counts[group]++;
      return status==='all'||group===status;
    });
    rows.sort((a,b)=>{
      const d=sort.key==='quantity'?compareQuantity(a.quantity,b.quantity):collator.compare(a[sort.key],b[sort.key]);
      return sort.asc?d:-d;
    });
    return {rows,counts};
  },[data,query,store,status,sort]);
  const start=Math.min(offset,Math.max(0,Math.ceil(rows.length/pageSize)-1)*pageSize);
  const visible=useMemo(()=>rows.slice(start,start+pageSize),[rows,start]);
  const itemRequest=useMemo(()=>{
    const codes=current?[current.item]:Array.from(new Set(visible.map(r=>r.item)));
    return (signal:AbortSignal)=>itemDetails(codes,authToken,signal);
  },[visible,current,authToken]);
  const {data:items}=useStockData(itemRequest);
  function open(id:string) {
    if(doc && showDetail(containerApi,api,doc,{id}))return;
    openDocument?.('inventory',movementId,id);
  }
  function back(){
    detailOf(containerApi,api.id)?.api.close();
    select(undefined);
  }
  return <section className="erp-stock" aria-label="Tồn kho">
    {card && current ? <StockCard card={card} select={select} row={current} unit={items?.get(current.item)?.unit} back={back} open={open} reload={reload}/> :
      card ? <p role={error?'alert':'status'}>{error || (data?'Dòng tồn kho không còn trong báo cáo.':'Đang cập nhật…')}
        <button onClick={back}>Quay lại tồn kho</button></p> : <>
      <header>
        <h2><IconStorage/>Tồn kho</h2>
        {data && <span>Tổng hợp từ {data.movements} phiếu đã xác nhận</span>}
        <div>
          <button onClick={reload} aria-label="Cập nhật tồn kho" title="Cập nhật tồn kho"><IconRefresh/></button>
          <button disabled={!rows.length} onClick={()=>exportStock(rows)} title="Xuất tất cả dòng đang lọc"><IconDownload/>CSV</button>
          {doc && create && canCreate(doc,principal,permissions) &&
            <button className="erp-stock-new" onClick={()=>create(doc)}><IconPlus/>Tạo phiếu</button>}
        </div>
      </header>
      <div className="erp-stock-tools">
        <label><IconSearch/><input type="search" value={query} placeholder="Tìm kho, mã hàng…" aria-label="Tìm kho, mã hàng"
          onChange={e=>{search(e.target.value);move(0);}}/></label>
        <select aria-label="Lọc theo kho" value={store} onChange={e=>{choose(e.target.value);move(0);}}>
          <option value="">Tất cả kho</option>
          {(store&&!stores.includes(store)?[store,...stores]:stores).map(value=><option key={value}>{value}</option>)}
        </select>
        <div role="group" aria-label="Mức tồn">
          {(Object.keys(levels) as Level[]).map(value=><button key={value} aria-pressed={status===value}
            onClick={()=>{filter(value);move(0);}}>{levels[value]}{data && <small>{counts[value]}</small>}</button>)}
        </div>
      </div>
      {error ? <p role="alert">{error} <button onClick={reload}>Thử lại</button></p> :
        !data ? <p role="status">Đang tải tồn kho…</p> :
        !rows.length ? <p role="status">{data.rows.length?<>{'Không tìm thấy mặt hàng. '}
          <button onClick={()=>{choose('');search('');filter('all');move(0);}}>Xóa bộ lọc</button></>:
          <>Chưa có phiếu nhập xuất được xác nhận. {doc && <button onClick={()=>commands.execute(panelIdForDocType('inventory',movementId))}>Xem phiếu</button>}</>}</p> :
        <>
          <div key={start} className="erp-stock-scroll">
            <table aria-label="Số lượng tồn theo kho"><thead><tr>
              {(['warehouse','item','quantity'] as const).map((key,i)=><th key={key}
                className={i===2?'num':undefined} aria-sort={sort.key===key?sort.asc?'ascending':'descending':'none'}>
                <button onClick={()=>{order({key,asc:key!==sort.key || !sort.asc});move(0);}}>
                  {['Kho','Mã hàng','Số lượng tồn'][i]}{sort.key===key && (sort.asc?' ↑':' ↓')}
                </button>
              </th>)}
              <th>Đơn vị</th><th>Trạng thái</th>
            </tr></thead>
            <tbody>{visible.map(row=>{
              const key=pairKey(row);
              const info=items?.get(row.item);
              return <tr key={key} onClick={()=>select({key,direction:'',offset:0})}>
                <td>{row.warehouse}</td>
                <td><button className="erp-stock-link" aria-label={'Thẻ kho '+row.item+' tại '+row.warehouse}>{row.item}</button>{info?.name && <span className="erp-stock-name">{info.name}</span>}</td>
                <td className="num">{formatQuantity(row.quantity)}</td>
                <td>{info?.unit||'—'}</td>
                <td><span data-level={level(row.quantity)}>{levels[level(row.quantity)]}</span></td>
              </tr>;
            })}</tbody></table>
          </div>
          <Pager offset={start} total={rows.length} onChange={move}/>
        </>}
    </>}
  </section>;
}
