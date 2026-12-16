import {erpFetch} from '@openviet-framework/workbench';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconBook,IconRefresh} from '@arco-design/web-react/icon';
import {principalHasRole,useWorkbench,type DocumentRecord} from '@openviet-framework/workbench';
import {useCompanyDirectory} from './accounting/Companies';
import type {AccountRecord,AccountType,JournalEntryRecord} from './accounting/types';
import {formatQuantity} from './inventory';

type Source={
  movement:string;version:number;number:string;order:string;reference:string;
  date:string;inbound:boolean;party:string;item:string;warehouse:string;
  quantity:string;amount:string;cost:string|null;
};
type Plan={source:Source;accounts:AccountRecord[]};
type Result=Plan|{journal:JournalEntryRecord};
type Key='inventory'|'settlement'|'income'|'cost';
type Row={key:Key;label:string;category:AccountType;side:'Nợ'|'Có';value:string;hint:string};
function entries(s:Source):Row[]{
  const stock:Row={key:'inventory',label:'Kho',category:'asset',side:'Nợ',value:s.amount,hint:'156'};
  if(s.inbound)return [stock,{key:'settlement',label:'Phải trả',category:'liability',side:'Có',value:s.amount,hint:'331'}];
  return [
    {key:'settlement',label:'Phải thu',category:'asset',side:'Nợ',value:s.amount,hint:'131'},
    {key:'income',label:'Doanh thu',category:'income',side:'Có',value:s.amount,hint:'511'},
    {key:'cost',label:'Giá vốn',category:'expense',side:'Nợ',value:s.cost!,hint:'632'},
    {...stock,side:'Có',value:s.cost!},
  ];
}
function options(accounts:AccountRecord[],row:Row){
  return accounts.filter(a=>a.is_active && a.currency==='VND' && a.account_type===row.category);
}
function visibleMemo(memo:string){
  return memo.replace(/^\[Kho:[0-9a-f-]{36}\] /,'');
}
export {visibleMemo};

export function StockJournal({record}:{record:DocumentRecord}){
  const company=useCompanyDirectory()?.current?.code;
  const {workspaces,authToken,principal}=useWorkbench();
  if(!company || !authToken || !principal || !workspaces?.some(w=>w.id==='accounting') ||
    !['submitted','cancelled'].includes(record.status))return null;
  const ref=record.data.reference;
  if(typeof ref!=='string'||!ref.startsWith(record.data.direction==='Nhập'?'PO-':'SO-'))return null;
  return <JournalAction key={JSON.stringify([company,record.id,record.version,principal.tenant_id,principal.user_id])}
    company={company} record={record}/>;
}

function JournalAction({company,record}:{company:string;record:DocumentRecord}){
  const {authToken,principal}=useWorkbench();
  const path='/api/accounting/stock-journals/'+encodeURIComponent(record.id);
  const [open,toggle]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  const [result,show]=useState<Result>();
  const [mapping,select]=useState<Partial<Record<Key,string>>>({});
  const [confirm,ask]=useState(false);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[authToken]);
  const plan=result && 'source' in result?result:undefined;
  const journal=result && 'journal' in result?result.journal:undefined;
  const rows=plan?entries(plan.source):[];
  const canDraft=principalHasRole(principal,'admin')||principalHasRole(principal,'editor');
  const canPost=principalHasRole(principal,'admin')||principalHasRole(principal,'approver');
  const sameAccount=!!mapping.inventory && mapping.inventory===mapping.settlement;
  const ready=rows.every(row=>!!mapping[row.key])&&!sameAccount;
  async function run(action:'preview'|'draft'|'post'){
    if(pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);fail('');ask(false);
    const preview=action==='preview';
    if(preview)show(undefined);
    try{
      const url=preview?path+'?'+new URLSearchParams({company}):action==='draft'?path:
        '/api/accounting/journals/'+encodeURIComponent(journal!.id)+'/post';
      const response=await erpFetch(url,{method:preview?'GET':'POST',cache:'no-store',
        headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},
        body:preview?undefined:JSON.stringify(action==='draft'?{company,source:plan!.source,accounts:mapping}:
          {company_code:company,expected_version:journal!.version}),
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(18000)])});
      const data=await response.json().catch(()=>null);
      if(controller.signal.aborted)return;
      if(!response.ok){
        if(response.status===403)throw Error('Bạn chưa được cấp quyền thao tác với sổ của công ty này.');
        if(response.status===409)throw Error('Phiếu, giá vốn hoặc bút toán đã thay đổi. Hãy làm mới để kiểm tra.');
        throw Error(response.status===422&&typeof data?.message==='string'?data.message:'Không thể xử lý bút toán. Hãy kiểm tra đơn và kỳ ghi sổ.');
      }
      const next:Result=preview?data:{journal:data};
      if('source' in next){
        const s=next.source;
        if(s.movement!==record.id || s.version!==record.version || s.reference!==record.data.reference ||
          (!s.inbound&&!s.cost) || !next.accounts.every(a=>a.company_code===company && a.tenant_id===principal?.tenant_id))
          throw Error('Dữ liệu nguồn đã thay đổi. Mở lại phiếu để kiểm tra.');
        const defaults:Partial<Record<Key,string>>={};
        for(const row of entries(s)){
          if(options(next.accounts,row).some(a=>a.code===row.hint))defaults[row.key]=row.hint;
        }
        select(defaults);
      }else{
        const j=next.journal;
        if(j.company_code!==company || j.tenant_id!==principal?.tenant_id || !j.memo.startsWith('[Kho:'+record.id+'] '))
          throw Error('Không xác nhận được nguồn của bút toán.');
        if(!preview)window.dispatchEvent(new CustomEvent('ovf:stock-journal',{detail:company}));
      }
      show(next);
    }catch(e){
      if(!controller.signal.aborted)fail(e instanceof Error && !(e instanceof TypeError || e instanceof DOMException)?e.message:
        'Chưa nhận được kết quả. Làm mới để kiểm tra trước khi thử lại.');
    }finally{pending.current=null;setBusy(false);}
  }
  return <>
    <Button size="small" icon={<IconBook/>} aria-expanded={open} disabled={busy}
      onClick={()=>{toggle(!open);if(!open)void run('preview')}}>{record.status==='cancelled'?'Kiểm tra bút toán':'Hạch toán'}</Button>
    {open && <section className="erp-stock-journal" aria-label="Hạch toán phiếu kho">
      <header><strong>{journal?{draft:'Bản nháp',posted:'Đã ghi sổ',reversed:'Đã đảo'}[journal.status]:'Định khoản'}</strong>
        <span>{company} · VND</span><Button size="mini" type="text" icon={<IconRefresh/>} aria-label="Làm mới bút toán" loading={busy} onClick={()=>void run('preview')}/></header>
      {error && <span role="alert">{error}</span>}
      {plan && <>
        <span>{plan.source.inbound?'Nhà cung cấp':'Khách hàng'} · <strong>{plan.source.party}</strong> · {plan.source.date.split('-').reverse().join('/')}</span>
        {rows.map(row=><label key={row.key}>
          <span>{row.side} · {row.label}</span>
          <select value={mapping[row.key]??''} disabled={busy} aria-label={row.label} onChange={e=>select({...mapping,[row.key]:e.target.value})}>
            <option value="">Chọn tài khoản</option>
            {options(plan.accounts,row).map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </select>
          <b>{formatQuantity(row.value)}</b>
        </label>)}
        {sameAccount && <span role="alert">Chọn tài khoản công nợ khác tài khoản kho.</span>}
        {rows.some(r=>options(plan.accounts,r).length===0)?<small>Thiếu tài khoản VND. Mở Kế toán và kiểm tra hệ thống tài khoản.</small>:
          <small>Giá theo đơn, chưa tách thuế hay ghi nhận thanh toán. Kiểm tra tài khoản trước khi lưu.</small>}
        {canDraft && <Button type="primary" size="small" loading={busy} disabled={!ready || !!error} onClick={()=>void run('draft')}>Tạo bút toán nháp</Button>}
      </>}
      {journal && <>
        <span>{journal.entry_no && <strong>{journal.entry_no} · </strong>}{visibleMemo(journal.memo)}</span>
        <table><thead><tr><th>Tài khoản</th><th>Nợ</th><th>Có</th></tr></thead>
          <tbody>{journal.lines.map(l=><tr key={l.line_no}><td>{l.account_code}</td><td>{formatQuantity(l.debit)}</td><td>{formatQuantity(l.credit)}</td></tr>)}</tbody>
        </table>
        {record.status==='cancelled' && journal.status!=='reversed' && <span role="alert">{journal.status==='posted'?'Phiếu đã hủy. Kiểm tra và đảo bút toán trong Nhật ký.':'Phiếu đã hủy. Bản nháp này không thể ghi sổ.'}</span>}
        {journal.status==='draft' && record.status==='submitted' && canPost && (confirm?
          <footer><span>Ghi vào sổ {company}?</span><Button size="mini" onClick={()=>ask(false)}>Hủy</Button>
          <Button size="mini" type="primary" onClick={()=>void run('post')}>Xác nhận ghi sổ</Button></footer>:
          <Button type="primary" size="small" disabled={!!error} loading={busy} onClick={()=>ask(true)}>Ghi sổ</Button>)}
      </>}
    </section>}
  </>;
}
