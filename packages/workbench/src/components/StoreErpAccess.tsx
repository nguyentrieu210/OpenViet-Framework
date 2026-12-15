import type {useStoreCompany} from '../companyDirectory';
import type {ModuleSettings} from '../moduleSettings';
import type {ErpEntry} from './ErpModules';

export type StoreErpAccess={
  catalog:ReturnType<typeof useStoreCompany>['catalog'];
  settings?:ModuleSettings;
  error?:string;
  retry:()=>void;
};

export function ModuleAccess({entry,access}:{entry:ErpEntry;access:StoreErpAccess}){
  const {catalog,settings,error,retry}=access;
  const company=catalog?.company;
  if(error)return <><p role="alert">{error}</p><button type="button" className="ovf-jump" onClick={retry}>Thử lại</button></>;
  if(!company || !settings || settings.company!==company.code)return <p role="status">Đang kiểm tra công ty…</p>;
  if(!catalog.installed.includes(entry.id))return <p>Máy chủ chưa cài phân hệ này.</p>;
  if(settings.enabled.includes(entry.id))return <p>{company.name} · Đã bật</p>;
  if(!catalog.admin)return <p>{company.name} chưa bật phân hệ này. Liên hệ quản trị viên để sử dụng.</p>;
  return <button type="button" className="ovf-action" disabled={settings.busy}
    onClick={()=>{
      if(window.confirm('Bật '+entry.title+' cho công ty '+company.name+' ('+company.code+')? Thành viên vẫn giữ quyền đã cấp.'))
        void settings.setEnabled([...settings.enabled,entry.id]);
    }}>Bật cho {company.name}</button>;
}
