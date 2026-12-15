import {erpFetch} from '@openviet-framework/workbench';
import {useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconDelete} from '@arco-design/web-react/icon';
import {DocumentDialog,MoneyInput,formatMoney,principalHasRole,useWorkbench} from '@openviet-framework/workbench';
import type {Company} from './Companies';

type Entry={debit:string;credit:string;amount:string;reason:string};
type Sheet={version:number;members:string[];adjustments:Entry[]};
export type GroupData={sheet?:Sheet;codes?:string[];scope_changed?:boolean;other_currencies?:boolean};
type Props={sheet:Sheet;codes:string[];currency:string;companies:Company[];from:string;to:string;url:string;refresh:()=>void};

export function GroupSheet({sheet,codes,currency,companies,from,to,url,refresh}:Props){
  const {principal,authToken}=useWorkbench();
  const [open,show]=useState(false);
  const [rows,set]=useState<Entry[]>([]);
  const [busy,saving]=useState(false);
  const [error,notify]=useState('');
  const admin=principalHasRole(principal,'admin');
  const patch=(i:number,change:Partial<Entry>)=>set(old=>old.map((row,n)=>i===n?{...row,...change}:row));
  async function save(e:React.FormEvent){
    e.preventDefault();
    if(busy||!admin)return;
    saving(true);notify('');
    try{
      const res=await erpFetch(url,{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},
        body:JSON.stringify({...sheet,adjustments:rows})});
      if(!res.ok)throw Error((await res.json()).message||'Không thể lưu điều chỉnh.');
      show(false);refresh();
    }catch(e){notify(String(e));}
    finally{saving(false);}
  }
  return <div className="erp-group-info">
    <strong>Hợp nhất nội bộ · {sheet.members.length} công ty</strong>
    <Button size="small" onClick={()=>{set(sheet.adjustments);notify('');show(true);}}>Điều chỉnh và loại trừ ({sheet.adjustments.length})</Button>
    <div>{sheet.members.map(code=>{
      const name=companies.find(row=>row.code===code)?.name;
      return name&&name!==code?name+' ('+code+')':code;
    }).join(' · ')}</div>
    <small>Cơ cấu hiện tại · {sheet.version?'Bảng điều chỉnh phiên bản '+sheet.version:'Tổng cộng trước loại trừ nội bộ'} · Chỉ tính {currency}.</small>
    {open&&<DocumentDialog title="Điều chỉnh và loại trừ" busy={busy} close={()=>show(false)}>
      <form className="erp-consolidation" onSubmit={save}>
        <strong>{sheet.members[0]} · {from} – {to} · {currency}</strong>
        <small>Chỉ áp dụng cho nhóm này trong đúng kỳ và loại tiền đã chọn. Không tự chuyển số dư điều chỉnh từ kỳ trước hoặc nhóm con. Sổ riêng giữ nguyên.</small>
        {rows.length===0&&<div>Chưa có bút toán điều chỉnh.</div>}
        {rows.map((row,i)=>admin?<div key={i} className="erp-adjustment">
          {(['debit','credit'] as const).map(field=><label key={field}>{field==='debit'?'Nợ':'Có'}
            <select className="control" required value={row[field]} onChange={e=>patch(i,{[field]:e.target.value})}>
              <option value="">Mã TK</option>{codes.map(code=><option key={code}>{code}</option>)}
            </select></label>)}
          <label>Số tiền<MoneyInput className="control" required value={row.amount} currency={currency} onValue={amount=>patch(i,{amount})}/></label>
          <label>Lý do<input className="control" required maxLength={250} placeholder="Giao dịch nội bộ" value={row.reason} onChange={e=>patch(i,{reason:e.target.value})}/></label>
          <Button size="small" aria-label={'Xóa dòng '+(i+1)} icon={<IconDelete/>} onClick={()=>set(rows.filter((_,j)=>j!==i))}/>
        </div>:<div key={i}>Nợ {row.debit} · Có {row.credit} · {formatMoney(row.amount,currency)} · {row.reason}</div>)}
        {error&&<span role="alert">{error}</span>}
        {admin&&<footer>
          <Button disabled={busy||rows.length>=200} onClick={()=>set([...rows,{debit:'',credit:'',amount:'',reason:''}])}>+ Thêm điều chỉnh</Button>
          <Button htmlType="submit" type="primary" loading={busy}>Lưu điều chỉnh</Button>
        </footer>}
      </form>
    </DocumentDialog>}
  </div>;
}
