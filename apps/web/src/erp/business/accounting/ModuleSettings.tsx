import {useEffect,useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconApps} from '@arco-design/web-react/icon';
import type {WorkbenchContextValue} from '@openviet-framework/workbench';
import type {Company} from './Companies';
import './moduleSettings.css';

type Props={
  settings:NonNullable<WorkbenchContextValue['moduleSettings']>;
  company:Company;
  saving:boolean;
  setSaving:(value:boolean)=>void;
  dirty:boolean;
  setDirty:(value:boolean)=>void;
  close:()=>void;
};

export function ModuleSettings({settings,company,saving,setSaving,dirty,setDirty,close}:Props){
  const {installed,enabled}=settings;
  const ids=installed.map(item=>item.id);
  const [draft,edit]=useState<string[]>();
  const [failed,setFailed]=useState(false);
  const chosen=draft??enabled;
  const busy=saving||settings.busy;
  function change(next:string[]){
    const changed=ids.some(id=>enabled.includes(id)!==next.includes(id));
    setDirty(changed);
    edit(changed?next:undefined);
    setFailed(false);
  }
  useEffect(()=>{
    if(!dirty)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  async function save(){
    if(busy||!dirty||!draft)return;
    if(!draft.length&&!window.confirm('Tắt tất cả phân hệ của '+company.name+'?'))return;
    setSaving(true);
    setFailed(false);
    try{
      if(await settings.setEnabled(ids.filter(id=>draft.includes(id))))close();
      else setFailed(true);
    }catch{setFailed(true);}
    finally{setSaving(false);}
  }
  function reload(){
    if(dirty&&!window.confirm('Bỏ thay đổi phân hệ chưa lưu và tải lại?'))return;
    change(enabled);
    settings.reload();
  }
  return <section className="erp-module-settings" aria-label="Phân hệ công ty" aria-busy={busy}>
    <div className="erp-module-company">
      <div><small>Công ty hiện tại</small><strong>{company.name}{company.name!==company.code&&' · '+company.code}</strong></div>
      <span aria-live="polite">{ids.filter(id=>chosen.includes(id)).length}/{ids.length} đã chọn</span>
    </div>
    <div className="erp-module-actions">
      <Button size="small" disabled={busy||ids.every(id=>chosen.includes(id))} onClick={()=>change(ids)}>Chọn tất cả</Button>
      <Button size="small" disabled={busy||!chosen.length} onClick={()=>change([])}>Bỏ chọn tất cả</Button>
    </div>
    <div className="erp-module-options">{installed.map(({id,title,icon:Icon=IconApps})=>
      <label key={id}>
        <input type="checkbox" checked={chosen.includes(id)} disabled={busy}
          onChange={e=>change(e.target.checked?[...chosen,id]:chosen.filter(other=>other!==id))}/>
        <Icon/><span>{title}</span>
      </label>
    )}</div>
    {(settings.error||failed)&&<div role="alert">{settings.error||'Không lưu được phân hệ.'}
      <Button size="small" disabled={busy} onClick={reload}>Tải lại</Button></div>}
    <footer>
      <small>Áp dụng cho mọi thành viên trong công ty theo quyền đã cấp.</small>
      <Button type="primary" disabled={!dirty||busy} loading={saving} onClick={save}>Lưu phân hệ</Button>
    </footer>
  </section>;
}
