import {useEffect,useRef,useState} from 'react';
import {useGis} from './projectModel';
import {pluginPlan,type Registry} from './pluginPlan';
import {describe} from './useProject';
import {Capabilities,sections} from './Capabilities';
import './team.css';
type Plan=ReturnType<typeof pluginPlan>[number];
export default function PluginManager({close}:{close:()=>void}){
  const {gis,scope}=useGis();
  const dialog=useRef<HTMLDialogElement>(null);
  const [tab,select]=useState<typeof sections[number]>('Chính thức');
  const [data,set]=useState<Registry>(),[error,warn]=useState(''),[busy,wait]=useState(false);
  const [reload,refresh]=useState(0),[filter,search]=useState('');
  const current=useRef<AbortController|undefined>(undefined);
  useEffect(()=>{dialog.current?.showModal()},[]);
  useEffect(()=>{
    const ctl=new AbortController();current.current=ctl;set(undefined);warn('');
    gis.plugins(scope,ctl.signal).then(r=>{if(!ctl.signal.aborted)set(r)},e=>{if(!ctl.signal.aborted)warn(describe(e))});
    return ()=>ctl.abort();
  },[gis,scope.organizationId,scope.projectId,reload]);
  async function apply(plan:Plan,step:Plan['actions'][number]){
    const signal=current.current?.signal;
    if(!signal||signal.aborted||busy||error)return;
    const {o,manifest,active,current:before}=plan;
    const target=step.action.kind==='deactivate'?before:manifest;
    if(!confirm(step.label+' · '+o.name+' '+(target?.version??o.version)+'?\n'+(target?
      'Quyền khai báo · '+(target.permissions.join(', ')||'Không có'):'Chỉ đăng ký. Kiểm tra quyền trước khi bật.')))return;
    wait(true);
    try{
      const latest=pluginPlan(await gis.plugins(scope,signal)).find(p=>p.o.key===o.key);
      if(!latest||latest.active?.revision!==active?.revision||latest.active?.id!==active?.id||
          JSON.stringify(latest)!==JSON.stringify(plan)){
        warn('Gói hoặc trạng thái đã thay đổi. Hãy làm mới.');return;
      }
      await gis.pluginWrite(scope,step.action,signal);
      if(!signal.aborted)refresh(n=>n+1);
    }catch(e){if(!signal.aborted)warn(describe(e)+' Làm mới để kiểm tra trước khi tiếp tục.')}
    finally{if(!signal.aborted)wait(false)}
  }
  const rows=data?pluginPlan(data).filter(p=>(p.o.name+' '+p.o.key).toLowerCase().includes(filter.trim().toLowerCase())):[];
  return <dialog aria-label="Tiện ích GIS" ref={dialog} className="ovg-create ovg-plugins"
    onCancel={e=>{if(busy)e.preventDefault()}} onClose={close}>
    <header><strong>Tiện ích GIS</strong><button disabled={busy} onClick={close}>Đóng</button></header>
    <section>
      <nav className="ovg-service-actions">{sections.map(name=><button key={name} disabled={busy} aria-pressed={tab===name} onClick={()=>select(name)}>{name}</button>)}</nav>
      <div>{tab==='Chính thức'&&<input type="search" placeholder="Tìm tiện ích chính thức" aria-label="Tìm tiện ích" value={filter} onChange={e=>search(e.target.value)}/>}
        <button disabled={busy} onClick={()=>refresh(n=>n+1)}>Làm mới</button></div>
      {error&&<p role="alert">{error}</p>}
      {!data&&!error&&<p role="status">Đang đọc danh mục…</p>}
      {tab!=='Chính thức'?data&&<Capabilities tab={tab} key={tab+scope.projectId} data={data}/>:<>
      {data&&!rows.length&&<p>Không có tiện ích phù hợp.</p>}
      {rows.map(plan=>{
        const {o,manifest,active,current:before}=plan;
        return <article key={o.key}>
          <div><strong>{o.name} · {o.version}</strong><span>{active?(active.status==='active'?'Đang bật':'Đã tắt')+' · '+active.version:manifest?'Đã đăng ký':'Chưa đăng ký'}</span></div>
          <p>{o.description}</p>
          {active?.incompatible&&<p role="alert">Bản đang dùng chưa tương thích với máy chủ.</p>}
          {manifest&&!manifest.enabled&&<p>Tổ chức đã khóa phiên bản này.</p>}
          {before&&manifest?.id!==before.id&&<small>Quyền hiện tại · {before.permissions.join(', ')||'Không có'}</small>}
          {manifest&&<small>API {manifest.api} · Quyền · {manifest.permissions.join(', ')||'Không có'}</small>}
          <details><summary>Khả năng và phụ thuộc</summary>
            <pre>{JSON.stringify(o.capabilities,null,2)}</pre>
            {manifest?.requirements!=null?<pre>{JSON.stringify(manifest.requirements,null,2)}</pre>:'Máy chủ chưa công bố danh sách phụ thuộc.'}
          </details>
          <div>{plan.actions.map(step=><button key={step.action.kind} disabled={busy||!!error} onClick={()=>apply(plan,step)}>{step.label}</button>)}</div>
        </article>;
      })}
    </>}
    </section>
  </dialog>;
}
