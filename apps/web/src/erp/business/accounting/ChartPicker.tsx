import {erpFetch} from '@openviet-framework/workbench';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@arco-design/web-react';
import {CurrencyField,DocumentDialog,normalizeSearchText,principalHasRole,useWorkbench} from '@openviet-framework/workbench';
import {classes,currentResult,regimes} from './charts';
import type {AccountRecord} from './types';
import './chart.css';

type Props={sme:boolean;setSme:(sme:boolean)=>void;company:string;accounts:AccountRecord[];busy:boolean;setBusy:(busy:boolean)=>void;reload:()=>Promise<void>};

export function ChartPicker(props:Props) {
  const [visible,show]=useState(false);
  const [regime,choose]=useState(regimes[props.sme?1:0]);
  return <>
    <Button size="small" disabled={props.busy||!props.company.trim()} onClick={()=>{choose(regimes[props.sme?1:0]);show(true);}}>Chọn chế độ kế toán</Button>
    {visible && <Picker {...props} regime={regime} choose={choose} close={()=>show(false)}/>}
  </>;
}

type Regime=typeof regimes[number];
function Picker({setSme,company,accounts,busy,setBusy,reload,close,regime,choose}:Props & {
  close:()=>void;regime:Regime;choose:(r:Regime)=>void;
}) {
  const {authToken,principal}=useWorkbench();
  const [currency,setCurrency]=useState('VND');
  const [query,search]=useState('');
  const [selected,setSelected]=useState<string[]>([]);
  const [review,setReview]=useState(false);
  const [message,notify]=useState('');
  const [created,setCreated]=useState<string[]>([]);
  const running=useRef(false);
  const current=useRef(true);
  useEffect(()=>{current.current=true;return ()=>{current.current=false;};},[]);
  const admin=principalHasRole(principal,'admin');
  const existing=new Map(accounts.filter(a=>a.company_code===company).map(a=>[a.code,a]));
  const taken=(code:string)=>existing.has(code)||created.includes(code);
  const rows=regime.rows.length?[...regime.rows,currentResult]:[];
  const chosen=rows.filter(r=>r.type && selected.includes(r.code) && !taken(r.code));
  const visible=review?chosen:rows.filter(r=>normalizeSearchText(r.code+' '+r.name).includes(normalizeSearchText(query)));
  const selectable=visible.filter(r=>admin && r.type && !taken(r.code)).map(r=>r.code);
  const all=!!selectable.length && selectable.every(code=>selected.includes(code));
  function change(codes:string[],add:boolean){
    setSelected(prev=>add?[...new Set([...prev,...codes])]:prev.filter(code=>!codes.includes(code)));
    notify('');
  }
  async function apply(){
    if(!review || !admin || busy || running.current || !currency || !chosen.length)return;
    running.current=true;
    setBusy(true);
    let count=0;
    const headers={Authorization:'Bearer '+authToken,'Content-Type':'application/json'};
    try {
      for(const row of chosen){
        if(!current.current)return;
        notify('Đang thêm '+row.code+' · '+count+'/'+chosen.length);
        const result=await erpFetch('/api/accounting/accounts',{method:'POST',headers,signal:AbortSignal.timeout(15000),
          body:JSON.stringify({company_code:company,code:row.code,name:row.name,account_type:row.type,currency})});
        if(!result.ok)throw Error(result.status===409?'Mã '+row.code+' đã tồn tại.':
          result.status===403?'Bạn chưa có quyền tạo tài khoản.':'Không tạo được mã '+row.code+' (HTTP '+result.status+').');
        count++;
        setCreated(prev=>[...prev,row.code]);
      }
      setSme(regime.number.startsWith('133/'));
      notify('Đã thêm '+count+' tài khoản vào '+company+'.');
      setSelected([]);
    } catch(e){
      setSme(regime.number.startsWith('133/'));
      notify('Đã thêm '+count+'/'+chosen.length+'. '+(e instanceof Error && e.name==='Error'?e.message:'Hãy kiểm tra lại danh sách trước khi thử tiếp.'));
    } finally {
      setReview(false);
      running.current=false;
      if(current.current)await reload().catch(()=>notify('Hãy tải lại danh sách để đối chiếu các mã đã tạo.'));
      setBusy(false);
    }
  }
  return <DocumentDialog title="Chọn chế độ kế toán" busy={busy} close={close}>
    <div className="erp-chart">
      <div className="erp-chart-row">
        <select className="control" aria-label="Thông tư" disabled={review||busy} value={regime.number}
          onChange={e=>{choose(regimes.find(r=>r.number===e.target.value)!);setSelected([]);search('');notify('');}}>
          {regimes.map(r=><option key={r.number} value={r.number}>{r.number} · {r.label}{!r.rows.length?' (tra cứu)':''}</option>)}
        </select>
        <a href={regime.url} target="_blank" rel="noopener noreferrer">Xem nguồn ↗</a>
      </div>
      <div className="erp-chart-row"><strong>{company}</strong><span>Từ {regime.start.split('-').reverse().join('/')}</span>
        {!!regime.rows.length && <span>{regime.rows.length} mã cấp 1 + TK 4212</span>}
      </div>
      {!regime.rows.length?<p>Tra cứu hướng dẫn sổ kế toán. Framework chưa hỗ trợ lập bộ sổ theo thông tư này.</p>:<>
        {!review && <div className="erp-chart-row">
          <input className="control" type="search" placeholder="Tìm mã hoặc tên tài khoản" aria-label="Tìm mã hoặc tên tài khoản"
            value={query} onChange={e=>search(e.target.value)}/>
          <CurrencyField label="Tiền tệ của mẫu" required value={currency} onChange={setCurrency}/>
        </div>}
        {review && <strong>Thêm {chosen.length} tài khoản · {currency} · {company}</strong>}
        <div className="erp-chart-table"><table>
          <thead><tr><th>{!review && admin && <input type="checkbox" aria-label="Chọn các mã đang hiển thị"
            disabled={!selectable.length} checked={all} onChange={()=>change(selectable,!all)}/>}</th>
            <th>Mã</th><th>Tên tài khoản</th><th>Nhóm</th><th>Trạng thái</th></tr></thead>
          <tbody>{visible.map(row=>{
            const old=existing.get(row.code);
            const mismatch=old && (old.name!==row.name || old.account_type!==row.type || old.currency!==currency);
            return <tr key={row.code}>
              <td>{!review && admin && <input type="checkbox" aria-label={'Chọn '+row.code} disabled={!row.type || taken(row.code)}
                checked={!taken(row.code)&&selected.includes(row.code)} onChange={e=>change([row.code],e.target.checked)}/>}</td>
              <td><strong>{row.code}</strong></td><td>{row.name}</td><td>{row.type?classes[row.type]:'Kết chuyển'}</td>
              <td title={old?old.name+' · '+old.currency:undefined}>{mismatch?'Khác mẫu':taken(row.code)?'Đã có':!row.type?'Chỉ tra cứu':'Mới'}</td>
            </tr>;
          })}</tbody>
        </table>{!visible.length && <p>Không có mã phù hợp.</p>}</div>
        <span>{admin?'Chỉ thêm mã mới. Tài khoản cũ và bút toán được giữ nguyên.':'Chỉ quản trị viên có thể thêm tài khoản.'}</span>
        {message && <strong role="status">{message}</strong>}
        {admin && <footer>
          {review && <Button size="small" disabled={busy} onClick={()=>setReview(false)}>Quay lại</Button>}
          <Button size="small" type="primary" loading={busy} disabled={!chosen.length||!currency}
            onClick={()=>review?void apply():setReview(true)}>{review?'Xác nhận thêm':'Xem trước ('+chosen.length+')'}</Button>
        </footer>}
      </>}
    </div>
  </DocumentDialog>;
}
