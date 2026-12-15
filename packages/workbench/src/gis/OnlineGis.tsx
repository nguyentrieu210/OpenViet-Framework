import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {DockviewApi} from 'dockview-react';
import {useWorkbench} from '../WorkbenchContext';
import {WorkspaceStack} from '../WorkspaceDock';
import {panelKey} from '../registries';
import {safeTool,type MapRequest} from '../assistantTools';
import {mapTools} from './assistant';
import {GisError,type GisClient,type GisProject} from './api';
import {frameworkGis} from './frameworkGis';
import {describe} from './useProject';
import {ProjectContext,useProjectModel,type Panel} from './projectModel';
import {definition,tabs} from './projectPanels';
import {ProjectTools} from './ProjectTools';
import {ProjectProcessing} from './ProjectProcessing';
import './gis.css';
import './online.css';

export type Bind=(send:(command:string)=>void,map?:MapRequest)=>()=>void;
type Props={active:boolean;dark:boolean;bind:Bind};
type Catalog={org:string;projects:GisProject[];project:string};
const components={};

export default function OnlineGis(props:Props){
  const {authToken,principal,organizationName}=useWorkbench();
  const tenant=principal?.tenant_id??'', user=principal?.user_id??'';
  const lastProject='ovf:gis:project:'+tenant+':'+user;
  const credential=useRef(authToken);
  credential.current=authToken;
  const api=useMemo(()=>frameworkGis(()=>credential.current,tenant,user),[tenant,user]);
  const [catalog,setCatalog]=useState<Catalog>();
  const [error,warn]=useState('');
  const [setup,setSetup]=useState(false);
  const [loading,wait]=useState(false);
  const request=useRef<AbortController|null>(null);
  const expire=useCallback(()=>{setCatalog(undefined);warn('Phiên GIS đã kết thúc.');},[]);
  const load=useCallback(async (id='',initialize=false,probe=false)=>{
    if(probe&&request.current)return;
    request.current?.abort();
    const controller=new AbortController();
    request.current=controller;
    const signal=controller.signal;
    if(!probe){wait(true);warn('');}
    try{
      const s=await api.session(signal,initialize);
      if(signal.aborted)return;
      setSetup(s.setup);
      if(s.setup){setCatalog(undefined);return;}
      const org=s.organization_id!;
      if(probe){warn('');return;}
      const projects=await api.client.projects(org,signal);
      if(signal.aborted)return;
      if(id&&!projects.some(p=>p.id===id))throw new GisError(403,'Không tìm thấy dự án trong tổ chức.');
      let project=id;
      try{
        const last=sessionStorage.getItem(lastProject);
        if(!project&&last&&projects.some(p=>p.id===last))project=last;
        if(project)sessionStorage.setItem(lastProject,project);
      }catch{/* Storage can be disabled. */}
      setCatalog({org,projects,project:project||projects[0]?.id||''});
    }catch(e){
      if(signal.aborted)return;
      if(e instanceof GisError && [401,403].includes(e.status)){setCatalog(undefined);setSetup(false);}
      warn(describe(e));
    }finally{if(!signal.aborted){request.current=null;wait(false);}}
  },[api,lastProject]);
  useEffect(()=>{
    void load();
    return ()=>{request.current?.abort();request.current=null;};
  },[load]);
  useEffect(()=>{
    if(!catalog)return;
    const check=()=>void load('',false,true);
    check();
    window.addEventListener('focus',check);
    const timer=setInterval(check,45000);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',check);};
  },[catalog,load,authToken,props.active]);
  if(!catalog)return <div className="gis-empty" role="status">
    {error || (loading?'Đang kết nối PostGIS…':setup?'Tạo không gian bản đồ cho '+(organizationName||'tổ chức')+' trên máy chủ.':'')}
    {setup&&!loading&&<button onClick={()=>void load('',true)}>Kích hoạt GIS cho {organizationName||'tổ chức'}</button>}
    {error&&!loading&&<button onClick={()=>void load()}>Thử lại</button>}
  </div>;
  return <section className="ovg-online">
    {error&&<div role="alert">{error} <button onClick={()=>void load('',false,true)}>Kết nối lại</button></div>}
    <div className="ovg-online-body" inert={!!error||loading}>
      <Workspace {...props} active={props.active&&!error&&!loading} key={catalog.org+catalog.project} catalog={catalog} client={api.client}
        user={tenant+':'+user} expire={expire} select={id=>void load(id)}/>
    </div>
  </section>;
}

function Workspace({active,dark,bind,catalog,client,user,expire,select}:Props&{
  catalog:Catalog;client:GisClient;user:string;expire:()=>void;select:(id:string)=>void;
}){
  const {org,project,projects}=catalog;
  const scope=useMemo(()=>({organizationId:org,projectId:project}),[org,project]);
  const surface=useMemo(()=>({key:'gis:'+org+':'+project,definition}),[org,project]);
  const [dock,attach]=useState<DockviewApi>();
  const focus=useCallback((_:string,d:DockviewApi)=>attach(d),[]);
  const open=useCallback((id:Panel)=>{
    if(!dock)return;
    const key=panelKey(definition.id,id);
    const existing=dock.getPanel(key);
    if(existing){existing.api.setActive();return;}
    const item=tabs.find(t=>t.id===id)!;
    const map=dock.getPanel(panelKey(definition.id,'map'));
    const direction=id==='details'?'right':id==='layers'?'left':'within';
    dock.addPanel({id:key,component:key,title:item.title,position:map?{referencePanel:map,direction}:undefined,
      initialWidth:direction==='within'?undefined:275});
  },[dock]);
  const m=useProjectModel(scope,expire,open,client);
  const [run]=useState(mapTools);
  useEffect(()=>{
    if(active&&project&&dock)return bind(()=>{},async(tool,signal)=>{
      if(signal.aborted||!safeTool(tool,true))throw Error();
      return run(m,tool);
    });
  },[active,project,dock,bind,run,m]);
  const sourceVersion=document.querySelector<HTMLMetaElement>('meta[name="openviet-gis-source"]')?.content;
  const sourceHref='/gis/source.tar.gz?v='+encodeURIComponent(sourceVersion||new URL(import.meta.url).pathname.split('/').pop()||'dev');
  const busy=m.busy||m.doc.working||!!m.doc.pending;
  return <ProjectContext.Provider value={m}>
    <div role="toolbar" aria-label="Dự án GIS" className="ovg-online-tools">
      {project&&<div className="gis-scopes"><select aria-label="Dự án" value={project} disabled={busy}
        onChange={e=>{if(!m.doc.dirty||confirm('Bỏ thay đổi hiển thị chưa lưu?'))select(e.target.value);}}>
        {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>}
      <ProjectTools client={client} organizationId={org} projectId={project||undefined} disabled={busy||m.doc.dirty}
        onCreated={id=>id===project?m.refresh():select(id)} onExpired={expire}/>
      {project&&!m.failure&&<>
        <ProjectProcessing scope={scope} expire={expire}/>
        <div className="ovg-project-tools">{tabs.map(({id,icon:Icon,title})=>
          <button key={id} type="button" title={title} aria-label={title} onClick={()=>open(id)}><Icon/></button>)}</div>
        {m.busy&&<button className="gis-cancel" disabled={m.saving} onClick={m.cancel}>Hủy thao tác</button>}
      </>}
      <span className="gis-status" aria-live="polite">{m.saving?'Đang lưu…':m.loading?'Đang tải…':m.notice || (m.busy?'Đang chỉnh sửa':'')}</span>
      <a href={sourceHref} title="Mã nguồn dịch vụ GIS · AGPL" download>PostGIS</a>
    </div>
    {!project?<div className="gis-empty" role="status">Chọn “Dự án mới” để bắt đầu bản đồ đầu tiên.</div>:
      m.failure?<div className="gis-empty" role="alert">{m.failure} <button onClick={m.refresh}>Thử lại</button></div>:
      <WorkspaceStack surface={surface} user={user} visible={active} home={false} dark={dark} components={components} onFocus={focus}/>}
  </ProjectContext.Provider>;
}
