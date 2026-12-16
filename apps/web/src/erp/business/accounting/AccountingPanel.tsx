import {erpFetch} from '@openviet-framework/workbench';
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Alert, Button, Tag } from '@arco-design/web-react';
import { IconClose, IconRefresh } from '@arco-design/web-react/icon';
import { normalizeSearchText, DocumentDialog, showToolDetail, type WorkspacePanelProps, CurrencyField, LookupField, MoneyInput, useWorkbench } from '@openviet-framework/workbench';
import {Companies,useCompanyDirectory} from './Companies';
import {visibleMemo} from '../StockJournal';
import { Financial, JournalLines } from './Financial';
import { classes } from './charts';
import { ChartPicker } from './ChartPicker';
import { useAccountingReports } from './useAccountingReports';
import type {
  AccountRecord,
  AccountType,
  JournalEntryRecord,
} from './types';

interface DraftLine {
  account_code: string;
  debit: string;
  credit: string;
  description: string;
}

const DEFAULT_LINES: DraftLine[] = [
  { account_code: '', debit: '', credit: '', description: '' },
  { account_code: '', debit: '', credit: '', description: '' },
];

function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

type View = 'accounts' | 'journals' | 'trial-balance' | 'ledger' | 'financial';
type ListView = 'accounts' | 'journals';
const RowContext = React.createContext<()=>void>(()=>{});
function EntryRow({select,current,children}:React.PropsWithChildren<{select:()=>void;current:boolean}>) {
  const open = React.useContext(RowContext);
  return <tr className="erp-entry" data-current={current||undefined} tabIndex={0} onClick={()=>{select();open();}}
    onKeyDown={event=>{
      if(event.key==='Enter'||event.key===' '){event.preventDefault();select();open();}
    }}>{children}</tr>;
}
type AccountingViews = { details: Partial<Record<View,React.ReactNode>>; toolbar: React.ReactNode; pages: Record<View, React.ReactNode> };
const AccountingContext = React.createContext<AccountingViews | null>(null);

export function AccountingToolbar() {
  return <>{React.useContext(AccountingContext)?.toolbar}</>;
}

export function AccountingPanel({ view,api,params,containerApi }: WorkspacePanelProps & { view: View }) {
  const views = React.useContext(AccountingContext);
  const detail = views?.details[view];
  useEffect(()=>{
    if (params?.detailFor && !detail) api.close();
  },[params?.detailFor,detail,api]);
  if (params?.detailFor) return <aside className="panel erp-entry-detail" aria-label="Chi tiết">
    <header><strong>{view==='accounts'?'Tài khoản':'Bút toán nhật ký'}</strong>
      <button type="button" className="wb-icon-btn" aria-label="Đóng chi tiết" onClick={()=>api.close()}><IconClose/></button>
    </header>
    {detail}
  </aside>;
  return <RowContext.Provider value={()=>showToolDetail(containerApi,api)}>
    <div className="panel">{views?.pages[view]}</div>
  </RowContext.Provider>;
}

// Lists, detail panes and reports share the company and the current draft.
export function AccountingProvider({ children }: React.PropsWithChildren) {
  const directory=useCompanyDirectory();
  const {principal}=useWorkbench();
  const scope=JSON.stringify([principal?.tenant_id,principal?.user_id,directory?.current?.code]);
  return <CompanyAccounting key={scope}>{children}</CompanyAccounting>;
}

type UnconfirmedJournal =
  | {kind:'draft';key:string;payload:string}
  | {kind:'post'|'reverse';id:string;version:number};

function CompanyAccounting({ children }: React.PropsWithChildren) {
  const directory=useCompanyDirectory();
  const {authToken, principal,openSessionDialog,health}=useWorkbench();
  const baseId=useId();
  const company=directory?.current?.code??'';
  const canUse=!!(company && authToken && principal);

  const [creating,create]=useState<ListView>();
  const [selectedCode,selectCode]=useState('');
  const [selectedJournal,selectJournal]=useState('');
  const [journalSearch,searchJournals]=useState('');
  const [journalFilter,filterJournals]=useState('all');
  const [sme,setSme]=useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(()=>{
    if(feedback?.type!=='success')return;
    const timeout=setTimeout(()=>setFeedback(null),3000);
    return ()=>clearTimeout(timeout);
  },[feedback]);

  // Accounts state
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [acctCode, setAcctCode] = useState('');
  const [acctName, setAcctName] = useState('');
  const [acctType, setAcctType] = useState<AccountType>('asset');
  const [acctCurrency, setAcctCurrency] = useState('VND');

  const [revision,refreshFinancial]=useState(0);
  // Journals state
  const inFlight=React.useRef(false);
  const [pending,setPending]=useState<UnconfirmedJournal>();
  const journalRequest=React.useRef(0);
  useEffect(()=>{
    if(!pending)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[pending]);
  const [journals, setJournals] = useState<JournalEntryRecord[]>([]);
  const [postingDate, setPostingDate] = useState(localToday);
  const [memo, setMemo] = useState('');
  const [currency, setCurrency] = useState('VND');
  const [lines, setLines] = useState<DraftLine[]>(DEFAULT_LINES);
  const [reverseTarget, setReverseTarget] = useState<JournalEntryRecord | null>(null);
  const [reversalDate, setReversalDate] = useState('');
  const [reverseReason, setReverseReason] = useState('');

  const { reportPages, refreshReports } = useAccountingReports({
    baseId, company, accounts, token: canUse ? authToken : '',
    onError: (text) => setFeedback({ type: 'error', text }),
  });

  const authHeaders = useCallback(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    }),
    [authToken]
  );

  const loadAccounts = useCallback(async (signal?: AbortSignal) => {
    if (!canUse) return;
    const res = await erpFetch(
      `/api/accounting/accounts?company=${encodeURIComponent(company)}`,
      { headers: { Authorization: `Bearer ${authToken}` }, signal }
    );
    if (res.ok) {
      const records = (await res.json()) as AccountRecord[];
      if (!signal?.aborted) setAccounts(records);
    }
  }, [authToken, canUse, company]);

  const loadJournals = useCallback(async (signal?: AbortSignal) => {
    const revision=++journalRequest.current;
    if (!canUse) return;
    const res = await erpFetch(
      `/api/accounting/journals?company=${encodeURIComponent(company)}`,
      { headers: { Authorization: `Bearer ${authToken}` }, signal }
    );
    if (!res.ok) {if(!signal?.aborted && revision===journalRequest.current)setJournals([]);throw Error('Không đọc được nhật ký.');}
    const records = (await res.json()) as JournalEntryRecord[];
    if (!signal?.aborted && revision===journalRequest.current) setJournals(records);
  }, [authToken, canUse, company]);

  useEffect(() => {
    if (!canUse) return;
    const controller = new AbortController();
    void Promise.all([loadAccounts(controller.signal), loadJournals(controller.signal)]).catch((error) => {
      if (!controller.signal.aborted) setFeedback({ type: 'error', text: String(error) });
    });
    return () => controller.abort();
  }, [canUse, loadAccounts, loadJournals]);

  useEffect(()=>{
    const controller=new AbortController();
    function changed(event:Event){
      if((event as CustomEvent<string>).detail!==company)return;
      void loadJournals(controller.signal).catch(()=>{
        if(!controller.signal.aborted)setFeedback({type:'error',text:'Hãy làm mới danh sách bút toán.'});
      });
      refreshReports();
      refreshFinancial(n=>n+1);
    }
    window.addEventListener('ovf:stock-journal',changed);
    return ()=>{controller.abort();window.removeEventListener('ovf:stock-journal',changed);};
  },[company,loadJournals]);

  function clearReversal() {
    setReverseTarget(null);
    setReversalDate('');
    setReverseReason('');
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!canUse || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await erpFetch('/api/accounting/accounts', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          company_code: company,
          code: acctCode,
          name: acctName,
          account_type: acctType,
          currency: acctCurrency,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      create(undefined);
      setAcctCode('');
      setAcctName('');
      setFeedback({ type: 'success', text: `Đã tạo tài khoản ${body.code} — ${body.name}.` });
      await loadAccounts();
    } catch (err) {
      setFeedback({ type: 'error', text: String(err) });
    } finally {
      setBusy(false);
    }
  }

  function checkedEntry(entry:JournalEntryRecord,id?:string){
    if(!entry?.id || (id && entry.id!==id) || entry.tenant_id!==principal?.tenant_id ||
       entry.company_code!==company || !Number.isSafeInteger(entry.version) ||
       !['draft','posted','reversed'].includes(entry.status) || !Array.isArray(entry.lines))
      throw Error('Không xác nhận được bút toán của công ty này.');
    return entry;
  }

  async function refreshAfterReceipt(message:string){
    setPending(undefined);
    setFeedback({type:'success',text:message});
    refreshReports();
    refreshFinancial(n=>n+1);
    try{await loadJournals(AbortSignal.timeout(15000));}
    catch{setFeedback({type:'error',text:message+' Chưa cập nhật được danh sách. Hãy làm mới nhật ký.'});}
  }

  // A missing receipt never means that the ledger write failed. Only the draft
  // endpoint supports an identical replay. For post/reverse, read by ID instead.
  async function writeJournal(attempt:UnconfirmedJournal,body:string){
    if(!canUse || busy || inFlight.current)return;
    inFlight.current=true;
    setBusy(true);
    setFeedback(null);
    let uncertain=true;
    try{
      const path='/api/accounting/journals'+(attempt.kind==='draft'?'':'/'+encodeURIComponent(attempt.id)+'/'+attempt.kind);
      const headers:Record<string,string>=authHeaders();
      if(attempt.kind==='draft')headers['Idempotency-Key']=attempt.key;
      const res=await erpFetch(path,{method:'POST',headers,body,signal:AbortSignal.timeout(20000)});
      if(res.status>=400 && res.status<500 && res.status!==408)uncertain=false;
      const data=await res.json();
      if(!res.ok)throw Error(data?.message || 'HTTP '+res.status);
      let message:string;
      if(attempt.kind==='draft'){
        const saved=checkedEntry(data);
        message=saved.status==='draft'?'Đã lưu một bút toán nháp.':
          (saved.status==='posted'?'Bút toán đã ghi sổ ':'Bút toán đã đảo ')+(saved.entry_no??'')+'.';
        create(undefined);
        setMemo('');
        setLines(DEFAULT_LINES);
      }else if(attempt.kind==='post'){
        const saved=checkedEntry(data,attempt.id);
        if(saved.status!=='posted' || !saved.entry_no)throw Error('Chưa xác nhận được số chứng từ.');
        message='Đã ghi sổ '+saved.entry_no+'.';
      }else{
        const original=checkedEntry(data.original,attempt.id);
        const offset=checkedEntry(data.reversal);
        if(original.status!=='reversed' || original.reversed_by_id!==offset.id ||
           offset.reverses_id!==original.id || !offset.entry_no)throw Error('Chưa xác nhận được liên kết đảo.');
        message='Đã tạo bút toán đảo '+offset.entry_no+' ngày '+offset.posting_date+' cho '+original.entry_no+'.';
        clearReversal();
      }
      uncertain=false;
      await refreshAfterReceipt(message);
    }catch(err){
      if(uncertain){
        setPending(attempt);
        if(attempt.kind==='reverse')setReverseTarget(null);
      }else{
        setFeedback({type:'error',text:err instanceof Error?err.message:'Không xử lý được bút toán.'});
      }
    }finally{
      inFlight.current=false;
      setBusy(false);
    }
  }

  async function reconcileJournal(){
    if(!canUse || busy || inFlight.current || !pending || pending.kind==='draft')return;
    inFlight.current=true;
    setBusy(true);
    setFeedback(null);
    try{
      const read=async(id:string)=>{
        const path='/api/accounting/journals/'+encodeURIComponent(id)+'?company='+encodeURIComponent(company);
        const res=await erpFetch(path,{headers:authHeaders(),cache:'no-store',signal:AbortSignal.timeout(15000)});
        if(!res.ok)throw Error('Không đọc được bút toán (HTTP '+res.status+').');
        return checkedEntry(await res.json(),id);
      };
      const original=await read(pending.id);
      if(original.version<pending.version)throw Error('Chưa nhận được phiên bản hiện hành.');
      let message:string;
      if(original.status==='reversed' && original.reversed_by_id){
        const offset=await read(original.reversed_by_id);
        if(offset.reverses_id!==original.id || !offset.entry_no)throw Error('Không khớp bút toán đảo.');
        message='Bút toán '+original.entry_no+' đã đảo bằng '+offset.entry_no+'.';
        clearReversal();
      }else if(original.status==='posted' && original.entry_no){
        message='Bút toán '+original.entry_no+' đã ghi sổ, chưa đảo.';
        if(pending.kind==='reverse')setReverseTarget(original);
      }else if(original.status==='draft' && pending.kind==='post'){
        message='Máy chủ vẫn giữ bản nháp. Kiểm tra lại trước khi ghi sổ.';
      }else throw Error('Chưa xác minh được trạng thái.');
      await refreshAfterReceipt(message);
    }catch(err){
      setFeedback({type:'error',text:err instanceof Error && err.name==='Error'?err.message:'Chưa đối chiếu được. Kiểm tra kết nối.'});
    }finally{
      inFlight.current=false;
      setBusy(false);
    }
  }

  async function handleCreateJournal(e:React.FormEvent){
    e.preventDefault();
    if(pending && pending.kind!=='draft')return;
    const payload=pending?.payload??JSON.stringify({
      company_code:company,posting_date:postingDate,currency,memo,
      lines:lines.map(l=>({account_code:l.account_code,debit:l.debit||'0',credit:l.credit||'0',
        description:l.description||undefined})),
    });
    await writeJournal(pending??{kind:'draft',payload,key:crypto.randomUUID()},payload);
  }

  async function handlePost(je:JournalEntryRecord){
    if(pending || je.company_code!==company)return;
    await writeJournal({kind:'post',id:je.id,version:je.version},
      JSON.stringify({company_code:company,expected_version:je.version}));
  }

  async function handleReverse(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(pending || !reverseTarget || reverseTarget.company_code!==company)return;
    if(!reversalDate || reversalDate<reverseTarget.posting_date){
      setFeedback({type:'error',text:'Ngày đảo phải từ ngày ghi sổ '+reverseTarget.posting_date+' trở đi.'});
      return;
    }
    if(!reverseReason.trim()){
      setFeedback({type:'error',text:'Vui lòng nhập lý do đảo bút toán.'});
      return;
    }
    await writeJournal({kind:'reverse',id:reverseTarget.id,version:reverseTarget.version},
      JSON.stringify({company_code:company,expected_version:reverseTarget.version,
        reversal_date:reversalDate,reason:reverseReason.trim()}));
  }

  const toolbar = <>
    <strong>Kế toán & Sổ cái</strong>
    <div className="list-filters no-print">
      {directory&&<Companies directory={directory} busy={busy} canLeave={()=>{
        const draft=pending||acctName||acctCode||memo||lines.some(row=>row.account_code||row.debit||row.credit||row.description);
        return !draft||window.confirm('Biểu mẫu chưa lưu sẽ bị xóa khi đổi công ty hoặc lưu cơ cấu. Tiếp tục?');
      }}/>}
      {canUse && <ChartPicker sme={sme} setSme={setSme} key={company} company={company} accounts={accounts} busy={busy} setBusy={setBusy} reload={loadAccounts}/>}
    </div>
    {feedback && !creating && !reverseTarget && <Alert type={feedback.type} className="panel-alert no-print" content={feedback.text} />}
  </>;
  const login = authToken && principal && health?.documents_enabled ?
    <p role="status">Đang tải sổ kế toán…</p> : (
        <Alert
          type="info"
          content="Đăng nhập để sử dụng kế toán. Nếu tính năng chưa được bật, hãy liên hệ quản trị viên."
          action={
            health?.documents_enabled ? (
              <Button size="mini" type="primary" onClick={openSessionDialog}>
                Đăng nhập
              </Button>
            ) : undefined
          }
        />
  );
  const account = accounts.find(a=>a.code===selectedCode);
  const journal = journals.find(je=>je.id===selectedJournal);
  const details = !canUse ? {} : {
    accounts:account && <>
      <h3>{account.code} · {account.name}</h3>
      <dl><dt>Công ty</dt><dd>{account.company_code}</dd>
        <dt>Loại tài khoản</dt><dd>{classes[account.account_type]}</dd>
        <dt>Tiền tệ</dt><dd>{account.currency}</dd>
        <dt>Trạng thái</dt><dd>{account.is_active?'Đang dùng':'Ngưng'}</dd></dl>
    </>,
    journals:journal && <>
      <h3>{visibleMemo(journal.memo)}</h3>
      <p>{journal.entry_no || 'Chưa đánh số'} · {journal.posting_date} · {journal.currency}</p>
      <JournalLines lines={journal.lines} currency={journal.currency} accounts={accounts}/>
      <div className="panel-actions">
        <strong>{{draft:'Nháp',posted:'Đã ghi sổ',reversed:'Đã đảo'}[journal.status]}</strong>
      {!pending && journal.status === 'draft' && (
        <Button
          size="mini"
          type="primary"
          status="success"
          loading={busy}
          onClick={() => void handlePost(journal)}
        >
          Ghi sổ
        </Button>
      )}
      {!pending && journal.status === 'posted' && (
        <Button
          size="mini"
          status="danger"
          loading={busy}
          onClick={() => {
            setReverseTarget(journal);
            setReversalDate('');
            setReverseReason('');
            setFeedback(null);
          }}
        >
          Đảo bút toán
        </Button>
      )}

      </div>
    </>,
  };
  const query=normalizeSearchText(journalSearch.trim());
  const visibleJournals=journals.filter(j=>{
    const linked=visibleMemo(j.memo)!==j.memo;
    if(journalFilter==='stock' && !linked)return false;
    if(journalFilter==='payable' && !(linked&&j.lines.length===2))return false;
    if(journalFilter==='receivable' && !(linked&&j.lines.length===4))return false;
    return !query || normalizeSearchText([j.entry_no,visibleMemo(j.memo),...j.lines.map(l=>l.account_code)].join(' ')).includes(query);
  });
  const listHeader = (view:ListView,title:string) => <header className="erp-entry-tools">
    <strong>{title}</strong>
    {view==='journals' && <div className="erp-journal-filter">
      <input className="control" type="search" aria-label="Tìm bút toán" placeholder="Số đơn, phiếu, đối tác, tài khoản…" value={journalSearch} onChange={e=>searchJournals(e.target.value)}/>
      <select className="control" aria-label="Nguồn bút toán" value={journalFilter} onChange={e=>filterJournals(e.target.value)}>
        <option value="all">Tất cả</option><option value="stock">Từ kho</option>
        <option value="payable">Mua · Phải trả</option><option value="receivable">Bán · Phải thu</option>
      </select>
      <Button size="small" icon={<IconRefresh/>} aria-label="Làm mới nhật ký" onClick={()=>void loadJournals().catch(()=>setFeedback({type:'error',text:'Chưa tải được nhật ký.'}))}/>
    </div>}
    <Button size="small" type="primary" disabled={busy || (view==='journals' && !!pending && pending.kind!=='draft')} onClick={()=>{setFeedback(null);create(view);}}>
      {view==='journals' && pending?.kind==='draft'?'Mở nháp chờ xác nhận':'+ Tạo mới'}</Button>
  </header>;
  const error = feedback?.type==='error' && <Alert type="error" content={feedback.text}/>;
  const pages: Record<View, React.ReactNode> = !canUse ? {
    accounts: login, journals: login, 'trial-balance': login, ledger: login, financial: login,
  } : {
    'accounts': <>
      {listHeader('accounts','Hệ thống tài khoản')}
      {creating==='accounts' && <DocumentDialog title="Tạo tài khoản kế toán" busy={busy} close={()=>create(undefined)}>
      {error}
      <form className="erp-account-form" onSubmit={handleCreateAccount}>
        <input
          className="control control-inline"
          aria-label="Mã tài khoản" placeholder="Mã TK (vd: 111)"
          value={acctCode}
          onChange={(e) => setAcctCode(e.target.value)}
          required
        />
        <input
          className="control control-inline"
          aria-label="Tên tài khoản" placeholder="Tên tài khoản"
          value={acctName}
          onChange={(e) => setAcctName(e.target.value)}
          required
        />
        <select
          className="control control-inline"
          aria-label="Loại tài khoản" value={acctType}
          onChange={(e) => setAcctType(e.target.value as AccountType)}
        >
          <option value="asset">Tài sản</option>
          <option value="liability">Nợ phải trả</option>
          <option value="equity">Vốn chủ sở hữu</option>
          <option value="income">Doanh thu</option>
          <option value="expense">Chi phí</option>
          <option value="closing">Kết chuyển (911)</option>
        </select>
        <div style={{width:112}}><CurrencyField label="Tiền tệ tài khoản" value={acctCurrency} onChange={setAcctCurrency} required/></div>
        <Button htmlType="submit" type="primary" size="small" loading={busy}>
          Lưu tài khoản
        </Button>
      </form>
      </DocumentDialog>}

      <div className="schema-table-wrap">
        <table className="schema-table">
          <caption className="visually-hidden">Danh mục tài khoản công ty {company}</caption>
          <thead>
            <tr>
              <th scope="col">Mã TK</th>
              <th scope="col">Tên tài khoản</th>
              <th scope="col">Loại</th>
              <th scope="col">Tiền tệ</th>
              <th scope="col">Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {accounts.length === 0 ? (
              <tr>
                <td colSpan={5} className="table-empty-cell">
                  Chưa có tài khoản nào cho công ty {company}.
                </td>
              </tr>
            ) : (
              accounts.map((a) => (
                <EntryRow key={a.code} current={selectedCode===a.code} select={()=>selectCode(a.code)}>
                  <td>
                    <code>{a.code}</code>
                  </td>
                  <td>{a.name}</td>
                  <td>
                    <Tag size="small">{classes[a.account_type]}</Tag>
                  </td>
                  <td>{a.currency}</td>
                  <td>{a.is_active ? 'Đang dùng' : 'Ngưng'}</td>
                </EntryRow>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>,

    'journals': <>
      {listHeader('journals','Bút toán nhật ký')}
      {pending && !creating && <div role="alert">
        {pending.kind==='draft'?'Chưa xác nhận lưu nháp. Mở lại nháp để gửi đúng yêu cầu cũ.':<>
          Chưa xác nhận {pending.kind==='post'?'ghi sổ':'đảo sổ'}. Kiểm tra trước khi thao tác tiếp.
          <Button size="small" loading={busy} onClick={()=>void reconcileJournal()}>Đối chiếu bút toán</Button>
        </>}
      </div>}
      {journals.length>=100 && <small>Đang lọc trên 100 bút toán gần nhất. Xem sổ cái để tra cứu các kỳ trước.</small>}
      {creating==='journals' && <DocumentDialog title="Tạo bút toán nháp" busy={busy} close={()=>create(undefined)}>
      {error}
      <form className="metadata-form erp-journal-form" onSubmit={handleCreateJournal}>
        {pending?.kind==='draft' && <p role="alert">Chưa xác nhận lưu nháp. Lưu lại để nhận đúng bút toán đã gửi.</p>}
        <fieldset className="form-fieldset" disabled={busy || !!pending}>
          <legend className="form-legend">Tổng Nợ phải bằng tổng Có</legend>
          <div className="inline-create-bar">
            <label htmlFor={`${baseId}-posting-date`} className="field-label">
              Ngày ghi sổ
            </label>
            <input
              id={`${baseId}-posting-date`}
              type="date"
              className="control control-inline"
              value={postingDate}
              onChange={(e) => setPostingDate(e.target.value)}
              required
            />
            <div style={{width:112}}><CurrencyField label="Tiền tệ bút toán" value={currency} onChange={code=>{
                if(code!==currency)setLines(prev=>prev.map(row=>({...row,account_code:''})));
                setCurrency(code);
              }} required/></div>
            <input
              className="control"
              style={{ flex: 1, minWidth: 220 }}
              placeholder="Diễn giải bút toán..."
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              required
            />
          </div>
          <div className="schema-table-wrap" style={{ marginTop: 10 }}>
            <table className="schema-table child-table">
              <thead>
                <tr>
                  <th scope="col">Mã TK</th>
                  <th scope="col">Nợ</th>
                  <th scope="col">Có</th>
                  <th scope="col">Diễn giải dòng</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, i) => (
                  <tr key={i}>
                    <td>
                      <LookupField className="control child-cell-control" placeholder="Mã hoặc tên tài khoản" required
                        label={'Tài khoản dòng '+(i+1)} value={line.account_code}
                        options={accounts.filter(a=>a.is_active && a.account_type!=='closing' && a.company_code===company && a.currency===currency)
                          .map(a=>({value:a.code,label:a.code,hint:a.name}))}
                        onChange={code=>setLines(prev=>prev.map((row,idx)=>idx===i?{...row,account_code:code}:row))}/>
                    </td>
                    <td>
                      <MoneyInput className="control control-mono child-cell-control" currency={currency}
                        aria-label={'Nợ dòng '+(i+1)} value={line.debit}
                        onValue={value=>setLines(prev=>prev.map((row,idx)=>idx===i?{...row,debit:value}:row))}/>
                    </td>
                    <td>
                      <MoneyInput className="control control-mono child-cell-control" currency={currency}
                        aria-label={'Có dòng '+(i+1)} value={line.credit}
                        onValue={value=>setLines(prev=>prev.map((row,idx)=>idx===i?{...row,credit:value}:row))}/>
                    </td>
                    <td>
                      <input
                        className="control child-cell-control"
                        value={line.description}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((row, idx) =>
                              idx === i ? { ...row, description: e.target.value } : row
                            )
                          )
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-actions" style={{ marginTop: 10 }}>
            <Button
              htmlType="button"
              size="small"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  { account_code: '', debit: '', credit: '', description: '' },
                ])
              }
            >
              + Thêm dòng
            </Button>
            {!pending && <Button htmlType="submit" type="primary" size="small" loading={busy}>
              Lưu bút toán nháp
            </Button>}
          </div>
        </fieldset>
        {pending?.kind==='draft' && <div className="form-actions">
          <Button htmlType="button" disabled={busy} onClick={()=>{
            if(!window.confirm('Chỉ bỏ nội dung đang nhập. Bút toán có thể đã được lưu trên máy chủ. Bạn đã kiểm tra nhật ký?'))return;
            setPending(undefined);setFeedback(null);setMemo('');setLines(DEFAULT_LINES);create(undefined);
          }}>Bỏ sau khi kiểm tra</Button>
          <Button htmlType="submit" type="primary" size="small" loading={busy}>Lưu bút toán nháp</Button>
        </div>}
      </form>

      </DocumentDialog>}
      {reverseTarget && (
        <DocumentDialog title="Đảo bút toán" busy={busy} close={clearReversal}>
        {error}
        <form className="metadata-form erp-reversal-form no-print" onSubmit={handleReverse}>
          <fieldset className="form-fieldset" disabled={busy}>
            <legend className="form-legend">
              Đảo bút toán <code>{reverseTarget.entry_no}</code> · Ngày ghi sổ {reverseTarget.posting_date}
            </legend>
            <div className="workflow-comment-bar">
              <label htmlFor={`${baseId}-reversal-date`} className="field-label">
                Ngày đảo
              </label>
              <input
                id={`${baseId}-reversal-date`}
                className="control control-inline"
                type="date"
                min={reverseTarget.posting_date}
                value={reversalDate}
                onChange={(e) => setReversalDate(e.target.value)}
                required
              />
              <label htmlFor={`${baseId}-reverse-reason`} className="field-label">
                Lý do đảo
              </label>
              <input
                id={`${baseId}-reverse-reason`}
                className="control control-inline workflow-comment-input"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                required
              />
              <Button htmlType="submit" size="small" status="danger" type="primary" loading={busy}>
                Xác nhận đảo sổ{reversalDate && ` ngày ${reversalDate}`}
              </Button>
              <Button htmlType="button" size="small" onClick={clearReversal}>
                Hủy
              </Button>
            </div>
          </fieldset>
        </form>
        </DocumentDialog>
      )}

      <div className="schema-table-wrap">
        <table className="schema-table">
          <caption className="visually-hidden">Danh sách bút toán nhật ký ({company})</caption>
          <thead>
            <tr>
              <th scope="col">Số chứng từ</th>
              <th scope="col">Ngày ghi sổ</th>
              <th scope="col">Diễn giải</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Tiền tệ</th>
            </tr>
          </thead>
          <tbody>
            {!visibleJournals.length && <tr><td colSpan={5} className="table-empty-cell">{journals.length?'Không có bút toán phù hợp.':'Chưa có bút toán.'}</td></tr>}
            {visibleJournals.map((je) => (
              <EntryRow key={je.id} current={selectedJournal===je.id} select={()=>selectJournal(je.id)}>
                <td>
                  <code>{je.entry_no ?? 'Nháp'}</code>
                </td>
                <td>{je.posting_date}</td>
                <td>{visibleMemo(je.memo)}</td>
                <td>
                  <Tag
                    size="small"
                    color={
                      je.status === 'posted'
                        ? 'green'
                        : je.status === 'reversed'
                          ? 'red'
                          : 'orange'
                    }
                  >
                    {{draft:'Nháp',posted:'Đã ghi sổ',reversed:'Đã đảo'}[je.status]}
                  </Tag>
                </td>
                <td>{je.currency}</td>
              </EntryRow>
            ))}
          </tbody>
        </table>
      </div>
    </>,

    financial:<Financial companies={directory?.rows??[]} sme={sme} setSme={setSme} key={company} company={company} accounts={accounts} revision={revision}
      journals={journals} reload={loadJournals} busy={busy} setBusy={setBusy}/>,
    ...reportPages,
  };

  return <AccountingContext.Provider value={{ toolbar, pages, details }}>{children}</AccountingContext.Provider>;
}
