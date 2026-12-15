import {useEffect,useRef,useState} from 'react';
import {IconClose,IconUpload} from '@arco-design/web-react/icon';
import {useGis} from './projectModel';
import {initial,inspect,confirmation,pendingSource,reopenSource,reserveSource,clearSource,type PendingSource,type Report,type Settings} from './projectTransfer';
import './projectImport.css';

type Intent=ReturnType<typeof confirmation>;
export default function ProjectImport({title,close}:{title:string;close:()=>void}){
  const m=useGis(),ref=useRef<HTMLDialogElement>(null),task=useRef<AbortController|null>(null);
  const [name,rename]=useState(''),[file,pick]=useState<File>(),[preview,review]=useState<Report>();
  const [settings,set]=useState(initial),[approved,approve]=useState<string[]>([]);
  const [busy,wait]=useState(''),[error,warn]=useState(''),[retry,remember]=useState<Intent>();
  const [finished,finish]=useState('');
  const key=m.reviewKey?m.reviewKey+':pending-import':'';
  const [pending,track]=useState<PendingSource|null|undefined>(()=>{
    try{return pendingSource(key,sessionStorage)}catch{return null}
  });
  function release(){
    if(busy||pending===undefined||!key||!confirm('Đã kiểm tra danh mục dự án và chắc chắn muốn bỏ mã theo dõi? Nếu nhập lại, lớp có thể bị tạo trùng.'))return;
    try{
      if(pending)clearSource(key,sessionStorage,pending);
      else sessionStorage.removeItem(key);
      close();
    }catch{warn('Không bỏ được mã. Kiểm tra lại bộ nhớ của phiên.')}
  }
  const locked=!!busy||pending===null||!m.doc.allowed||m.doc.dirty||m.doc.working||m.loading;
  useEffect(()=>{ref.current?.showModal();return ()=>task.current?.abort()},[]);
  const stale=!!preview&&Object.keys(settings).some(key=>settings[key as keyof Settings]!==preview.settings[key as keyof Settings]);
  const update=(key:keyof Settings,value:string)=>{approve([]);warn('');set({...settings,[key]:value})};
  async function run(message:string,work:(signal:AbortSignal)=>Promise<void>){
    if(locked||task.current)return;
    const ctl=new AbortController();task.current=ctl;wait(message);warn('');
    try{await work(ctl.signal)}
    catch(err){if(!ctl.signal.aborted)warn(err instanceof Error?err.message:'Chưa kiểm tra được kết quả.')}
    finally{if(!ctl.signal.aborted){task.current=null;wait('')}}
  }
  function checkSource(){
    const input=preview??file;
    if(!input&&!pending)return;
    void run('Đang kiểm tra nguồn…',async signal=>{
      const report=input?await inspect(m.gis,m.scope,input,settings,signal):
        await reopenSource(m.gis,m.scope,pending!,signal);
      if(signal.aborted)return;
      review(report);set(report.settings);approve([]);
    });
  }
  function save(){
    if(!preview||stale||finished)return;
    void run('Đang nhập vào PostGIS…',async signal=>{
      const intent=retry??confirmation(preview,name,approved,pending?.operation??crypto.randomUUID());
      if(!(await m.gis.rights(m.scope,signal)).edit)throw Error('Quyền nhập đã thay đổi.');
      if(signal.aborted)return;
      const saved=await reserveSource(key,sessionStorage,preview,intent,pending??undefined);
      if(signal.aborted)return;
      track(saved);remember(intent);
      const result=await m.gis.confirmSource(m.scope,intent,signal);
      if(signal.aborted)return;
      remember(undefined);
      if(!result.layer){finish('Tác vụ '+result.id+' · '+result.status+'. Kiểm tra trạng thái trước khi nhập lại.');return}
      clearSource(key,sessionStorage,saved);track(undefined);
      finish('Đã tạo lớp '+result.layer.name+' trong danh mục nguồn · '+(result.layer.featureCount??'—')+' đối tượng.');
      m.refresh();
    });
  }
  const needed=preview?.conversions.filter(c=>c.required).map(c=>c.code)??[];
  const canSave=!!preview?.ready&&!stale&&!!name.trim()&&needed.every(c=>approved.includes(c));
  const dismiss=()=>{if(!busy&&(!retry||confirm('Chưa xác minh được kết quả. Hãy kiểm tra danh mục lớp trước khi nhập lại. Đóng hộp thoại?')))close()};
  return <dialog ref={ref} aria-label="Nhập lớp vào PostGIS" className="gis-panel ovg-transfer"
    onCancel={e=>{e.preventDefault();dismiss()}}>
    <header><IconUpload/><h2>Nhập lớp vào PostGIS</h2><button aria-label="Đóng nhập lớp" disabled={!!busy} onClick={dismiss}><IconClose/></button></header>
    <section>
      <strong>Dự án · {title}</strong>
      {finished?<p role="status">{finished}</p>:<>
        {pending===null?<p role="alert">Không đọc được mã nhập của phiên. Kiểm tra danh mục lớp trước khi nhập.</p>:pending&&!retry&&
          <p role="status">Lần nhập trước chưa được xác minh. Kiểm tra lại nguồn, nhập đúng tên lớp và thông số cũ để gửi cùng mã. <code>{pending.operation}</code></p>}
        <fieldset disabled={locked||!!retry}>
          {!preview?pending!==undefined?null:<><label>Nguồn dữ liệu<input type="file" accept=".geojson,.json,.gpkg,.zip"
            onChange={e=>{const f=e.currentTarget.files?.[0];pick(f);rename(f?.name.replace(/\.[^.]+$/,'').slice(0,200)??'');warn('')}}/></label>
            <small>GeoJSON, GeoPackage hoặc Shapefile ZIP · dưới 8 MiB. Tải lên sẽ lưu tệp nguồn trong dự án. Chỉ tạo lớp sau khi xác nhận.</small></>:
            <>
              {!pending&&<div className="ovg-transfer-row"><span>{file?.name}</span><button onClick={()=>{pick(undefined);review(undefined);set(initial);approve([]);warn('')}}>Chọn tệp khác</button></div>}
              <div className="ovg-transfer-grid">
                <label>Lớp trong tệp<select value={settings.member} onChange={e=>update('member',e.target.value)}>
                  <option value="">Chọn lớp…</option>{preview.members.map(item=><option key={item.name} disabled={!item.enabled} value={item.name}>{item.name} · {item.type} {item.dims} · {item.count}{item.crs?' · EPSG:'+item.crs:''}</option>)}
                </select></label>
                <label>Tên lớp mới<input value={name} maxLength={200} onChange={e=>rename(e.target.value)}/></label>
                <label>EPSG nguồn<input value={settings.source} placeholder={String(preview.source??'Cần chỉ định')} onChange={e=>update('source',e.target.value)}/></label>
                <label>EPSG lưu trữ<input value={settings.target} placeholder={String(preview.target??'Theo nguồn')} onChange={e=>update('target',e.target.value)}/></label>
                {(preview.file.format==='shapefile_zip'||preview.needEncoding)&&<label>Mã hóa<input value={settings.encoding} placeholder={preview.encoding||'Ví dụ UTF-8'} onChange={e=>update('encoding',e.target.value)}/></label>}
              </div>
              {preview.members.filter(x=>!x.enabled).map(x=><small key={x.name}>{x.name} · {x.reason||'Chưa hỗ trợ'}</small>)}
              {stale?<small>Thông số đã đổi. Kiểm tra lại trước khi nhập.</small>:<>
                <strong>{preview.type} {preview.dims} · {preview.count} đối tượng · {preview.fields.length} trường{preview.sample?' · Chỉ kiểm tra mẫu':''}</strong>
                <details><summary>Cấu trúc trường dữ liệu</summary>
                  {preview.fields.map((f,i)=><div key={i}>{f.source===f.name?f.name:f.source+' → '+f.name} · {f.type}{f.nullable?'':' · bắt buộc'}</div>)}
                </details>
                {preview.findings.map((f,i)=><p key={i} role={f.level==='error'?'alert':undefined}>{f.code} · {f.message}</p>)}
                {preview.conversions.map((c,i)=><label className="ovg-transfer-note" key={i}>{c.required&&<input type="checkbox" checked={approved.includes(c.code)}
                  onChange={e=>approve(e.target.checked?[...approved,c.code]:approved.filter(a=>a!==c.code))}/>}{c.required?'Chấp thuận · ':''}{c.message}{c.fields.length?' · '+c.fields.join(', '):''}</label>)}
                {!preview.ready&&<small>Chưa đủ điều kiện nhập. Kiểm tra lớp, hệ tọa độ và mã hóa.</small>}
              </>}
            </>}
        </fieldset>
        {retry&&!busy&&<p role="alert">Chưa xác minh được biên nhận. Gửi lại cùng mã để tránh tạo trùng. <code>{retry.operation_id}</code></p>}
        {error&&<p role="alert">{error}</p>}
      </>}
    </section>
    <footer>{busy&&<small role="status">{busy}</small>}<button disabled={!!busy} onClick={dismiss}>{finished?'Đóng':'Hủy'}</button>
      {!finished&&<>
        {pending!==undefined&&<button disabled={!!busy||!key} onClick={release}>Bỏ mã theo dõi</button>}
        {!retry&&pending!==null&&<button className={preview?'':'gis-primary'} disabled={locked||(!file&&!pending)} onClick={checkSource}>{preview?'Kiểm tra lại':pending?'Xem lại nguồn':'Tải lên và kiểm tra'}</button>}
        {preview&&<button className="gis-primary" disabled={locked||!canSave} onClick={save}>{pending?'Gửi lại cùng mã':'Xác nhận nhập lớp'}</button>}
      </>}
    </footer>
  </dialog>;
}
