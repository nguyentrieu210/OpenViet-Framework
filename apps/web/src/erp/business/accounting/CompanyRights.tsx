import {erpFetch} from '@openviet-framework/workbench';
import {UnitPicker,type Grant} from './ApprovalSettings';
import {useState} from 'react';
import {Button} from '@arco-design/web-react';
import {useWorkbench,type TenantUserRecord} from '@openviet-framework/workbench';
import {useAccountingReport} from './useAccountingReports';
import type {Company} from './Companies';

type Rights={version:number;units:Record<string,Grant>;companies:Record<string,string>};
export function CompanyRights({rows,close,busy,setBusy}:{rows:Company[];close:()=>void;busy:boolean;setBusy:(next:boolean)=>void}){
  const {authToken}=useWorkbench();
  const users=useAccountingReport<TenantUserRecord[]>('/api/admin/users',authToken,0);
  const members=users?.data?.filter(m=>m.status==='active'&&m.user_type!=='website'&&!m.roles.includes('admin'))??[];
  const [selected,select]=useState('');
  const member=members.find(m=>m.user_id===selected)??members[0];
  const url=member?'/api/erp/company-rights?user='+encodeURIComponent(member.user_id):null;
  const [revision,refresh]=useState(0);
  const result=useAccountingReport<Rights>(url,authToken,revision);
  const [draft,edit]=useState<Rights>();
  const [error,setError]=useState('');
  const rights=draft??result?.data;
  async function save(){
    if(!draft||!url||busy)return;
    setBusy(true);
    try{
      const res=await erpFetch(url,{method:'PUT',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify(draft)});
      if(!res.ok)throw Error(res.status===409?'Quyền vừa thay đổi. Tải lại trước khi lưu.':'Không lưu được quyền công ty.');
      close();
    }catch(err){setError(String(err));}finally{setBusy(false);}
  }
  function reset(){edit(undefined);setError('');refresh(n=>n+1);}
  return <div className="erp-grants">
    {!users?<p role="status">Đang tải thành viên…</p>:users.error?<p role="alert">Không đọc được danh sách thành viên.</p>:!member?
      <p>Chưa có thành viên để phân quyền. Quản trị viên tổ chức có quyền ở mọi công ty.</p>:<>
      <label>Thành viên<select className="control" disabled={busy} value={member.user_id} onChange={e=>{select(e.target.value);reset();}}>
        {members.map(m=><option key={m.user_id} value={m.user_id}>{m.display_name}{m.email?' · '+m.email:''}</option>)}
      </select></label>
      <small>Mỗi công ty cần cấp riêng. Thành viên chỉ được lập phiếu hoặc phê duyệt nếu tổ chức đã cấp quyền tương ứng.</small>
      {rights?rows.map(row=><div key={row.code}><label className="erp-grant"><span>{row.name} {row.name!==row.code&&'· '+row.code}</span>
        <select aria-label={'Quyền tại '+row.code} className="control" value={Object.prototype.hasOwnProperty.call(rights.companies,row.code)?rights.companies[row.code]:rows.length===1&&!rights.version&&!draft?'implicit':''}
          disabled={busy} onChange={e=>{
            const companies={...rights.companies,[row.code]:e.target.value};
            const units={...rights.units};
            if(!e.target.value){delete companies[row.code];delete units[row.code];}
            edit({...rights,companies,units});
          }}>
          {rows.length===1&&!rights.version&&!draft&&<option disabled value="implicit">Theo tổ chức</option>}
          <option value="">Không truy cập</option>
          <option value="viewer">Chỉ xem</option><option value="accountant">Kế toán · lập phiếu</option>
          <option value="director">Giám đốc · phê duyệt</option>
        </select>
      </label>
      {Object.prototype.hasOwnProperty.call(rights.companies,row.code)&&<UnitPicker key={member.user_id+row.code} code={row.code} value={rights.units?.[row.code]} disabled={busy}
        onChange={next=>{
          const units={...rights.units};
          if(next)units[row.code]=next;else delete units[row.code];
          edit({...rights,units});
        }}/>}
      </div>):result?.error?<p role="alert">Không tải được quyền.</p>:<p role="status">Đang tải quyền…</p>}
      {error&&<p role="alert">{error}</p>}
      <footer><Button disabled={busy} onClick={reset}>Tải lại</Button>
        <Button type="primary" disabled={!draft||Object.values(draft.units??{}).some(unit=>!unit.departments.length&&!unit.branches.length)} loading={busy} onClick={save}>Lưu quyền</Button></footer>
    </>}
  </div>;
}
