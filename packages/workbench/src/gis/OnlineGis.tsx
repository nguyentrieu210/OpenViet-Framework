import {MeasureProvider} from './MeasureOptions';
import {navigate} from '../identity/navigation';
import {projectRef,projectLink} from './projectLink';
import {FeatureDialog} from './Panels';
import {LayerExport} from './LayerExport';
import {LayerProperties} from './LayerProperties';
import {closeEmptyInspector,openDigitizing} from './projectPanels';
import {useSideStack} from './DockTool';
import {lazy,Suspense,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {DockviewApi} from 'dockview-react';
import {useWorkbench} from '../WorkbenchContext';
import {WorkspaceStack,initializeSurface} from '../WorkspaceDock';
import {Desktop,homeLayout,onlineLayout} from './Desktop';
import {safeTool,type MapRequest} from '../assistantTools';
import {mapTools} from './assistant';
import {GisError,type GisClient,type GisProject} from './api';
import {frameworkGis} from './frameworkGis';
import {describe} from './useProject';
import {ProjectContext,useProjectModel,type Panel} from './projectModel';
import {gisSurface,showPanel} from './projectPanels';
import './gis.css';
import './online.css';
import {projectModule} from './projectStore';
import {LocalProjectView,type LocalSession} from './LocalProjectView';

export type Bind=(send:(command:string)=>void,map?:MapRequest)=>()=>void;
const ThreeImport=lazy(()=>import('./ProjectImport'));
const FlightImport=lazy(()=>import('./FlightImport'));
type Props={active:boolean;dark:boolean;bind:Bind;incoming?:File;consumed?:()=>void};
type Catalog={owner:string;org:string;projects:GisProject[];project:string};
const components={};

export default function OnlineGis(props:Props){
  const {authToken,principal,organizationName}=useWorkbench();
  const tenant=principal?.tenant_id??'', user=principal?.user_id??'';
  const lastProject='ovf:gis:project:'+tenant+':'+user;
  const [connected,online]=useState(navigator.onLine);
  const credential=useRef(authToken);
  credential.current=authToken;
  const api=useMemo(()=>frameworkGis(()=>credential.current,tenant,user),[tenant,user]);
  const [loaded,setCatalog]=useState<Catalog>();
  const catalog=loaded?.owner===lastProject?loaded:undefined;
  const [error,warn]=useState('');
  const [setup,setSetup]=useState(false);
  const [loading,wait]=useState(false);
  const request=useRef<AbortController|null>(null);
  const probing=useRef(false);
  const checked=useRef<Catalog|undefined>(undefined);
  const expire=useCallback(()=>{setCatalog(undefined);warn('Phiên GIS đã kết thúc.');},[]);
  const load=useCallback(async (id='',initialize=false,probe?:Catalog)=>{
    if(probe&&request.current&&!probing.current)return;
    probing.current=!!probe;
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
      if(probe&&org!==probe.org)throw new GisError(403,'Tổ chức GIS đã thay đổi. Vui lòng mở lại dự án.');
      const projects=await api.client.projects(org,signal);
      if(signal.aborted)return;
      if(probe){
        if(probe.project){
          if(!projects.some(p=>p.id===probe.project))throw new GisError(403,'Bạn không còn quyền mở dự án này.');
          await api.client.checkAccess({organizationId:org,projectId:probe.project},signal);
        }
        if(!signal.aborted){online(navigator.onLine);warn('');}
        return;
      }
      const query=new URLSearchParams(location.search);
      const hint=!id&&query.get('app')==='openviet_gis'?projectRef(query):undefined;
      if(hint===null||hint&&hint.organizationId!==org)throw new GisError(403,'Liên kết không thuộc tổ chức GIS đang mở.');
      if(hint)id=hint.projectId;
      const home=id==='home';
      if(id&&!home&&!projects.some(p=>p.id===id))throw new GisError(403,'Không tìm thấy dự án trong tổ chức.');
      let project=home?'':id;
      try{
        const last=sessionStorage.getItem(lastProject);
        if(home)sessionStorage.removeItem(lastProject);
        if(!home&&!project&&last&&projects.some(p=>p.id===last))project=last;
        if(project){
          sessionStorage.setItem(lastProject,project);
          const recent=[project,...(sessionStorage.getItem(lastProject+':recent')||'').split(',').filter(p=>p&&p!==project)];
          sessionStorage.setItem(lastProject+':recent',recent.slice(0,20).join(','));
        }
        const order=(sessionStorage.getItem(lastProject+':recent')||'').split(',');
        const rank=(p:GisProject)=>order.includes(p.id)?order.indexOf(p.id):order.length;
        projects.sort((a,b)=>rank(a)-rank(b));
      }catch{/* Storage can be disabled. */}
      online(navigator.onLine);
      if(!hint&&id&&query.get('app')==='openviet_gis'&&query.has('ovg_project'))
        navigate(home?'/app?app=openviet_gis':projectLink({organizationId:org,projectId:project}),{replace:true});
      setCatalog({owner:lastProject,org,projects,project});
    }catch(e){
      if(signal.aborted)return;
      if(e instanceof GisError && [401,403,404].includes(e.status)){setCatalog(undefined);setSetup(false);}
      if(probe&&!(e instanceof GisError)){online(false);warn('');return;}
      warn(describe(e));
    }finally{if(!signal.aborted){request.current=null;wait(false);}}
  },[api,lastProject]);
  useEffect(()=>{
    void load();
    return ()=>{request.current?.abort();request.current=null;};
  },[load]);
  useEffect(()=>{
    if(!catalog)return;
    const check=()=>void load('',false,catalog);
    // Opening a project already fetched its session. Revalidate on activation and token rotation.
    if(checked.current===catalog&&props.active)check();
    checked.current=catalog;
    const offline=()=>online(false);
    window.addEventListener('offline',offline);
    window.addEventListener('online',check);
    window.addEventListener('focus',check);
    const timer=setInterval(check,45000);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',check);window.removeEventListener('offline',offline);window.removeEventListener('online',check);};
  },[catalog,load,authToken,props.active]);
  if(!catalog)return <div className="gis-empty" role="status">
    {error || (loading?'Đang kết nối PostGIS…':setup?'Tạo không gian bản đồ cho '+(organizationName||'tổ chức')+' trên máy chủ.':'')}
    {setup&&!loading&&<button onClick={()=>void load('',true)}>Kích hoạt GIS cho {organizationName||'tổ chức'}</button>}
    {error&&!loading&&<><button onClick={()=>void load()}>Thử lại</button>
      {new URLSearchParams(location.search).has('ovg_project')&&<button onClick={()=>void load('home')}>Danh sách dự án</button>}</>}
  </div>;
  return <section className="ovg-online">
    {!connected&&!error&&<div role="status">Mất kết nối · Thay đổi đã lưu sẽ tự đồng bộ khi có mạng.</div>}
    {error&&<div role="alert">{error} <button onClick={()=>void load('',false,catalog)}>Kết nối lại</button></div>}
    <div className="ovg-online-body" inert={!!error||loading}>
      <Workspace {...props} connected={connected&&!error&&!loading} active={props.active&&!error&&!loading} key={JSON.stringify([tenant,user,catalog.org,catalog.project])} catalog={catalog} client={api.client}
        user={tenant+':'+user} expire={expire} select={id=>void load(id)}/>
    </div>
  </section>;
}

function Workspace({active,connected,incoming,consumed,dark,bind,catalog,client,user,expire,select}:Props&{
  connected:boolean;catalog:Catalog;client:GisClient;user:string;expire:()=>void;select:(id:string)=>void;
}){
  const {org,project,projects}=catalog;
  const scope=useMemo(()=>({organizationId:org,projectId:project}),[org,project]);
  const surface=useMemo(()=>({key:gisSurface(org,project),definition:project?onlineLayout:homeLayout}),[org,project]);
  const [dock,attach]=useState<DockviewApi>();
  const focus=useCallback((_:string,d:DockviewApi)=>attach(d),[]);
  const open=useCallback((id:Panel)=>showPanel(dock,id),[dock]);
  const [local,setLocal]=useState<LocalSession>();
  const prepared=useRef(false);
  useEffect(()=>{
    if(!connected||!project||prepared.current)return;
    prepared.current=true;
    void projectModule().then(mod=>mod.prepare?.()).catch(()=>{prepared.current=false;});
  },[connected,project]);

  const m=useProjectModel(scope,expire,open,client,user,user,connected&&!local);
  function openLocal(s:LocalSession){if(!m.delta.batch&&!m.doc.dirty&&!m.doc.pending&&!m.doc.conflict&&!m.busy){setLocal(s);return true;}return false;}
  useSideStack(dock,surface.key+':'+ user,m.sketching,m.digitizing,openDigitizing);
  const inspecting=!!(m.selected&&m.layer?.visible&&m.layer.meta.id===m.selected.layerId&&
    (m.feature||m.layer.pending||m.loading));
  useLayoutEffect(()=>{
    if(active&&project&&!inspecting&&!m.draft&&!m.loading)closeEmptyInspector(dock);
  },[dock,active,project,inspecting,m.draft,m.loading]);
  const [run]=useState(mapTools);
  useEffect(()=>{
    if(active&&!local&&project&&dock)return bind(()=>{},async(tool,signal)=>{
      if(signal.aborted||!safeTool(tool,true))throw Error();
      return run(m,tool);
    });
  },[active,local,project,dock,bind,run,m]);
  const sourceVersion=document.querySelector<HTMLMetaElement>('meta[name="openviet-gis-source"]')?.content;
  const sourceHref='/gis/source.tar.gz?v='+encodeURIComponent(sourceVersion||new URL(import.meta.url).pathname.split('/').pop()||'dev');
  return <ProjectContext.Provider value={m}>
    <MeasureProvider scope={JSON.stringify([user,org,project])} project={m.doc.projectCrs}>
      {active&&!local&&incoming&&consumed&&!!project&&!m.loading&&!m.busy&&!m.failure&&!m.doc.working&&!m.doc.pending&&!m.doc.dirty&&
        <Suspense fallback={null}>{incoming.name==='3D.geojson'
          ? <ThreeImport file={incoming} title="Nhập đường hoặc vùng đo 3D" close={consumed}/>
          : <FlightImport projects={projects} select={select} file={incoming} close={consumed} project={projects.find(v=>v.id===project)?.name??'Dự án hiện tại'}/>}</Suspense>}
      {m.modalDraft&&m.layer&&<FeatureDialog/>}
      {m.exportId&&<LayerExport key={m.exportId}/>}
      {m.properties&&<LayerProperties key={m.properties}/> }
    <Desktop preferenceScope={JSON.stringify([user,org])} active={active&&!local} localActive={!!local} dock={dock} projects={projects} select={select} sourceHref={sourceHref}
      openLocal={openLocal} reset={dock?()=>{dock.clear();initializeSurface(dock,surface);}:undefined}>
      {local?<LocalProjectView session={local} connected={connected} scope={scope} gis={client}
          close={()=>{setLocal(undefined);m.refresh();}}/>:m.failure?<div className="gis-empty" role="alert">{m.failure} <button onClick={m.refresh}>Thử lại</button></div>:
        <WorkspaceStack surface={surface} user={user} visible={active} home={false} dark={dark} components={components} onFocus={focus}/>}
    </Desktop>
  </MeasureProvider></ProjectContext.Provider>;
}
