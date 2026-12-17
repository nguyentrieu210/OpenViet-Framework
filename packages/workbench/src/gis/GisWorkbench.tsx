import {FeatureDialog} from './Panels';
import {LayerExport} from './LayerExport';
import {LayerProperties} from './LayerProperties';
import {openDigitizing} from './projectPanels';
import {useSideStack} from './DockTool';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconRefresh } from '@arco-design/web-react/icon';
import type { DockviewApi } from 'dockview-react';
import { WorkbenchContext } from '../WorkbenchContext';
import { initializeSurface } from '../WorkspaceDock';
import { HomeProvider } from '../components/WorkHome';
import { ProductMark } from '../components/ProductMark';
import { Modal } from '@arco-design/web-react';
import { WorkbenchFrame } from '../WorkbenchFrame';
import { useMapAssistant, useWorkspaceParent } from '../ServiceWorkspace';
import { useWorkbenchFrame } from '../useWorkbenchFrame';
import { CommandRegistry, MetadataRegistry, panelKey } from '../registries';
import { clearPersistedLayout } from '../layout';
import { GisError, type GisOrganization, type GisProject, type GisScope } from './api';
import { describe, gis } from './useProject';
import { useProjectModel, ProjectContext, type Panel } from './projectModel';
import { definition, tabs, gisSurface, showPanel } from './projectPanels';
import { ProjectTools } from './ProjectTools';
import { ProjectProcessing } from './ProjectProcessing';
import './gis.css';

const metadata=new MetadataRegistry([],[]);
const empty=async()=>{};
const panelComponents={};
type User = {id:string;name:string};
type Provider = {id:string;name:string;existingOnly:boolean};
type Catalog={user:User;organizations:GisOrganization[];projects:GisProject[];org:string;project:string;problem?:string};
function path(org:string,project:string) {
  return org && project ? '/app/organizations/'+org+'/projects/'+project+'/map' : '/';
}
function fromUrl(){
  const match=/^\/app\/organizations\/([^/]+)\/projects\/([^/]+)\/map\/?$/.exec(location.pathname);
  return {org:match?.[1] ?? '', project:match?.[2] ?? '', invalid:!match && !['/','/app','/app/'].includes(location.pathname)};
}

export default function GisWorkbench() {
  const host = useWorkspaceParent();
  const [route,routeTo]=useState(fromUrl);
  const [catalog,setCatalog]=useState<Catalog>();
  const [failure,fail]=useState('');
  const [login,askLogin]=useState(false);
  const expire=useCallback(()=>{setCatalog(undefined);askLogin(true);},[]);
  // Only providers the server configured are offered; a failure offers none.
  const [providers,setProviders]=useState<Provider[]|string>();
  useEffect(()=>{
    if(!login)return;
    const controller=new AbortController();
    setProviders(undefined);
    gis.signInProviders(controller.signal).then(setProviders,error=>{if(!controller.signal.aborted)setProviders(describe(error));});
    return ()=>controller.abort();
  },[login]);
  function navigate(org='',project=''){
    askLogin(false); setCatalog(undefined); fail('');
    history.replaceState(null,'',path(org,project));
    routeTo({org,project,invalid:false});
  }
  useEffect(()=>{
    const controller=new AbortController(), signal=controller.signal;
    void (async()=>{
      try {
        const user=await gis.session(signal);
        const organizations=await gis.organizations(signal);
        if(route.invalid || (route.org && !organizations.some(o=>o.id===route.org)))
          throw new GisError(403,'Liên kết không hợp lệ hoặc bạn không có quyền truy cập tổ chức này.');
        const org=route.org || organizations[0]?.id || '';
        const projects=org ? await gis.projects(org,signal) : [];
        const missing=route.project && !projects.some(p=>p.id===route.project);
        const project=missing ? '' : route.project || projects[0]?.id || '';
        if (signal.aborted) return;
        if(project) history.replaceState(null,'',path(org,project)+location.search);
        setCatalog({user,organizations,projects,org,project,problem:missing?'Dự án không tồn tại hoặc bạn chưa được cấp quyền.':undefined});
      } catch(error) {
        if(signal.aborted)return;
        if(error instanceof GisError && error.status===401)expire();
        else fail(describe(error));
      }
    })();
    return ()=>controller.abort();
  },[route,expire]);
  if(!catalog)return <main className="gis-welcome"><section>
    <div><ProductMark/></div><h1>OpenViet GIS</h1>
    {login ? <>
        {providers===undefined ? <p role="status">Đang tải cách đăng nhập…</p> :
          typeof providers==='string' ? <><p role="alert">{providers}</p>
            <button onClick={()=>navigate(route.org,route.project)}>Thử lại</button></> :
          providers.length ? providers.map(p=><p key={p.id}>
            <a className="gis-primary" target={host ? '_blank' : undefined} rel="noopener noreferrer"
              href={gis.loginUrl(location.pathname,p.id)}>Đăng nhập với {p.name}</a>
            {p.existingOnly && <><br/><small>{p.name} chỉ nhận tài khoản đã liên kết với OpenViet GIS.</small></>}</p>) :
          <p role="alert">Máy chủ GIS chưa cấu hình cách đăng nhập.</p>}
        {host && <p><button onClick={()=>navigate(route.org,route.project)}>Đã đăng nhập, mở bản đồ</button></p>}
      </> :
      failure ? <><p role="alert">{failure}</p><button onClick={()=>navigate()}>Mở danh sách dự án</button></> :
        <p role="status">Đang mở không gian bản đồ…</p>}
  </section></main>;
  return <Workspace key={[catalog.user.id,catalog.org,catalog.project].join(':')} catalog={catalog}
    scope={{organizationId:catalog.org,projectId:catalog.project}} navigate={navigate} expire={expire}/>;
}

function Workspace({catalog,scope,navigate,expire}:{catalog:Catalog;scope:GisScope;navigate:(org:string,project?:string)=>void;expire:()=>void}) {
  const {org,project,projects,organizations,user}=catalog;
  const [dock,attach]=useState<DockviewApi|null>(null);
  const [active,change]=useState<string|null>(null);
  const frame = useWorkbenchFrame({ preferenceScope: 'OpenViet GIS:' + user.id });
  const { closeMobile, setSessionOpen } = frame;
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError,setError]=useState('');
  const signOutEverywhere=async()=>{
    if(signingOut||!window.confirm('Đăng xuất khỏi mọi thiết bị? Mọi phiên OpenViet GIS của tài khoản này sẽ bị thu hồi. Phiên tại nhà cung cấp danh tính không bị kết thúc.'))return;
    setSigningOut(true); setError('');
    try { await gis.logoutAll(); expire(); }
    catch(e) {
      setError(e instanceof GisError&&e.status===404 ? 'Máy chủ GIS này chưa hỗ trợ đăng xuất mọi thiết bị.' : describe(e));
      setSigningOut(false);
    }
  };
  // Keep this key stable while resizing so the mounted panels retain any edits.
  const [compact] = useState(() => window.matchMedia('(max-width: 768px)').matches);
  const surface=useMemo(()=>({key:gisSurface(org,project)+(compact ? ':mobile' : ''),definition}),[org,project,compact]);
  const onFocus=useCallback((_:string,api:DockviewApi)=>{attach(api);change(api.activePanel?.id ?? null);},[]);
  const open=useCallback((id:Panel)=>{
    closeMobile();
    showPanel(dock,id,compact);
  },[dock,closeMobile,compact]);
  useEffect(() => {
    if (!dock || compact) return;
    const narrow = window.matchMedia('(max-width: 768px)');
    let expanded = false;
    const sync = () => {
      const panel = dock.activePanel;
      if (!narrow.matches) {
        if (expanded && dock.hasMaximizedGroup()) dock.exitMaximizedGroup();
        expanded = false;
      } else if (panel && dock.groups.length > 1 && !panel.api.isMaximized()) {
        expanded = true;
        dock.maximizeGroup(panel);
      }
    };
    sync();
    narrow.addEventListener('change', sync);
    const subscription = dock.onDidActivePanelChange(sync);
    return () => { narrow.removeEventListener('change', sync); subscription.dispose(); };
  }, [dock, compact]);
  const m=useProjectModel(scope,expire,open,undefined,undefined,user.id);
  useSideStack(dock,surface.key+':'+ user.id,m.sketching,m.digitizing,openDigitizing);
  useMapAssistant(m,!!project&&!!dock&&!signingOut);
  const commands=useMemo(()=>{
    const registry=new CommandRegistry();
    registry.register({id:'nav:overview', title:'Tổng quan', group:'Không gian làm việc', keywords:['home'],
      run:()=>{ closeMobile(); if (project && !m.failure) open('map'); else navigate(org); }});
    if (project && !m.failure) {
      for (const item of tabs) registry.register({
        id:panelKey(definition.id,item.id), title:item.title, group:definition.title,
        keywords:['GIS',item.id], run:()=>open(item.id),
      });
      if (!m.busy) registry.register({
        id:'workbench:reset-layout', title:'Đặt lại bố cục', group:'Không gian làm việc', keywords:['reset'],
        run:()=>{
          if(!dock)return;
          clearPersistedLayout(surface.key,user.id);
          dock.clear();
          initializeSurface(dock,surface);
        },
      });
    }
    return registry;
  },[open,dock,surface,user.id,m.busy,m.failure,project,org,navigate,closeMobile]);
  const total=m.mapLayers.reduce((n,l)=>n+l.features.length,0);
  const dirty=m.busy || signingOut || m.doc.working || m.doc.dirty;
  const leave=(organization:string,target?:string)=>{
    if(m.doc.dirty&&!window.confirm('Rời dự án và bỏ thay đổi hiển thị chưa lưu?'))return;
    navigate(organization,target);
  };
  const title=projects.find(p=>p.id===project)?.name;
  useEffect(()=>{document.title=title ? title+' · OpenViet GIS':'OpenViet GIS';},[title]);
  const toolbar = <>
    <div className="gis-scopes">
      <select aria-label="Tổ chức" disabled={m.busy||signingOut||m.doc.working||!organizations.length} value={org} onChange={e=>leave(e.target.value)}>
        {organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>
      <select aria-label="Dự án" disabled={m.busy||signingOut||m.doc.working||!projects.length} value={project} onChange={e=>leave(org,e.target.value)}>
        {!project && <option value="">Chọn dự án</option>}
        {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
    </div>
    {org && <ProjectTools key={org+project} organizationId={org} projectId={project||undefined} disabled={dirty}
      onExpired={expire} onCreated={id=>id===project ? m.refresh():navigate(org,id)}/>}
    {project && !m.failure && <ProjectProcessing key={org+project} scope={scope} expire={expire}/>}
    {project && <button className="gis-reload" type="button" disabled={m.saving || m.loading || m.doc.working || !!m.doc.pending}
      aria-label="Tải lại" title="Tải lại" onClick={m.refresh}><IconRefresh /></button>}
    {m.busy && <button className="gis-cancel" type="button" disabled={m.saving} onClick={m.cancel}>Hủy thao tác</button>}
  </>;
  const placeholder = !project
    ? <div className="gis-empty" role="status">{catalog.problem || (org?'Chưa có dự án.':'Chưa có tổ chức hoạt động.')}</div>
    : m.failure ? <div className="gis-empty" role="alert">{m.failure} <button onClick={m.refresh}>Thử lại</button></div> : null;
  return <WorkbenchContext.Provider value={{
    workspaceApp:definition.id, workspace:placeholder ? undefined : definition, workspaceActive:true,
    displayName:user.name, organizationName:organizations.find(o=>o.id===org)?.name,
    metadata,commands,health:null,activePanelId:active,authToken:'',principal:null,authError:'',permissions:[],
    overviewTitle:'Bản đồ',overviewSubtitle:definition.title,realtimeConnected:false,lastRealtimeEvent:null,
    openPalette:()=>frame.setPaletteOpen(true),openSessionDialog:()=>setSessionOpen(true),
    refreshCustomDocTypes:empty,refreshPermissions:empty,
  }}>
    <HomeProvider enabled={false} active dock={null} chooseLayout={null}>
      <ProjectContext.Provider value={m}>
      {m.modalDraft&&m.layer&&<FeatureDialog/>}
      {m.exportId&&<LayerExport key={m.exportId}/>}
      {m.properties&&<LayerProperties key={m.properties}/> }
        <WorkbenchFrame frame={frame} mode="business" brandName={definition.title} brandSubtitle="Bản đồ"
          authenticated sessionLabel={user.name} resetDisabled={dirty || !!placeholder || !dock}
          dock={{user:user.id, surface, components:panelComponents, onFocus}}
          toolbar={toolbar} placeholder={placeholder} online={!m.failure}
          status={<span className="gis-status" aria-live="polite">{m.failure ? 'Lỗi tải bản đồ' :
            m.saving?'Đang lưu…':m.loading?'Đang tải bản đồ…':m.notice || (m.busy?'Đang chỉnh sửa':m.layer?.meta.name || 'Đã kết nối')}</span>}
          detail={project && !m.failure && <>{m.mapLayers.length} lớp · {total} đối tượng đã tải · WGS 84</>}>
          <Modal visible={frame.sessionOpen} title="Phiên làm việc" okText="Đăng xuất" cancelText="Đóng"
            style={{maxWidth:'calc(100vw - 32px)'}} confirmLoading={signingOut} okButtonProps={{disabled:dirty}}
            onCancel={()=>setSessionOpen(false)} onOk={async()=>{
              if (dirty) return;
              setSigningOut(true);
              try { await gis.logout(); expire(); }
              catch(e) { setError(describe(e)); setSigningOut(false); }
            }}>
            <strong>{user.name}</strong> · OpenViet ID
            {m.doc.dirty && <p>Lưu hoặc tải lại cấu hình bản đồ trước khi đăng xuất.</p>}
            {m.busy && <p>Hoàn tất hoặc hủy chỉnh sửa trước khi đăng xuất.</p>}
            <p><button type="button" disabled={dirty} onClick={()=>void signOutEverywhere()}>Đăng xuất mọi thiết bị</button></p>
            {logoutError && <p role="alert">{logoutError}</p>}
          </Modal>
        </WorkbenchFrame>
      </ProjectContext.Provider>
    </HomeProvider>
  </WorkbenchContext.Provider>;
}
