import {erpFetch} from '@openviet-framework/workbench';
import {ApprovalSettings} from './ApprovalSettings';
import {CompanyRights} from './CompanyRights';
import {ModuleSettings} from './ModuleSettings';
import {createContext,useContext,useLayoutEffect,useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconSettings} from '@arco-design/web-react/icon';
import {bindDocumentCompany,DocumentDialog,principalHasRole,useWorkbench} from '@openviet-framework/workbench';
import {useAccountingReport} from './useAccountingReports';
import './companies.css';

export type Company={code:string;name:string;parent:string|null;version:number};
const url='/api/accounting/companies';

function tree(rows:Company[]){
  const children=new Map<string|null,Company[]>();
  for(const row of rows){
    if(!children.has(row.parent))children.set(row.parent,[]);
    children.get(row.parent)!.push(row);
  }
  const result:Array<Company & {depth:number}>=[];
  const visit=(parent:string|null,depth:number)=>{
    for(const child of children.get(parent)??[]){
      result.push({...child,depth});
      visit(child.code,depth+1);
    }
  };
  visit(null,0);
  return result;
}

function useCompanies(token:string){
  const [revision,refresh]=useState(0);
  const {principal}=useWorkbench();
  const key='ovf:ledger:'+JSON.stringify([principal?.tenant_id,principal?.user_id]);
  const [chosen,choose]=useState(()=>{try{return sessionStorage.getItem(key)??'';}catch{return '';}});
  function select(code:string){
    choose(code);
    try{sessionStorage.setItem(key,code);}catch{/* Keep selection in this workspace only. */}
  }
  const result=useAccountingReport<Company[]>(token?url:null,token,revision);
  const rows=tree(result?.data??[]);
  const current=rows.find(c=>c.code===chosen)??rows.find(c=>c.code==='OVF-VN')??rows[0];
  return {current,rows,select,empty:result?.data?.length===0,failed:!!result&&!rows.length,reload:()=>refresh(i=>i+1)};
}

type Directory=ReturnType<typeof useCompanies>;
const DirectoryContext=createContext<Directory|null>(null);
export const useCompanyDirectory=()=>useContext(DirectoryContext);

export function CompanyBoundary({children,onScope}:React.PropsWithChildren<{onScope:(key:string)=>void}>){
  const {authToken}=useWorkbench();
  const directory=useCompanies(authToken);
  const code=directory.current?.code;
  const [bound,setBound]=useState('');
  useLayoutEffect(()=>{
    if(!code)return;
    const release=bindDocumentCompany(authToken,code);
    setBound(code);
    onScope(code);
    return ()=>{release();onScope('');};
  },[authToken,code,onScope]);
  if(directory.failed)return <main className="erp-company-message" role="alert">
    {directory.empty?'Bạn chưa được cấp quyền vào công ty nào. Liên hệ quản trị viên tổ chức.':'Không tải được danh sách công ty.'}
    <Button onClick={directory.reload}>Thử lại</Button>
  </main>;
  if(!code || code!==bound)return <main role="status">Đang mở công ty…</main>;
  return <DirectoryContext.Provider key={code} value={directory}>{children}</DirectoryContext.Provider>;
}

export function CompanyTools(){
  const directory=useCompanyDirectory();
  if(!directory)return null;
  return <><strong>{directory.rows.length===1 ? directory.current.name : 'Công ty'}</strong>
    <Companies directory={directory} busy={false} canLeave={()=>!document.querySelector('.document-panel[data-unsaved=true], .doc-create-form')||window.confirm('Thay đổi chưa lưu sẽ bị mất. Tiếp tục?')}/></>;
}

export function Companies({directory,busy,canLeave}:{directory:Directory;busy:boolean;canLeave:()=>boolean}){
  const {principal}=useWorkbench();
  const {rows,current,select}=directory;
  const [edit,show]=useState(false);
  if(!current)return null;
  return <>
    {rows.length>1 && <select aria-label="Công ty" className="control erp-company" value={current.code}
      disabled={busy} onChange={e=>{if(canLeave())select(e.target.value);}}>
      {rows.map(row=><option key={row.code} value={row.code}>{'　'.repeat(row.depth)}{row.depth?'↳ ':''}{row.name}{row.name===row.code?'':' · '+row.code}</option>)}
    </select>}
    {principalHasRole(principal,'admin')&&<Button size="small" disabled={busy} aria-label="Quản lý công ty" title="Quản lý công ty"
      icon={<IconSettings/>} onClick={()=>{if(canLeave())show(true);}}/>}
    {edit&&<Editor directory={directory} close={()=>show(false)}/>}
  </>;
}

function Editor({directory,close}:{directory:Directory;close:()=>void}){
  const {authToken,moduleSettings}=useWorkbench();
  const {current,rows}=directory;
  const [tab,setTab]=useState<'tree'|'rights'|'policy'|'modules'>('tree');
  const [modulesDirty,setModulesDirty]=useState(false);
  const modules=moduleSettings?.company===current.code ? moduleSettings : undefined;
  function canLeaveModules(){
    return !modulesDirty || window.confirm('Bỏ thay đổi phân hệ chưa lưu?');
  }
  function switchTab(next:typeof tab){
    if(next===tab||!canLeaveModules())return;
    setModulesDirty(false);
    setTab(next);
  }
  const [editing,edit]=useState<Company|undefined>(current);
  const [code,setCode]=useState(current.code);
  const [name,setName]=useState(current.name);
  const [parent,setParent]=useState(current.parent??'');
  const [saving,save]=useState(false);
  const [error,notify]=useState('');
  const excluded=new Set([editing?.code]);
  if(editing)for(const row of rows)if(row.parent&&excluded.has(row.parent))excluded.add(row.code);
  function pick(row?:Company){
    edit(row);setCode(row?.code??'');setName(row?.name??'');setParent(row?.parent??'');notify('');
  }
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(saving)return;
    save(true);notify('');
    try{
      const response=await erpFetch(url,{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},
        body:JSON.stringify({code:code.trim(),name:name.trim(),parent:parent||null,expected_version:editing?.version??null})});
      const data=await response.json();
      if(!response.ok)throw Error(data.message||'Không thể lưu công ty.');
      directory.select(current.code);close();directory.reload();
    }catch(e){notify(String(e));save(false);}
  }
  return <DocumentDialog title="Quản lý công ty" busy={saving} close={()=>{if(canLeaveModules())close();}}>
    <div className="erp-company-tabs">
      <Button size="small" disabled={saving} type={tab==='tree'?'primary':'secondary'} onClick={()=>switchTab('tree')}>Cơ cấu</Button>
      {modules&&<Button size="small" disabled={saving} type={tab==='modules'?'primary':'secondary'} onClick={()=>switchTab('modules')}>Phân hệ</Button>}
      <Button size="small" disabled={saving} type={tab==='rights'?'primary':'secondary'} onClick={()=>switchTab('rights')}>Phân quyền</Button>
      <Button size="small" disabled={saving} type={tab==='policy'?'primary':'secondary'} onClick={()=>switchTab('policy')}>Duyệt theo giá trị</Button>
    </div>
    {tab==='modules'&&modules?<ModuleSettings company={current} settings={modules} saving={saving} setSaving={save}
      dirty={modulesDirty} setDirty={setModulesDirty} close={close}/>:
    tab==='policy'?<ApprovalSettings company={editing?.code??current.code} rows={rows} busy={saving} setBusy={save} close={close}/>:tab==='rights'?<CompanyRights rows={rows} busy={saving} setBusy={save} close={close}/>:<div className="erp-companies">
      <div className="erp-tree">
        <Button size="small" disabled={saving} onClick={()=>pick()}>+ Thêm công ty</Button>
        {rows.map(row=><button key={row.code} type="button" disabled={saving} aria-current={row.code===editing?.code}
          style={{paddingLeft:10+row.depth*16}} onClick={()=>pick(row)}>{row.depth?'↳ ':''}{row.name}</button>)}
      </div>
      <form onSubmit={submit}>
        <label>Mã công ty<input className="control" disabled={saving||!!editing} required pattern="[a-zA-Z0-9_.\-]{1,32}"
          value={code} onChange={e=>setCode(e.target.value)}/></label>
        <label>Tên công ty<input className="control" required maxLength={160} value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>Công ty mẹ<select className="control" value={parent} onChange={e=>setParent(e.target.value)}>
          <option value="">Không có</option>
          {rows.filter(c=>!excluded.has(c.code)).map(c=><option key={c.code} value={c.code}>{c.name}{c.name===c.code?'':' · '+c.code}</option>)}
        </select></label>
        <small>Quan hệ mẹ–con xác định phạm vi báo cáo hợp nhất theo cơ cấu hiện tại. Khi có nhiều công ty, hãy cấp quyền riêng cho từng thành viên.</small>
        {error&&<span role="alert">{error}</span>}
        <Button htmlType="submit" type="primary" loading={saving}>Lưu công ty</Button>
      </form>
    </div>}
  </DocumentDialog>;
}
