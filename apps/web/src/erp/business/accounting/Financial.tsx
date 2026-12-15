import {erpFetch} from '@openviet-framework/workbench';
import {useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconDownload,IconRefresh} from '@arco-design/web-react/icon';
import {GroupSheet,type GroupData} from './GroupSheet';
import type {Company} from './Companies';
import {CurrencyField,csvCell,DocumentDialog,downloadBlob,formatMoney,panelKey,principalHasRole,useWorkbench} from '@openviet-framework/workbench';
import {useAccountingReport} from './useAccountingReports';
import type {AccountRecord,JournalEntryRecord,JournalLineRecord} from './types';
import './financial.css';

type Line=Omit<JournalLineRecord,'line_no'>;
type Report=GroupData & {
  company_code:string;currency:string;entries:number;from:string;to:string;
  income:Record<string,string>;position:Record<string,string>;warning:string|null;
  closing:Line[];breakdown:{code:string;name:string;activity:string;ending:string}[];
};
type Props={
  companies:Company[];
  sme:boolean;setSme:(value:boolean)=>void;
  company:string;accounts:AccountRecord[];journals:JournalEntryRecord[];revision:number;
  busy:boolean;setBusy:(flag:boolean)=>void;reload:()=>Promise<void>;
};

export function JournalLines({lines,currency,accounts}:{lines:Line[];currency:string;accounts:AccountRecord[]}) {
  return <table className="erp-figures"><thead><tr><th>Tài khoản</th><th>Nợ</th><th>Có</th></tr></thead>
    <tbody>{lines.map((line,i)=><tr key={i}>
      <td>{line.account_code} · {accounts.find(a=>a.code===line.account_code)?.name}</td>
      <td>{formatMoney(line.debit,currency)}</td><td>{formatMoney(line.credit,currency)}</td>
    </tr>)}</tbody></table>;
}

const tabs=['Kết quả kinh doanh','Tình hình tài chính','Đối chiếu tài khoản'];
type Metric=[string,string,string];
const position:Metric[]=[['','Tài sản thuần theo nhóm tài khoản','assets'],['','Nợ phải trả','liabilities'],
  ['','Vốn chủ sở hữu đã ghi sổ','equity'],['','Kết quả chưa kết chuyển','outstanding'],
  ['','Số dư Có thuần TK 911','transit'],['','Tổng nguồn vốn','funding']];
function income(sme:boolean):Metric[]{
  return [
    ['01','Doanh thu bán hàng và dịch vụ','sales'],['02','Giảm trừ doanh thu','discounts'],
    ['10','Doanh thu thuần','net_sales'],['11','Giá vốn','cost'],['20','Lợi nhuận gộp','gross'],
    [sme?'21':'22','Doanh thu tài chính','finance_income'],[sme?'22':'23','Chi phí tài chính','finance_cost'],
    [sme?'':'25','Chi phí bán hàng','selling'],[sme?'24':'26',sme?'Chi phí quản lý kinh doanh':'Chi phí quản lý doanh nghiệp','admin'],
    ['30','Lợi nhuận kinh doanh','operating'],['31','Thu nhập khác','other_income'],['32','Chi phí khác','other_cost'],
    ['40','Lợi nhuận khác','other'],['50','Lợi nhuận trước thuế','before_tax'],
    [sme?'51':'','Tổng chi phí thuế TNDN đã ghi sổ','tax'],['60','Lợi nhuận sau thuế','profit'],
  ];
}
function day(){
  const t=new Date();
  return new Date(t.getTime()-t.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function sameDraft(je:JournalEntryRecord,report:Report) {
  return je.status==='draft' && je.currency===report.currency && je.company_code===report.company_code &&
    je.posting_date===report.to && je.lines.length===report.closing.length &&
    je.lines.every((line,i)=>{
      const item=report.closing[i];
      return line.account_code===item.account_code && line.debit===item.debit && line.credit===item.credit;
    });
}

export function Financial({companies,sme,setSme,company,accounts,journals,revision,busy,setBusy,reload}:Props) {
  const {authToken,principal,commands}=useWorkbench();
  const currencies=[...new Set(accounts.filter(a=>a.company_code===company).map(a=>a.currency))].sort();
  const [unit,select]=useState('');
  const [consolidate,toggle]=useState(false);
  const hasChildren=companies.some(c=>c.parent===company);
  const group=hasChildren&&consolidate;
  const defaultUnit=currencies.includes('VND')?'VND':currencies[0];
  const [groupUnit,changeGroupUnit]=useState('');
  const currency=group?groupUnit:currencies.includes(unit)?unit:defaultUnit;
  const [from,start]=useState(()=>day().slice(0,4)+'-01-01');
  const [to,end]=useState(day);
  const [tab,switchTab]=useState(0);
  const [refresh,retry]=useState(0);
  const [review,show]=useState(false);
  const [error,notify]=useState('');
  const valid=currency && from && to && from<=to;
  const url=valid?'/api/accounting/reports/'+(group?'group':'financial')+'?'+new URLSearchParams({company,currency,from,to}):null;
  const response=useAccountingReport<Report>(url,authToken,revision+refresh+accounts.length);
  const result=response?.data;
  const canCreate=['admin','editor'].some(role=>principalHasRole(principal,role));
  const drafted=!group && !!result && journals.some(je=>sameDraft(je,result));
  const values=tab===0?result?.income:result?.position;
  const rows=tab===0?income(sme):position;
  const preview=!group && result && result.closing.length>0 && !drafted;
  function download(r:Report) {
    const lines=[
      [group?(r.sheet?.version?'Hợp nhất nội bộ':'Tổng cộng trước loại trừ'):'Báo cáo riêng',tabs[tab],company,currency,from,to,tab===0?(sme?'TT133':'TT99'):''],
      ...(tab===2?[['Mã','Tài khoản','Phát sinh thuần trước kết chuyển','Dư cuối kỳ'],
        ...r.breakdown.map(b=>[b.code,b.name,b.activity,b.ending])]:
        [['Mã','Chỉ tiêu','Số tiền'],...rows.map(([code,name,key])=>[code,name,values![key]])]),
    ];
    if(r.income.unmapped!=='0')lines.push(['Cần đối chiếu các tài khoản chưa phân loại',r.income.unmapped]);
    const end=lines.length;
    if(r.sheet){
      lines.push(['Cơ cấu hiện tại',...r.sheet.members],['Phiên bản điều chỉnh',String(r.sheet.version)],
        ['Nợ','Có','Số tiền','Lý do'],...r.sheet.adjustments.map(a=>[a.debit,a.credit,a.amount,a.reason]));
      if(r.other_currencies)lines.push(['Có phát sinh loại tiền khác chưa được quy đổi']);
      if(!r.sheet.version)lines.push(['Chưa rà soát loại trừ nội bộ']);
    }
    const csv=lines.map((row,i)=>row.map((value,j)=>csvCell(value,i>1&&i<end&&j>=2?'decimal':undefined)).join(',')).join('\r\n');
    downloadBlob(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}),(group?'hop-nhat-':'bao-cao-')+company+'-'+to+'-'+currency+'.csv');
  }
  async function save(r:Report) {
    if(!canCreate||busy||drafted||!r.closing.length)return;
    setBusy(true);notify('');
    try{
      const res=await erpFetch('/api/accounting/journals',{method:'POST',signal:AbortSignal.timeout(20000),
        headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json',
          'Idempotency-Key':['close',r.currency,r.to,r.entries].join(':')},
        body:JSON.stringify({company_code:r.company_code,currency:r.currency,posting_date:r.to,
          memo:'Kết chuyển kết quả kinh doanh đến '+r.to,lines:r.closing})});
      if(!res.ok)throw Error(res.status===409?'Bút toán đã thay đổi. Cập nhật lại nhật ký.':'Không tạo được bản nháp (HTTP '+res.status+').');
      await reload();
      show(false);
      commands.execute(panelKey('accounting','journals'));
    }catch(e){notify(e instanceof Error && e.name==='Error'?e.message:'Kiểm tra lại nhật ký trước khi thử lại.');}
    finally{setBusy(false);}
  }
  return <section className="erp-financial">
    <header>
      <strong>Báo cáo nội bộ</strong>
      {hasChildren&&<select aria-label="Phạm vi báo cáo" value={group?'group':'single'}
        onChange={e=>{changeGroupUnit(currency||'VND');toggle(e.target.value==='group');show(false);}}>
        <option value="single">Riêng công ty</option><option value="group">Hợp nhất</option>
      </select>}
      <select aria-label="Mẫu đối chiếu" value={sme?'133':'99'} onChange={e=>setSme(e.target.value==='133')}>
        <option value="99">TT99 · DN</option><option value="133">TT133 · DNNVV</option>
      </select>
      <label>Từ <input type="date" value={from} onChange={e=>start(e.target.value)}/></label>
      <label>Đến <input type="date" value={to} onChange={e=>end(e.target.value)}/></label>
      {group?<div style={{width:108}}><CurrencyField label="Loại tiền hợp nhất" value={currency} onChange={changeGroupUnit}/></div>:
      <select value={currency??''} aria-label="Loại tiền báo cáo" onChange={e=>select(e.target.value)}>
        {currencies.map(c=><option key={c}>{c}</option>)}
      </select>}
      <Button size="small" aria-label="Cập nhật báo cáo tài chính" icon={<IconRefresh/>} onClick={()=>{retry(i=>i+1);void reload();}}/>
      <Button size="small" disabled={!result||result.scope_changed} icon={<IconDownload/>} onClick={()=>result&&download(result)}>CSV</Button>
      {drafted?<Button size="small" onClick={()=>commands.execute(panelKey('accounting','journals'))}>Mở nhật ký</Button>:
        preview&&canCreate&&<Button size="small" type="primary" onClick={()=>{notify('');show(true);}}>Kết chuyển 911</Button>}
    </header>
    <nav>{tabs.map((name,i)=><button key={i} aria-pressed={i===tab} onClick={()=>switchTab(i)}>{name}</button>)}</nav>
    {group&&url&&result?.sheet&&<>
      <GroupSheet sheet={result.sheet} companies={companies} codes={result.codes??[]} currency={currency}
        from={from} to={to} url={url} refresh={()=>retry(i=>i+1)}/>
      {result.other_currencies&&<p role="alert">Còn giao dịch bằng tiền khác chưa quy đổi. Số liệu chỉ gồm {currency}.</p>}
    </>}
    {result?.scope_changed?<p role="alert">Cơ cấu đã đổi. Kiểm tra và lưu lại điều chỉnh trước khi xem kết quả.</p>:
    !currency?<p>{group?'Chọn loại tiền hợp nhất.':'Thêm tài khoản cho công ty để xem báo cáo.'}</p>:
      !valid?<p role="alert">Kiểm tra ngày bắt đầu và kết thúc.</p>:response?.error?<p role="alert">{response.error}</p>:
      !result?<p>Đang đọc sổ cái…</p>:!result.entries?<p>Chưa có bút toán đã ghi sổ đến ngày này.</p>:<>
      {tab===0 && <div className="erp-income-totals">
        {([['Doanh thu thuần','net_sales'],['Lợi nhuận trước thuế','before_tax'],['Lợi nhuận sau thuế','profit']]).map(([label,key])=>
          <div key={key}>{label}<strong data-loss={result.income[key].startsWith('-')||undefined}>{formatMoney(result.income[key],currency)} {currency}</strong></div>)}
      </div>}
      <p>{company} · {currency} · {result.entries} dòng sổ cái đến cuối kỳ. {tab===0?'Chỉ tiêu rút gọn, chưa tách thuế hoãn lại và giao dịch bất động sản đầu tư.':tab===2?'Dương là dư Nợ, âm là dư Có.':'Tổng hợp theo nhóm tài khoản, chưa phân loại lại công nợ.'}</p>
      {sme && result.income.selling!=='0' && <p role="alert">Có phát sinh TK 641 ngoài mẫu TT133. Hãy kiểm tra lại chế độ kế toán.</p>}
      {result.warning && <p role="alert">{result.warning}</p>}
      {result.income.unmapped!=='0' && <p role="alert">Còn {formatMoney(result.income.unmapped,currency)} chưa phân loại vào kết quả. Kiểm tra tài khoản chi phí và doanh thu.</p>}
      <table className="erp-figures">
        {tab===2?<><thead><tr><th>Tài khoản</th><th>Phát sinh thuần trước kết chuyển</th><th>Dư cuối kỳ</th></tr></thead>
          <tbody>{result.breakdown.map(b=><tr key={b.code}><td>{b.code} · {b.name}</td>
            <td>{formatMoney(b.activity,currency)}</td><td>{formatMoney(b.ending,currency)}</td></tr>)}</tbody></>:
          <tbody>{rows.map(([code,name,key])=><tr key={key} data-total={code.endsWith('0')||key==='funding'||key==='assets'?true:undefined}>
            <td><span>{code}</span>{name}</td><td>{formatMoney(values![key],currency)}</td></tr>)}</tbody>}
      </table>
      {review && preview && <DocumentDialog title="Kết chuyển kết quả kinh doanh" busy={busy} close={()=>show(false)}>
        <div className="erp-close"><strong>{company} · {to} · {currency}</strong>
          <p>Kiểm tra từng cặp Nợ và Có. Bút toán chỉ ảnh hưởng sổ cái sau khi ghi sổ tại Nhật ký.</p>
          <JournalLines accounts={accounts} currency={currency} lines={result.closing}/>
          {error && <p role="alert">{error}</p>}
          <footer><Button disabled={busy} onClick={()=>show(false)}>Hủy</Button>
            <Button type="primary" loading={busy} onClick={()=>void save(result)}>Tạo nháp kết chuyển</Button></footer>
        </div>
      </DocumentDialog>}
    </>}
  </section>;
}
