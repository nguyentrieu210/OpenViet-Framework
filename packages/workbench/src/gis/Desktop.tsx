import {useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {IconFile,IconFolder,IconSave,IconRefresh,IconPlus,IconEdit,IconLocation,IconStorage,
  IconInfoCircle,IconClose,IconBranch,IconPublic,IconApps} from '@arco-design/web-react/icon';
import type {BusinessWorkspace} from '../WorkspaceDock';
import {DesktopContext} from './desktopContext';
import {useGis} from './projectModel';
import {definition,tabs} from './projectPanels';
import {CreateDialog} from './ProjectTools';
import {Toolbox} from './ProjectProcessing';
import type {GisProject} from './api';
import type {GisEditMode} from './GisMap';
import {editableDraft} from './mapGeometry';
import {MapControls} from './MapControls';
import './desktop.css';

export const onlineLayout:BusinessWorkspace={...definition,panels:tabs.map(t=>t.id==='details'?{...t,initiallyClosed:true}:t)};
export const homeLayout:BusinessWorkspace={...definition,panels:tabs.slice(0,4).map(t=>
  t.id==='map'?{...t,title:'Dự án',component:Welcome,hideSingleTab:true}:t.id==='browser'?{...t,initiallyActive:true}:t)};

function Welcome(){
  const {projects,select,create,locked}=useContext(DesktopContext)!;
  return <main className="ovg-welcome">
    <section><h2>Dự án gần đây</h2>
      <div>{projects.map(p=><button key={p.id} onClick={()=>select(p.id)} disabled={locked}>
        <IconPublic/><span>{p.name}<small>PostgreSQL · PostGIS</small></span>
      </button>)}
      {!projects.length&&<p>Chưa có dự án. Chọn “Dự án trống” để bắt đầu.</p>}</div>
    </section>
    <section><h2>Tin mới</h2>
      <div><article>
        <svg viewBox="0 0 180 108" aria-hidden="true">
          <rect width="180" height="108" fill="#153c52"/>
          <g transform="matrix(1 .24 -.67 .66 47 9)" stroke="#e6ebcf" strokeWidth="1.2">
            <path d="M0 0H124V90H0Z" fill="#65a693"/>
            <path d="M0 0H56L76 37L0 56ZM66 0H124V35L83 36ZM0 63L43 51L53 90H0Z" fill="#d0c884"/>
            <path d="M45 90Q53 45 95 50T124 30" stroke="#b7def1" strokeWidth="8" fill="none"/>
            <path d="M76 75L83 56L103 63L96 82Z" fill="#fcbd58"/>
            <path d="M76 75V50L96 57V82Z" fill="#bd6e42"/><path d="M96 57L103 38V63L96 82Z" fill="#8e4940"/>
            <path d="M76 50L83 31L103 38L96 57Z" fill="#ffe2a8"/>
          </g>
        </svg>
        <span><strong>Xoay và nghiêng ngay trên bản đồ 2D</strong>
          <p>Giữ chuột phải, kéo ngang để xoay hoặc kéo dọc để nghiêng. Nhấn 3D trên la bàn để đổi góc nhìn.</p>
        </span>
      </article></div>
    </section>
    <section><h2>Mẫu dự án</h2>
      <div><button onClick={create} disabled={locked}><i/><span>Dự án trống<small>EPSG:4326 · WGS 84</small></span></button></div>
    </section>
  </main>;
}

type Action={title:string;icon:typeof IconFile;run:()=>void;off?:boolean};
function Menus({items}:{items:Record<string,Action[]>}){
  const ref=useRef<HTMLElement>(null);
  const [menu,open]=useState('');
  useEffect(()=>{
    if(!menu)return;
    const close=(e:Event)=>{if(!ref.current?.contains(e.target as Node))open('')};
    document.addEventListener('pointerdown',close);
    document.addEventListener('focusin',close);
    return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('focusin',close)};
  },[menu]);
  return <nav ref={ref} aria-label="Trình đơn GIS" onKeyDown={e=>{if(e.key==='Escape')open('')}}>
    {Object.entries(items).map(([name,list])=><div key={name} onMouseEnter={()=>{if(menu)open(name)}}>
      <button aria-expanded={name===menu} onClick={()=>open(menu===name?'':name)}>{name}</button>
      {name===menu&&<div className="ovg-menu">{list.map(({title,icon:Icon,run,off})=>
        <button key={title} disabled={off} onClick={()=>{open('');run()}}><Icon/>{title}</button>)}</div>}
    </div>)}
  </nav>;
}

function Strip({actions}:{actions:Action[]}){
  return <div className="ovg-strip">{actions.map(({title,icon:Icon,run,off})=>
    <button key={title} disabled={off} aria-label={title} title={title} onClick={run}><Icon/></button>)}</div>;
}

type Props={projects:GisProject[];select:(id:string)=>void;sourceHref:string;reset?:()=>void;children:ReactNode};
export function Desktop({projects,select,sourceHref,reset,children}:Props){
  const m=useGis(), {projectId,organizationId}=m.scope;
  const [mode,show]=useState<'project'|'layer'|'tools'|'help'>();
  const last=useRef({key:'',id:''});
  const locked=m.busy||m.doc.working||!!m.doc.pending;
  const idle=!projectId||!!m.failure;
  const blocked=locked||idle||m.loading;
  const go=(id:string)=>{if(!locked&&(!m.doc.dirty||confirm('Bỏ thay đổi hiển thị chưa lưu?')))select(id)};
  const create=()=>show('project');
  const file:Action[]=[
    {title:'Dự án mới',icon:IconFile,run:create,off:locked||m.doc.dirty},
    {title:'Mở dự án',icon:IconFolder,run:()=>!projectId?m.open('map'):go('home'),off:locked},
    {title:'Lưu dự án',icon:IconSave,run:m.doc.save,off:blocked||!m.doc.allowed||!m.doc.base||m.doc.conflict||!m.doc.dirty},
    {title:'Làm mới dữ liệu',icon:IconRefresh,run:()=>idle?go('home'):m.refresh(),off:locked||m.loading||m.doc.dirty},
  ];
  const panels:Action[]=tabs.map(({title,id,icon})=>({
    title:!projectId&&id==='map'?'Trang dự án':title,icon,run:()=>m.open(id),
    off:!!m.failure||(!projectId&&!homeLayout.panels?.some(panel=>panel.id===id)),
  }));
  const row=m.layer;
  const layers:Action[]=[
    {title:'Lớp mới',icon:IconPlus,run:()=>show('layer'),off:blocked||m.doc.dirty||!m.doc.allowed},
    {title:'Thông tin lớp hiện tại',icon:IconBranch,off:!row||blocked,run:()=>{if(row){m.inspect(row.meta.id);m.open('details')}}},
  ];
  const edit:Action[]=[
    {title:'Vẽ đối tượng',icon:IconLocation,off:blocked||!row?.visible||!row.meta.canCreate||row.pending||!!row.error||
      !['Point','LineString','Polygon'].includes(row.meta.geometryType),
      run:()=>{if(row){m.draw(row.meta.geometryType as GisEditMode);m.open('map')}}},
    {title:'Sửa đỉnh đối tượng',icon:IconEdit,off:blocked||!row?.visible||!row.meta.canGeometry||!m.feature||!editableDraft(m.feature.geometry),
      run:()=>{m.draw('edit');m.open('map')}},
    {title:'Bỏ chọn đối tượng',icon:IconClose,off:blocked||!m.selection.length,run:()=>m.pick([],'replace')},
  ];
  const tools:Action={title:'Công cụ PostGIS',icon:IconStorage,off:blocked,run:()=>show('tools')};
  const settings:Action={title:'Khôi phục bố cục QGIS',icon:IconApps,off:!reset||locked||m.doc.dirty,run:()=>reset?.()};
  const help:Action={title:'Hướng dẫn GIS',icon:IconInfoCircle,run:()=>show('help')};
  const close=()=>show(undefined);
  return <DesktopContext.Provider value={{projects,select:go,create,locked}}>
    <header className="ovg-desktop">
      <Menus items={{'Dự án':file,'Biên tập':edit,'Xem':panels,'Lớp':[...layers,panels[5]],'Thiết lập':[settings],
        'Cơ sở dữ liệu':[panels[2],panels[6]],'Xử lý':[tools],'Trợ giúp':[help]}}/>
      <div className="ovg-tools-row" role="toolbar" aria-label="Dự án GIS">
        <Strip actions={file}/>
        <div ref={m.mountTools}/>
        {!projectId&&<fieldset disabled className="ov-local-gis-tools">
          <MapControls tool="select" setTool={()=>{}} busy hasLayer={false} visible={false}
            fit={()=>{}} fitLayer={()=>{}} toggleTable={()=>{}}/></fieldset>}
        {!!projectId&&<select aria-label="Dự án" disabled={locked} value={projectId} onChange={e=>go(e.target.value)}>
          {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
      </div>
      <div className="ovg-tools-row" role="toolbar" aria-label="Lớp và số hóa">
        <Strip actions={layers}/><Strip actions={edit}/><Strip actions={panels}/><Strip actions={[tools,settings,help]}/>
        {m.busy&&<button disabled={m.saving} onClick={m.cancel}>Hủy thao tác</button>}
        <span className="gis-status" aria-live="polite">{m.saving?'Đang lưu…':m.loading?'Đang tải…':m.notice || (m.busy?'Đang chỉnh sửa':'')}</span>
        <a href={sourceHref} title="Mã nguồn dịch vụ GIS · AGPL" download>PostGIS</a>
      </div>
    </header>
    {children}
    {(mode==='project'||mode==='layer')&&createPortal(<CreateDialog mode={mode} client={m.gis}
      organizationId={organizationId} projectId={projectId||undefined} disabled={locked||m.doc.dirty}
      onCreated={id=>id===projectId?m.refresh():select(id)} close={close} onExpired={m.expire}/>,document.body)}
    {mode==='tools'&&createPortal(<Toolbox scope={m.scope} expire={m.expire} last={last} close={close}/>,document.body)}
    {mode==='help'&&<Help close={close}/>}
  </DesktopContext.Provider>;
}

function Help({close}:{close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  return createPortal(<dialog ref={dialog} className="ovg-create" onClose={close}>
    <h2>Thao tác bản đồ</h2>
    <p>Mở dự án, chọn lớp trong tab Lớp dữ liệu rồi chọn một đối tượng để xem thuộc tính.</p>
    <p>Giữ chuột phải để xoay và nghiêng. Cuộn chuột để phóng to hoặc thu nhỏ.</p>
    <p>Khi vẽ hoặc đo, nhập X và Y trong Số hóa nâng cao. Sau đỉnh đầu tiên có thể nhập khoảng cách và phương vị.</p>
    <p>Kéo tab để sắp xếp các khung. Vào Thiết lập để khôi phục bố cục ban đầu.</p>
    <button onClick={close}>Đóng</button>
  </dialog>,document.body);
}
