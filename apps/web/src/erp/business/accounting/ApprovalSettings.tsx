import {erpFetch} from '@openviet-framework/workbench';
import {useState} from 'react';
import {Button} from '@arco-design/web-react';
import {MoneyInput, useWorkbench, type TenantUserRecord} from '@openviet-framework/workbench';
import {useAccountingReport} from './useAccountingReports';
import type {Company} from './Companies';

type Unit={id:string;code:string;name:string;branch?:string};
export type Grant={branches:string[];departments:string[]};
type Directory={branches:Unit[];departments:Unit[]};

export function UnitPicker({code,value,onChange,disabled}:{code:string;value?:Grant;onChange:(next?:Grant)=>void;disabled:boolean}){
  const {authToken}=useWorkbench();
  const [opened,open]=useState(false);
  const result=useAccountingReport<Directory>(opened?'/api/erp/units?company='+encodeURIComponent(code):null,authToken,0);
  const size=value?value.branches.length+value.departments.length:0;
  function inherited(unit:Unit){
    return !!unit.branch&&!!result?.data?.branches.some(b=>b.code===unit.branch&&value?.branches.includes(b.id));
  }
  function toggle(kind:keyof Grant,id:string){
    const grant=value??{branches:[],departments:[]};
    const ids=grant[kind];
    onChange({...grant,[kind]:ids.includes(id)?ids.filter(item=>item!==id):[...ids,id]});
  }
  return <div className="erp-unit-grant">
    <button type="button" className="erp-scope-link" aria-label={'Phạm vi '+code} aria-expanded={opened} disabled={disabled}
      onClick={()=>open(!opened)}>{value?size?'Đã chọn '+size+' đơn vị':'Chọn ít nhất một đơn vị':'Toàn công ty'} {opened?'▴':'▾'}</button>
    {opened&&<>
      <small>Chọn chi nhánh để bao gồm mọi phòng ban trực thuộc, hoặc chọn riêng từng phòng ban. Quyền giới hạn sẽ ẩn sổ cái toàn công ty.</small>
      {result?.error?<span role="alert">Không đọc được đơn vị.</span>:!result?.data?<span>Đang tải…</span>:
        <div className="erp-unit-grid">{(['branches','departments'] as const).map(kind=>
          <section key={kind}><strong>{kind==='branches'?'Chi nhánh':'Phòng ban'}</strong>
            {result.data[kind].length===0&&<small>Chưa có dữ liệu</small>}
            {result.data[kind].map(unit=><label key={unit.id}>
              <input type="checkbox" disabled={disabled||inherited(unit)} checked={inherited(unit)||!!value?.[kind].includes(unit.id)} onChange={()=>toggle(kind,unit.id)}/>
              <span>{unit.name} · {unit.code}{unit.branch?' / '+unit.branch:''}{inherited(unit)?' · Theo chi nhánh':''}</span>
            </label>)}
          </section>)}</div>}
      {value&&<Button size="small" disabled={disabled} onClick={()=>onChange()}>Cho phép toàn công ty</Button>}
    </>}
  </div>;
}

type Level={minimum:string;reviewer:string};
type Policy={version:number;rules:Record<string,Level[]>};
type Settings={policy:Policy;documents:{id:string;name:string;amount?:boolean}[]};

export function ApprovalSettings({company,rows,busy,setBusy,setDirty,close}:{setDirty:(dirty:boolean)=>void;company:string;rows:Company[];busy:boolean;setBusy:(v:boolean)=>void;close:()=>void}){
  const {authToken}=useWorkbench();
  const [code,choose]=useState(company);
  const [revision,reload]=useState(0);
  const [selected,select]=useState('');
  const [draft,edit]=useState<Policy>();
  const [error,notify]=useState('');
  const url='/api/erp/approval-policy?company='+encodeURIComponent(code);
  const result=useAccountingReport<Settings>(url,authToken,revision);
  const users=useAccountingReport<TenantUserRecord[]>('/api/admin/users',authToken,revision);
  const options=users?.data?.filter(m=>m.status==='active'&&m.user_type!=='website'&&m.roles.some(role=>role==='approver'||role==='admin'))??[];
  const docs=result?.data?.documents??[];
  const doc=docs.find(d=>d.id===selected)??docs[0];
  const policy=draft??result?.data?.policy;
  const levels=doc&&policy?.rules[doc.id]||[];
  const mode=!doc||!policy||!(doc.id in policy.rules)?'off':levels.length?'amount':'role';
  function update(next:Level[]|null){
    if(!doc||!policy)return;
    const rules={...policy.rules};
    if(next===null)delete rules[doc.id];else rules[doc.id]=next;
    setDirty(true);
    edit({...policy,rules});notify('');
  }
  function patch(index:number,change:Partial<Level>){
    update(levels.map((level,i)=>index===i?{...level,...change}:level));
  }
  function reset(){setDirty(false);edit(undefined);notify('');reload(v=>v+1);}
  const invalid=Object.values(draft?.rules??{}).some(steps=>steps.some((s,i)=>
    !s.reviewer||!/^\d{1,24}$/.test(s.minimum)||steps.slice(0,i).some(prev=>prev.reviewer===s.reviewer)||
    (i>0&&BigInt(s.minimum)<=BigInt(steps[i-1].minimum))));
  async function save(){
    if(!draft||busy||invalid)return;
    setBusy(true);notify('');
    try{
      const response=await erpFetch(url,{method:'PUT',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify(draft)});
      if(!response.ok){
        const detail=await response.json().catch(()=>null);
        throw Error(response.status===409?'Quy trình đã thay đổi. Hãy tải lại.':detail?.message||'Không lưu được quy trình.');
      }
      close();
    }catch(e){notify(String(e));}finally{setBusy(false);}
  }
  return <div className="erp-grants">
    <div className="erp-policy-source">
      <label>Công ty áp dụng<select className="control" disabled={busy} value={code} onChange={e=>{
        if(draft&&!window.confirm('Bỏ thay đổi chưa lưu ở công ty này?'))return;
        choose(e.target.value);select('');reset();
      }}>{rows.map(row=><option key={row.code} value={row.code}>{row.name}</option>)}</select></label>
      <label>Loại chứng từ<select className="control" disabled={!doc||busy} value={doc?.id??''} onChange={e=>select(e.target.value)}>
        {docs.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </div>
    {result?.error||users?.error?<p role="alert">Không tải được cấu hình.</p>:!result||!users?<p>Đang tải…</p>:!doc?<p>Chưa có chứng từ hỗ trợ duyệt.</p>:<>
      <fieldset className="erp-review-modes" disabled={busy}>
        <legend>Quy trình áp dụng</legend>
        <label><input type="radio" name="approval-mode" checked={mode==='off'} onChange={()=>update(null)}/>Không cần duyệt</label>
        <label><input type="radio" name="approval-mode" checked={mode==='role'} onChange={()=>update([])}/>Duyệt theo vai trò</label>
        {doc.amount&&<label><input type="radio" name="approval-mode" checked={mode==='amount'}
          onChange={()=>update([{minimum:'0',reviewer:''}])}/>Duyệt theo giá trị</label>}
      </fieldset>
      <small>{mode==='off'?'Lưu nháp rồi chọn Xác nhận để hoàn tất. Đây là thiết lập mặc định.':
        mode==='role'?'Người có quyền duyệt xử lý phiếu sau khi người lập gửi.':
        'Dưới ngưỡng đầu tiên, người lập có thể xác nhận trực tiếp. Nhập 0 để mọi phiếu đều cần duyệt. Các cấp áp dụng lần lượt theo ngưỡng.'}</small>
      {doc.id==='erp_core.ExpenseClaim'&&<small>Khoản chi liên kết GIS vẫn cần duyệt. Khi có duyệt, người xử lý phải đủ quyền theo quy tắc chi phí.</small>}
      {doc.id==='digital_office.OutgoingDocument'&&mode==='off'&&<small>Nếu cần chữ ký, chọn Trình ký thay cho Xác nhận.</small>}
      {mode==='amount'&&<>
      {levels.map((level,i)=><div className="erp-policy-step" key={i}>
        <span>{i+1}</span>
        <label>Từ số tiền (VND)<MoneyInput className="control" currency="VND" disabled={busy} value={level.minimum} onValue={minimum=>patch(i,{minimum})}/></label>
        <label>Người duyệt cấp {i+1}<select className="control" value={level.reviewer} disabled={busy} onChange={e=>patch(i,{reviewer:e.target.value})}>
          <option value="">Chọn người duyệt</option>
          {options.map(m=><option key={m.user_id} value={m.user_id} disabled={levels.some((other,j)=>j!==i&&other.reviewer===m.user_id)}>{m.display_name}{m.email?' · '+m.email:''}</option>)}
        </select></label>
        <Button size="small" aria-label={'Xóa cấp '+(i+1)} disabled={busy} onClick={()=>update(levels.filter((_,j)=>i!==j))}>×</Button>
      </div>)}
      {levels.length<5&&<Button size="small" disabled={busy} onClick={()=>update([...levels,{minimum:levels.length?'':'0',reviewer:''}])}>+ Thêm cấp duyệt</Button>}
      {invalid&&<span role="alert">Chọn đủ người duyệt, không lặp người và nhập ngưỡng tiền nguyên tăng dần.</span>}
      </>}
      <small>Phiếu đang chờ giữ nguyên quy trình. Cấu hình mới áp dụng khi xử lý bản nháp.</small>
    </>}
    {error&&<span role="alert">{error}</span>}
    <footer><Button disabled={busy} onClick={()=>{if(!draft||window.confirm('Bỏ thay đổi chưa lưu?'))reset();}}>Tải lại</Button><Button loading={busy} type="primary" disabled={!draft||invalid||busy} onClick={save}>Lưu quy trình</Button></footer>
  </div>;
}
