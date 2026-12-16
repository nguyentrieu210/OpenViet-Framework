import {useEffect,useMemo,useState,type ComponentProps} from 'react';
import {IconDownload,IconRefresh,IconSearch,IconStorage} from '@arco-design/web-react/icon';
import {csvCell,downloadBlob,normalizeSearchText,useWorkbench,type WorkspacePanel} from '@openviet-framework/workbench';
import {useCompanyDirectory} from './accounting/Companies';
import type {TrialBalanceReport} from './accounting/types';
import {useAccountingReport} from './accounting/useAccountingReports';
import {reportUrls} from './accounting/reportUrls';
import {formatQuantity,level,pageSize,type Balance} from './inventory';
import {Pager} from './StockBalances';
import {expiryStatus,sumAmounts} from './stockMath';
import './inventory.css';

type Lot = Balance & {
  lot_no:string; expiry_date:string|null; shortage:boolean; mixed_expiry:boolean;
  opening:string; received:string; issued:string;
  opening_value:string|null; receipts:string; cost:string|null; value:string|null;
};
type Period = {from:string;to:string;rows:Lot[];value:string|null;movements:number};
type Props=ComponentProps<WorkspacePanel['component']>;
const labels={all:'Tất cả lô',shortage:'Từng âm kho',mixed:'Hạn dùng mâu thuẫn',expired:'Đã quá hạn',soon:'Còn tối đa 30 ngày'};
const headings=['Kho','Mã hàng','Số lô','Hạn dùng','Đầu kỳ','Nhập','Xuất','Cuối kỳ'];
const dateLabel=(s:string)=>s.split('-').reverse().join('/');
const fmt=(s:string|null)=>s===null?'—':formatQuantity(s);
function warning(row:Lot,to:string) {
  const expiry=level(row.quantity)==='positive' && row.expiry_date ? expiryStatus(row.expiry_date,to):'';
  return {shortage:row.shortage,mixed:row.mixed_expiry,expired:expiry==='expired',soon:expiry==='soon'};
}
function download(rows:Lot[],range:Period) {
  const lines=rows.map(r=>[...[r.warehouse,r.item,r.lot_no,r.expiry_date??''].map(x=>csvCell(x)),
    ...[r.opening,r.received,r.issued,r.quantity,r.opening_value,r.receipts,r.cost,r.value].map(x=>x===null?'':csvCell(x,'decimal')),
    csvCell(r.shortage?'Từng âm kho':''),csvCell(r.mixed_expiry?'Hạn dùng mâu thuẫn':'')].join(','));
  const header=[...headings,'Giá trị đầu kỳ','Giá trị nhập','Giá vốn xuất','Giá trị cuối kỳ','Tồn âm','Hạn dùng khác nhau'].join(',');
  downloadBlob(new Blob(['\uFEFF',[header,...lines].join('\r\n')],{type:'text/csv;charset=utf-8'}),'nhap-xuat-ton-'+range.from+'-'+range.to+'.csv');
}

function Reconcile({data,company,revision}:{data:Period;company:string;revision:number}){
  const {authToken,principal}=useWorkbench();
  const [codes,choose]=useState<string[]>([]);
  const url=reportUrls(company,data.to,'','','').trialUrl;
  const result=useAccountingReport<TrialBalanceReport>(url,authToken,revision);
  if(result?.error)return <p role="alert">Không đọc được bảng cân đối phát sinh. {result.error}</p>;
  if(!result?.data)return <p role="status">Đang tải số dư sổ cái…</p>;
  const trial=result.data;
  if(!trial.balanced)return <p role="alert">Bảng cân đối phát sinh chưa cân. Hãy kiểm tra sổ trước khi đối chiếu.</p>;
  if(trial.company_code!==company || trial.as_of!==data.to || trial.tenant_id!==principal?.tenant_id)
    return <p role="alert">Không trùng công ty, tổ chức hoặc ngày chốt sổ.</p>;
  const accounts=trial.rows.filter(r=>r.currency==='VND' && r.account_type==='asset');
  const selected=accounts.filter(r=>codes.includes(r.account_code));
  const ledger=sumAmounts(selected.map(r=>r.net_balance));
  const delta=data.value!==null && selected.length?sumAmounts([data.value,ledger.startsWith('-')?ledger.slice(1):'-'+ledger]):null;
  return <section className="erp-reconcile">
    <header><strong>Đối chiếu đến {dateLabel(data.to)}</strong><span>{company} · VND</span>
      <span>Kho {fmt(data.value)}</span><span>Sổ cái {selected.length?fmt(ledger):'—'}</span>
      <strong className="erp-stock-total" data-level={delta===null?'':delta==='0'?'positive':'negative'}>Kho − sổ {fmt(delta)}</strong>
    </header>
    {!accounts.length?<small>Chưa có tài khoản tài sản VND phát sinh đến ngày này.</small>:<>
      <small>Chọn các tài khoản kho đã phát sinh. So sánh toàn bộ phiếu được phép xem với số dư đã ghi sổ của công ty, không áp dụng bộ lọc bảng bên dưới.</small>
      <div>{accounts.map(a=><label key={a.account_code}><input type="checkbox" checked={codes.includes(a.account_code)}
        onChange={e=>choose(e.target.checked?[...codes,a.account_code]:codes.filter(c=>c!==a.account_code))}/>
        {a.account_code} · {a.account_name} <strong>{fmt(a.net_balance)}</strong></label>)}</div>
    </>}
  </section>;
}

export function StockPeriod(props:Props){return <Report {...props}/>;}
export function StockLedger(props:Props){return <Report {...props} ledger/>;}
function Report({api,ledger=false}:Props & {ledger?:boolean}) {
  const {authToken,principal,workspaceActive,lastRealtimeEvent,openSessionDialog}=useWorkbench();
  const company=useCompanyDirectory()?.current?.code;
  const [today]=useState(()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date()));
  const [from,start]=useState(today.slice(0,8)+'01');
  const [to,end]=useState(today);
  const [search,find]=useState('');
  const [filter,select]=useState<keyof typeof labels>('all');
  const [amounts,switchMode]=useState(ledger);
  const [offset,move]=useState(0);
  const [revision,refresh]=useState(0);
  const valid=from && to && from<=to;
  const url=valid?'/api/erp/inventory/period?'+new URLSearchParams({from,to}):null;
  const result=useAccountingReport<Period>(url,authToken,revision);
  const data=result?.data;
  useEffect(()=>{
    const sub=api.onDidVisibilityChange(e=>{if(e.isVisible)refresh(n=>n+1);});
    return ()=>sub.dispose();
  },[api]);
  useEffect(()=>{
    if(!workspaceActive || lastRealtimeEvent?.app!=='inventory' || lastRealtimeEvent.doctype!=='StockMovement')return;
    const timer=setTimeout(()=>refresh(n=>n+1),300);
    return ()=>clearTimeout(timer);
  },[workspaceActive,lastRealtimeEvent]);
  useEffect(()=>move(0),[from,to,filter,search,revision]);
  const rows=useMemo(()=>{
    const q=normalizeSearchText(search.trim());
    return (data?.rows??[]).filter(r=>(filter==='all'||warning(r,to)[filter]) &&
      (!q || normalizeSearchText([r.warehouse,r.item,r.lot_no].join(' ')).includes(q)));
  },[data,filter,search,to]);
  if(!authToken||!principal)return <button onClick={openSessionDialog}>Đăng nhập để xem báo cáo</button>;
  return <main className="erp-stock erp-stock-period">
    <header><h2><IconStorage/>{ledger?'Đối chiếu kho và sổ cái':'Nhập xuất tồn'}</h2>
      {data && <span>{data.movements} phiếu trong kỳ · Tồn cuối {fmt(data.value)} ₫</span>}
      <div><button title="Làm mới báo cáo" aria-label="Làm mới báo cáo" onClick={()=>refresh(n=>n+1)}><IconRefresh/></button>
      <button disabled={!rows.length} onClick={()=>data && download(rows,data)}><IconDownload/>Xuất CSV</button></div>
    </header>
    <div className="erp-stock-tools">
      <label>Từ<input type="date" value={from} onChange={e=>start(e.target.value)}/></label>
      <label>Đến<input type="date" value={to} onChange={e=>end(e.target.value)}/></label>
      <div role="group" aria-label="Chỉ tiêu">{['Số lượng','Giá trị (₫)'].map((s,i)=>
        <button key={s} aria-pressed={amounts===!!i} onClick={()=>switchMode(!!i)}>{s}</button>)}</div>
    </div>
    {data && (data.from!==from || data.to!==to) ? <p role="alert">Kỳ báo cáo không hợp lệ.</p> : !valid?<p role="alert">Chọn ngày bắt đầu không sau ngày kết thúc.</p>:result?.error?<p role="alert">{result.error}</p>:
    !data?<p role="status">Đang tổng hợp…</p>:<>
      {ledger && company && <Reconcile key={company} data={data} company={company} revision={revision}/>}
      {data.value===null && <strong role="alert">Có lô từng âm kho. Chưa thể tính đủ giá vốn và tổng giá trị tồn.</strong>}
      <div className="erp-stock-tools">
        <label><IconSearch/><input aria-label="Tìm kho, mã hàng, số lô" placeholder="Tìm kho, mã hàng, số lô" value={search} onChange={e=>find(e.target.value)}/></label>
        <select aria-label="Cảnh báo lô" value={filter} onChange={e=>select(e.target.value as keyof typeof labels)}>
          {Object.entries(labels).map(([key,s])=><option key={key} value={key}>{s}</option>)}
        </select><span>{rows.length} dòng</span>
      </div>
      <div className="erp-stock-scroll"><table aria-label="Nhập xuất tồn theo lô">
        <thead><tr>{headings.map((s,i)=><th key={s} className={i>=4?'num':''}>{amounts&&i===6?'Giá vốn xuất':s}</th>)}</tr></thead>
        <tbody>{rows.slice(offset,offset+pageSize).map(r=>{
          const w=warning(r,to);
          const cells=amounts?[r.opening_value,r.receipts,r.cost,r.value]:[r.opening,r.received,r.issued,r.quantity];
          return <tr key={JSON.stringify([r.warehouse,r.item,r.lot_no])}>
            <td>{r.warehouse}</td><td>{r.item}</td><td>{r.lot_no||'—'} {w.shortage && <span data-level="negative">Từng âm kho</span>}</td>
            <td>{w.mixed?<span data-level="negative">Nhiều hạn dùng</span>:r.expiry_date?<span data-level={w.expired?'negative':w.soon?'positive':''}>
              {dateLabel(r.expiry_date)} {w.expired?'· Quá hạn':w.soon?'· Sắp hết hạn':''}</span>:'—'}</td>
            {cells.map((x,i)=><td key={i} className="num">{fmt(x)}</td>)}</tr>;
        })}</tbody></table>
        {!rows.length && <p>{filter==='all'&&!search?'Chưa có tồn đầu kỳ hay phiếu đã xác nhận trong kỳ.':'Không có lô phù hợp.'}</p>}
      </div>
      <Pager offset={offset} total={rows.length} onChange={move}/>
      <small>Giá vốn tạm tính theo bình quân sau mỗi lần nhập của từng kho, mặt hàng và lô. Hạn dùng tính đến cuối kỳ. Báo cáo không ghi sổ.</small>
    </>}
  </main>;
}
