import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconApps, IconCommand, IconLocation, IconRefresh, IconStorage, IconMenu, IconInfoCircle, IconPoweroff } from '@arco-design/web-react/icon';
import type { DockviewApi } from 'dockview-react';
import { WorkbenchContext } from '../WorkbenchContext';
import { WorkspaceStack, initializeSurface, type BusinessWorkspace } from '../WorkspaceDock';
import { HomeProvider } from '../components/WorkHome';
import { ProductMark } from '../components/ProductMark';
import { CommandPalette } from '../components/CommandPalette';
import { CommandRegistry, MetadataRegistry, panelKey } from '../registries';
import { clearPersistedLayout } from '../layout';
import { GisError, type GisOrganization, type GisProject, type GisScope } from './api';
import { describe, gis } from './useProject';
import { useProjectModel, ProjectContext, type Panel } from './projectModel';
import { MapPanel, LayersPanel, DetailsPanel, TablePanel } from './Panels';
import { ProjectTools } from './ProjectTools';
import './gis.css';

const tabs = [
  {id:'map',title:'Bản đồ',component:MapPanel,icon:IconLocation},
  {id:'layers',title:'Lớp dữ liệu',component:LayersPanel,icon:IconMenu,placement:{relativeTo:'map',direction:'left',size:256}},
  {id:'details',title:'Thuộc tính',component:DetailsPanel,icon:IconInfoCircle,placement:{relativeTo:'map',direction:'right',size:288}},
  {id:'table',title:'Bảng dữ liệu',component:TablePanel,icon:IconStorage,initiallyClosed:true},
] as const;
const definition:BusinessWorkspace={id:'openviet_gis',title:'OpenViet GIS',panels:tabs};
const metadata=new MetadataRegistry([],[]);
const empty=async()=>{};
const panelComponents={};
type User = {id:string;name:string};
type Catalog={user:User;organizations:GisOrganization[];projects:GisProject[];org:string;project:string;problem?:string};
function path(org:string,project:string) {
  return org && project ? '/app/organizations/'+org+'/projects/'+project+'/map' : '/';
}
function fromUrl(){
  const match=/^\/app\/organizations\/([^/]+)\/projects\/([^/]+)\/map\/?$/.exec(location.pathname);
  return {org:match?.[1] ?? '', project:match?.[2] ?? '', invalid:!match && !['/','/app','/app/'].includes(location.pathname)};
}

export default function GisWorkbench() {
  const [route,routeTo]=useState(fromUrl);
  const [catalog,setCatalog]=useState<Catalog>();
  const [failure,fail]=useState('');
  const [login,askLogin]=useState(false);
  const expire=useCallback(()=>{setCatalog(undefined);askLogin(true);},[]);
  function navigate(org='',project=''){
    setCatalog(undefined); fail('');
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
    {login ? <a className="gis-primary" href={gis.loginUrl(location.pathname)}>Đăng nhập với OpenViet ID</a> :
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
  const [palette,show]=useState(false);
  const [logoutError,setError]=useState('');
  const surface=useMemo(()=>({key:'gis:'+org+':'+project,definition}),[org,project]);
  const onFocus=useCallback((_:string,api:DockviewApi)=>{attach(api);change(api.activePanel?.id ?? null);},[]);
  const open=useCallback((id:Panel)=>{
    if(!dock)return;
    const key=panelKey(definition.id,id);
    const panel=dock.getPanel(key);
    if(panel){panel.api.setActive();return;}
    const item=tabs.find(t=>t.id===id)!;
    const map=dock.getPanel(panelKey(definition.id,'map'));
    const direction=window.innerWidth<900 ? 'within' : id==='details'?'right':id==='layers'?'left':'within';
    dock.addPanel({id:key,component:key,title:item.title,
      position:map ? {referencePanel:map,direction}:undefined,initialWidth:direction==='within'?undefined:275});
  },[dock]);
  const m=useProjectModel(scope,expire,open);
  const commands=useMemo(()=>{
    const registry=new CommandRegistry();
    for(const item of tabs)registry.register({id:item.id,title:item.title,group:'OpenViet GIS',keywords:['GIS',item.id],run:()=>open(item.id)});
    registry.register({id:'reset',title:'Đặt lại bố cục',group:'Không gian làm việc',keywords:['reset'],run:()=>{
      if(!dock || m.busy)return;
      clearPersistedLayout(surface.key,user.id); dock.clear(); initializeSurface(dock,surface);
    }});
    return registry;
  },[open,dock,surface,user.id,m.busy]);
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k' && !document.querySelector('dialog[open]')){
        event.preventDefault();show(true);
      }
    }
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[]);
  const total=m.mapLayers.reduce((n,l)=>n+l.features.length,0);
  const dirty=m.busy;
  const title=projects.find(p=>p.id===project)?.name;
  useEffect(()=>{document.title=title ? title+' · OpenViet GIS':'OpenViet GIS';},[title]);
  return <WorkbenchContext.Provider value={{
    metadata,commands,health:null,activePanelId:active,authToken:'',principal:null,authError:'',permissions:[],
    overviewTitle:'Bản đồ',overviewSubtitle:'OpenViet GIS',realtimeConnected:false,lastRealtimeEvent:null,
    openPalette:()=>show(true),openSessionDialog:()=>{},refreshCustomDocTypes:empty,refreshPermissions:empty,
  }}>
    <HomeProvider enabled={false} active dock={null} user={user.id} chooseLayout={null} reset={0}>
      <ProjectContext.Provider value={m}>
      <main className="shell ovf-workbench gis-workbench">
        <header className="gis-top">
          <div className="gis-brand"><span><ProductMark/></span>OpenViet <b>GIS</b></div>
          <div className="gis-scopes">
            <select aria-label="Tổ chức" disabled={dirty || !organizations.length} value={org} onChange={e=>navigate(e.target.value)}>
              {organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>
            <select aria-label="Dự án" disabled={dirty || !projects.length} value={project} onChange={e=>navigate(org,e.target.value)}>
              {!project && <option value="">Chọn dự án</option>}
              {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </div>
          {org && <ProjectTools key={org+project} organizationId={org} projectId={project||undefined} disabled={dirty}
            onExpired={expire} onCreated={id=>id===project ? m.refresh():navigate(org,id)}/>}
          <button aria-label="Tìm lệnh" title="Tìm lệnh (Ctrl+K)" onClick={()=>show(true)}><IconCommand/> <kbd>Ctrl K</kbd></button>
          <span className="gis-user">{user.name}</span>
          <button aria-label="Đăng xuất" title="Đăng xuất" disabled={dirty} onClick={()=>void gis.logout().then(expire).catch(e=>setError(describe(e)))}><IconPoweroff/></button>
        </header>
        {logoutError && <p role="alert">{logoutError}</p>}
        {!project ? <div className="gis-empty" role="status">{catalog.problem || (org?'Chưa có dự án.':'Chưa có tổ chức hoạt động.')}</div> :
          <>
            <div className="gis-body">
              <nav aria-label="Công cụ bản đồ" className="gis-rail">
                {tabs.map(({id,title,icon:Icon})=><button key={id} aria-label={title} title={title}
                  aria-pressed={active===panelKey(definition.id,id)} onClick={()=>commands.execute(id)}>
                  <Icon/><span>{id==='layers'?'Lớp':id==='table'?'Bảng':title}</span></button>)}
                <button disabled={dirty} aria-label="Đặt lại bố cục" title="Đặt lại bố cục" onClick={()=>commands.execute('reset')}><IconApps/><span>Bố cục</span></button>
                <button disabled={m.saving || m.loading} aria-label="Tải lại" onClick={m.refresh}><IconRefresh/><span>Tải lại</span></button>
              </nav>
              <div className="workspace">
                {m.failure ? <div className="gis-empty" role="alert">{m.failure} <button onClick={m.refresh}>Thử lại</button></div> :
                <WorkspaceStack user={user.id} surface={surface} visible home={false} dark={false} components={panelComponents} onFocus={onFocus}/>}
              </div>
            </div>
            <footer className="gis-bottom">
              <span role="status">{m.saving?'Đang lưu…':m.loading?'Đang tải bản đồ…':m.notice || (dirty?'Đang chỉnh sửa':m.layer?.meta.name)}</span>
              {dirty && <button disabled={m.saving} onClick={m.cancel}>Hủy thao tác</button>}
              <span>{m.mapLayers.length} lớp · {total} đối tượng đã tải</span><span>WGS 84</span>
            </footer>
          </>}
      </main>
      <CommandPalette commands={commands} open={palette} onClose={()=>show(false)}/>
      </ProjectContext.Provider>
    </HomeProvider>
  </WorkbenchContext.Provider>;
}
