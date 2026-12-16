import {useDisplayTools} from './DisplayTools';
import {Help} from './Help';
import {GisPreferences,useGisPreferences} from './GisPreferences';
import {bindingId,combo,owner} from './shortcuts';
import {useLayoutEffect,useSyncExternalStore} from 'react';
import {useWorkbench} from '../WorkbenchContext';
import type {SketchSteps} from './desktopContext';
import {exportLayer,matchingActions,type GisAction} from './commands';
import {locate} from './locator';
import {ToolRows} from './ToolRows';
import {useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import type {DockviewApi} from 'dockview-react';
import {LayoutLibrary} from './LayoutLibrary';
import {useGisLayout} from './useGisLayout';
import {chromeOptions,defaultBands} from './layoutProfiles';
import {createPortal} from 'react-dom';
import {IconPublic} from '@arco-design/web-react/icon';
import {ToolIcon,type Glyph} from './ToolIcon';
import {captions,enabled,type Mode} from './geometryPlan';
import {GeometryReview} from './GeometryReview';
import {EditHistory} from './EditHistory';
import {SpatialTools} from '../SpatialTools';
import type {Panel} from './projectModel';
import {BasemapPicker} from './cartography';
import type {BusinessWorkspace} from '../WorkspaceDock';
import {DesktopContext} from './desktopContext';
import {useGis} from './projectModel';
import {definition,tabs} from './projectPanels';
import {SourceManager} from './SourceManager';
import {CreateDialog} from './ProjectTools';
import {lazy,Suspense} from 'react';
import {RasterStudio} from './RasterStudio';
import {Toolbox} from './ProjectProcessing';
import type {GisProject} from './api';
import {editableDraft} from './mapGeometry';
import {MapControls,measureTools} from './MapControls';
import './desktop.css';
const CogoDialog=lazy(()=>import('./CogoDialog'));
const ProjectImport=lazy(()=>import('./ProjectImport'));
const ProjectLocator=lazy(()=>import('./ProjectLocator'));
const ProjectArchive=lazy(()=>import('./ProjectArchive'));
const PluginManager=lazy(()=>import('./PluginManager'));
const PrintStudio=lazy(()=>import('./PrintStudio'));

export const onlineLayout:BusinessWorkspace={...definition,canvasPanel:'map',panels:tabs.map(t=>t.id==='details'?{...t,initiallyClosed:true}:t.id==='map'?{...t,hideSingleTab:true}:t)};
export const homeLayout:BusinessWorkspace={...definition,canvasPanel:'map',panels:tabs.slice(0,4).map(t=>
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
          <p>Kéo tay nắm chấm giữa hai hàng hoặc thả lên bản đồ để tách nổi. Khi tay nắm được chọn, dùng phím mũi tên để di chuyển, Enter để tách hoặc gắn lại.</p>
    <p>Mở Thiết lập → Phím tắt và giao diện để chọn phím cho chế độ chỉ bản đồ và toàn màn hình.</p>
    <p>Giữ chuột phải, kéo ngang để xoay hoặc kéo dọc để nghiêng. Nhấn 3D trên la bàn để đổi góc nhìn.</p>
        </span>
      </article></div>
    </section>
    <section><h2>Mẫu dự án</h2>
      <div><button onClick={create} disabled={locked}><i/><span>Dự án trống<small>EPSG:4326 · WGS 84</small></span></button></div>
    </section>
  </main>;
}

type Action=GisAction & {glyph:Glyph;hint?:string};
function Menus({items,sourceHref}:{sourceHref:string;items:Record<string,Action[]>}){
  const ref=useRef<HTMLElement>(null);
  const [menu,open]=useState('');
  const {commands}=useWorkbench();
  useSyncExternalStore(commands.subscribe,commands.snapshot);
  // Map controls own these commands. Resolve availability only while this menu is open.
  if(menu==='Xem'){
    const live=commands.search('map.measure_');
    const measures=measureTools.map(({id,title,glyph}):Action=>{
      const key='map.'+id;
      const command=live.find(action=>action.id==='gis:'+key);
      return {id:key,title,glyph,off:!command,key:command?.shortcut,run:()=>commands.execute('gis:'+key)};
    });
    items={...items,Xem:[items.Xem[0],...measures,...items.Xem.slice(1)]};
  }
  useEffect(()=>{
    if(!menu)return;
    const close=(e:Event)=>{if(!ref.current?.contains(e.target as Node))open('')};
    document.addEventListener('pointerdown',close);
    document.addEventListener('focusin',close);
    return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('focusin',close)};
  },[menu]);
  return <nav ref={ref} aria-label="Trình đơn GIS" onKeyDown={e=>{
    if(e.key==='Escape'&&menu){e.preventDefault();e.stopPropagation();ref.current?.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus();open('')}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      const buttons=Array.from(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')??[]);
      if(buttons.length){e.preventDefault();const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[i<0?(e.key==='ArrowDown'?0:buttons.length-1):(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus()}
    }
  }}>
    {Object.entries(items).map(([name,list])=><div key={name} onMouseEnter={()=>{if(menu)open(name)}}>
      <button aria-haspopup="menu" aria-expanded={name===menu} onClick={()=>open(menu===name?'':name)}>{name}</button>
      {name===menu&&<div role="menu" aria-label={name} className="ovg-menu">{list.map(({id,title,glyph,run,off,key})=>
        <button role="menuitem" key={id} data-command={'gis:'+id} disabled={off} onClick={e=>{
          if(id==='workspace.preferences'||id==='workspace.cogo')e.currentTarget.closest('[role=menu]')?.parentElement?.querySelector('button')?.focus({preventScroll:true});
          open('');run();
        }}>
          <ToolIcon name={glyph}/>{title}{key&&<small aria-hidden="true">{key}</small>}
        </button>)}
        {name==='Trợ giúp'&&<a role="menuitem" download href={sourceHref} title="Mã nguồn dịch vụ GIS · AGPL" onClick={()=>open('')}>
          <ToolIcon name="database"/>Mã nguồn GIS (AGPL)
        </a>}
      </div>}
    </div>)}
  </nav>;
}

function Strip({actions}:{actions:Action[]}){
  return <div className="ovg-strip">{actions.map(({id,title,glyph,run,off,key,hint})=>
    <button key={id} data-command={'gis:'+id} disabled={off} aria-label={title} title={(hint??title)+(key?' · '+key:'')} onClick={run}><ToolIcon name={glyph}/></button>)}</div>;
}

type Props={preferenceScope:string;active:boolean;dock?:DockviewApi;projects:GisProject[];select:(id:string)=>void;sourceHref:string;reset?:()=>void;children:ReactNode};
export function Desktop({preferenceScope,active,dock,projects,select,sourceHref,reset,children,openLocal,localActive=false}:Props & {localActive?:boolean;openLocal?:(session:import('./LocalProjectView').LocalSession)=>boolean}){
  const {commands}=useWorkbench();
  const m=useGis(), {projectId,organizationId}=m.scope;
  const [steps,publishSteps]=useState<SketchSteps>();
  const [mode,show]=useState<'cogo'|'import'|'locate'|'model'|'project'|'layer'|'tools'|'raster'|'paper'|'help'|'layouts'|'sources'|'plugins'|'archive'|'preferences'>();
  const profile=useGisPreferences('ovf:gis:preferences:v1:'+preferenceScope);
  const {keys,color}=profile.settings;
  const preferences:Action={id:'workspace.preferences',title:'Phím tắt và giao diện',glyph:'options',run:()=>show('preferences')};
  const library=m.reviewKey&&m.reviewKey+':layouts';
  const globe=m.alternate&&!m.busy;
  const {focus,restore,toggle,chrome,change}=useGisLayout(dock,m.reviewKey,globe);
  const full=focus==='canvas';
  const layoutAction:Action={id:'workspace.layout',title:'Bố cục làm việc',glyph:'panel',off:!dock||!library||!!m.failure,
    run:()=>{restore();show('layouts')}};
  const locked=m.busy||m.doc.working||!!m.doc.pending;
  const idle=!projectId||!!m.failure;
  const blocked=locked||idle||m.loading;
  useEffect(()=>{if(mode==='cogo'&&(!active||blocked))show(undefined)},[mode,active,blocked]);
  const go=(id:string)=>{if(!locked&&(!m.doc.dirty||confirm('Bỏ thay đổi hiển thị chưa lưu?')))select(id)};
  const create=()=>show('project');
  const panel=(id:Panel,glyph:Glyph,title?:string,key?:string):Action=>({
    id:id==='field'?'workspace.survey':id==='table'?'view.attributes':id==='temporal'?'map.temporal':id==='compare'?'map.compare':id==='snapping'?'edit.snap':'view.'+id,
    title:title??tabs.find(t=>t.id===id)!.title,glyph,run:()=>m.open(id),key,
    off:!!m.failure||(id==='details'&&!m.feature)||(!projectId&&(id==='digitizing'||!homeLayout.panels?.some(t=>t.id===id)))
  });
  const objects=panel('objects','list','Danh sách đối tượng');
  const table=panel('table','table','Bảng thuộc tính');
  const browser=panel('browser','database');
  const options=panel('project','options');
  const file:Action[]=[
    {id:'project.new',title:'Dự án mới',glyph:'new',run:create,off:locked||m.doc.dirty},
    {id:'project.open',title:'Mở dự án',glyph:'open',run:()=>!projectId?m.open('map'):go('home'),off:locked},
    {id:'map.save_configuration',title:'Lưu bản đồ',glyph:'save',run:m.doc.save,off:blocked||!m.doc.allowed||!m.doc.base||m.doc.conflict||!m.doc.dirty},
    {id:'project.print',title:'Bố cục in',glyph:'panel',run:()=>show('paper'),off:blocked},
    options,
    {id:'layer.refresh',title:'Làm mới dữ liệu',glyph:'refresh',run:()=>idle?go('home'):m.refresh(),off:locked||m.loading||m.doc.dirty},
  ];
  const row=m.layer;
  const stepActions:Action[]=[
    {id:'edit.undo',title:'Hoàn tác nét vẽ',glyph:'previous',off:idle||!steps?.undo,run:()=>steps?.undo?.()},
    {id:'edit.redo',title:'Làm lại nét vẽ',glyph:'next',off:idle||!steps?.redo,run:()=>steps?.redo?.()},
  ];
  const layers:Action[]=[
    {id:'layer.manage',title:'Lớp mới',glyph:'layer',run:()=>show('layer'),off:blocked||m.doc.dirty||!m.doc.allowed},
    {...exportLayer(m),glyph:'exportLayer'},
    {id:'layer.properties',title:'Thông tin lớp hiện tại',glyph:'style',off:!row?.meta.readable||blocked,run:()=>{if(row)m.showProperties(row.meta.id)}},
  ];
  const edit:Action[]=[
    {id:m.addTool.id,title:'Vẽ đối tượng',hint:m.addTool.title,
      glyph:m.addTool.id==='edit.add_point'?'addPoint':m.addTool.id==='edit.add_line'?'addLine':'draw',
      off:blocked||!m.addTool.enabled,run:m.addTool.run},
    {id:'edit.vertex',title:'Sửa đỉnh đối tượng',glyph:'edit',off:blocked||!row?.visible||!row.meta.canGeometry||!m.feature||!editableDraft(m.feature.geometry),
      run:()=>{m.draw('edit');m.open('map')}},
    {id:'edit.delete',title:'Xóa đối tượng đang chọn',glyph:'delete',off:blocked||!row?.visible||!row.meta.canDelete||!m.feature||m.selection.length>1,
      run:()=>{if(m.feature)m.prepare('remove',m.feature)}},
    {id:'map.clear_selection',title:'Bỏ chọn đối tượng',glyph:'clear',off:blocked||(!m.selection.length&&!m.feature),run:()=>m.pick([],'replace')},
  ];
  const picked=new Set(m.selection.map(hit=>hit.featureId));
  const current=row?.features.filter(f=>picked.has(f.id))??[];
  const coherent=m.selection.length===0||m.selection.every(hit=>hit.layerId===row?.meta.id)&&current.length===m.selection.length;
  const targets=picked.size?current:m.feature?[m.feature]:[];
  const shapeActions=(Object.keys(captions) as Mode[]).map((kind):Action=>{
    const read=kind==='topology';
    const ready=row?.visible&&!row.pending&&!row.error&&!blocked&&!m.doc.dirty&&
      (read||coherent&&m.doc.allowed&&!m.prefs.get(row.meta.id)?.locked)&&enabled(kind,row.meta,targets);
    return {id:'edit.'+(kind==='delete'?'delete_batch':kind),title:captions[kind],
      glyph:kind==='merge'||kind==='split'||kind==='topology'?kind:kind==='delete'?'delete':'edit',
      off:!ready,run:()=>{if(ready&&row)m.beginShapes({layer:row.meta,kind,rows:read?[]:targets})}};
  });
  const raster:Action={id:'workspace.raster',title:'Raster và nắn tọa độ',glyph:'layer',off:blocked,run:()=>show('raster')};
  const plugins:Action={id:'workspace.plugins',title:'Tiện ích GIS',glyph:'options',off:blocked,run:()=>show('plugins')};
  const modeler:Action={id:'workspace.modeler',title:'Thiết kế mô hình',glyph:'model',off:blocked,run:()=>show('model')};
  const tools:Action={id:'workspace.processing',title:'Công cụ PostGIS',glyph:'processing',off:blocked,run:()=>show('tools')};
  const settings:Action={id:'layout.reset',title:'Khôi phục bố cục QGIS',glyph:'panel',off:!reset||locked||m.doc.dirty,run:()=>{restore();change({...chromeOptions(),bands:undefined,palettes:undefined});reset?.()}};
  const help:Action={id:'help.gis',title:'Hướng dẫn GIS',glyph:'info',run:()=>show('help')};
  const close=()=>show(undefined);
  const frame=useRef<HTMLElement>(null);
  const [fullscreen,setFullscreen]=useState(false);
  const [screenError,warnScreen]=useState(false);
  useEffect(()=>{
    const host=frame.current?.closest('.ovg-online');
    const sync=()=>setFullscreen(!!host&&document.fullscreenElement===host);
    sync();
    document.addEventListener('fullscreenchange',sync);
    return ()=>document.removeEventListener('fullscreenchange',sync);
  },[]);
  useEffect(()=>{
    if(!active&&fullscreen&&document.fullscreenElement===frame.current?.closest('.ovg-online')){
      void document.exitFullscreen().catch(()=>warnScreen(true));
    }
  },[active,fullscreen]);
  async function screen(){
    const host=frame.current?.closest<HTMLElement>('.ovg-online');
    if(!host)return;
    warnScreen(false);
    try{
      if(document.fullscreenElement===host)await document.exitFullscreen();
      else if(!document.fullscreenElement)await host.requestFullscreen();
    }catch{warnScreen(true)}
  }
  const currentProject=projects.find(p=>p.id===projectId);
  const displayKey=active&&!idle&&currentProject?m.reviewKey:undefined;
  const displays=useDisplayTools(displayKey,frame,{
    project:currentProject?.name??'',mode:m.alternate&&!m.busy?'Địa cầu':'2D',
    status:!m.connected?'Mất kết nối':m.doc.conflict?'Có xung đột':m.doc.problem||m.doc.pending?'Kiểm tra bản lưu':
      m.saving||m.doc.working?'Đang đồng bộ':m.loading?'Đang tải':m.busy||m.sketching?'Đang chỉnh sửa':
      m.doc.dirty?'Chưa lưu bản đồ':m.doc.allowed?'Sẵn sàng':'Chỉ đọc'
  });
  const panels:Action[]=[panel('map','fit',projectId?'Bản đồ':'Trang dự án'),panel('layers','layer'),browser,
    panel('digitizing','locate'),panel('details','list'),panel('legend','style'),objects,table,panel('compare','panel'),panel('temporal','fit'),panel('style','style'),
    panel('scene','fit'),panel('points3d','fit'),panel('drawingRef','panel'),panel('field','locate'),
    {id:'view.toggle_panels',title:focus==='panels'?'Hiện lại các khung':'Ẩn các khung',glyph:'panel',run:()=>toggle('panels'),off:!dock||idle},
    {id:'view.canvas',title:full?'Thoát chế độ chỉ bản đồ':'Chỉ bản đồ',glyph:'fit',run:()=>toggle('canvas'),off:!dock||idle},
    {id:'view.fullscreen',title:fullscreen?'Thoát toàn màn hình':'Toàn màn hình GIS',
      glyph:'fit',run:()=>void screen(),off:!document.fullscreenEnabled},
    {id:'window.move_display',title:'Chuyển màn hình GIS…',glyph:'fit',run:displays.pick,off:!displayKey||locked||fullscreen},
    {id:'window.detach_overview',title:'Tách cửa sổ trạng thái',glyph:'panel',run:displays.open,off:!displayKey||displays.showing},
    {id:'window.close_detached',title:'Đóng cửa sổ trạng thái',glyph:'panel',run:displays.close,off:!displays.showing},
    {id:'view.float_tools',title:chrome.palettes?.length?'Gắn lại các cụm công cụ':'Tách thanh công cụ nổi',
      glyph:'panel',off:!m.canvasHost,run:()=>change(chrome.palettes?.length?
        {palettes:undefined,project:true,layers:true}:
        {palettes:[{ids:(chrome.bands??defaultBands).flat(),x:.16,y:.15,width:540}]})}
  ];
  const transfer:Action={id:'layer.import',title:'Nhập lớp vào PostGIS',glyph:'layer',run:()=>show('import'),off:blocked||!m.doc.allowed||m.doc.dirty};
  const locateProject:Action={id:'project.locate',title:'Tìm trong dự án',glyph:'layerFit',run:()=>show('locate'),off:blocked};
  const sources:Action={id:'layer.sources',title:'Quản lý nguồn dữ liệu',glyph:'database',run:()=>show('sources'),off:blocked};
  const archive:Action={id:'project.archive',title:'Sao lưu và khôi phục',glyph:'database',run:()=>show('archive'),off:blocked||m.doc.dirty};
  const ortho:Action={id:'edit.ortho',title:(m.ortho?'Tắt':'Bật')+' khóa trục ORTHO',glyph:'draw',off:idle||globe||m.loading,run:()=>m.setOrtho(v=>!v)};
  const cogo:Action={id:'workspace.cogo',title:'Tính tọa độ COGO',glyph:'processing',off:blocked,run:()=>show('cogo')};
  const items={'Dự án':[...file,archive],'Biên tập':[...edit,ortho,...stepActions,...shapeActions],'Xem':panels,'Lớp':[...layers,transfer,sources,objects,table,panels[5]],'Thiết lập':[options,panel('snapping','options'),layoutAction,preferences,settings],
          'Cơ sở dữ liệu':[locateProject,browser,sources,table,tools],'Xử lý':[tools,modeler,cogo,raster,plugins,shapeActions.find(a=>a.id==='edit.topology')!],'Trợ giúp':[help]};
  for(const list of Object.values(items)){
    for(const a of list)a.key=keys[bindingId(a.id)]||undefined;
  }
  useLayoutEffect(()=>{
    if(!active)return;
    const actions=[...new Map(Object.values(items).flat().map(a=>[a.id,a])).values()];
    return commands.mount('gis.desktop',query=>[
      ...matchingActions(actions,query),
      ...(!blocked?locate(m,query):[]),
    ]);
  });
  const cartography=useContext(SpatialTools)?.cartography;
  useEffect(()=>{
    const handler=(e:KeyboardEvent)=>{
      if(!active||!projectId||!frame.current?.getClientRects().length||frame.current.closest('[inert]')||e.defaultPrevented||
        e.isComposing||document.querySelector('dialog[open]')||e.target instanceof HTMLElement&&e.target.closest('input,select,textarea,[contenteditable]'))return;
      if(e.getModifierState('AltGraph')||e.target instanceof Element&&e.target.closest('[role=combobox],[role=menu],[role=textbox]'))return;
      const shortcut=combo(e);
      const id=owner(keys,shortcut);
      if(!id)return;
      if(shortcut.length===1&&(m.busy||!(e.target instanceof Element&&e.target.closest('.ovg-online')||e.target===document.body)))return;
      // Never allow holding a key to submit or open multiple panels.
      e.preventDefault();
      if(!e.repeat)commands.execute('gis:'+(id==='edit.add'?edit[0].id:id));
    };
    window.addEventListener('keydown',handler);
    return ()=>window.removeEventListener('keydown',handler);
  });
  const trouble=m.doc.problem||m.doc.pending||m.doc.conflict;
  return <DesktopContext.Provider value={{keys,publishSteps,selectionColor:color,commands:active&&projectId&&!m.failure?commands:undefined,projects,select:go,create,locked}}>
    <header inert={localActive} ref={frame} className="ovg-desktop" data-focus={focus} data-icons={chrome.icons}
      onContextMenu={e=>{
        if(!layoutAction.off&&!(e.target as Element).closest('input,select,textarea,a,[role=menu]')){
          e.preventDefault();layoutAction.run();
        }
      }}>
      <div className="ovg-command-line">
        <Menus sourceHref={sourceHref} items={items}/>
        {fullscreen&&<button className="ovg-restore" onClick={screen}>Thoát toàn màn hình</button>}
        {screenError&&<button role="alert" onClick={()=>warnScreen(false)}>Không bật được toàn màn hình · Đóng</button>}
        {focus&&<button className="ovg-restore" onClick={restore}>Hiện lại bố cục{(full?keys['view.canvas']:keys['view.toggle_panels'])&&' · '+(full?keys['view.canvas']:keys['view.toggle_panels'])}</button>}
        {!!projectId&&<select aria-label="Dự án" disabled={locked} value={projectId} onChange={e=>go(e.target.value)}>
          {projects.map(p=><option key={p.id} value={p.id}>{p.name}{m.doc.dirty&&p.id===projectId?' *':''}</option>)}
        </select>}
      </div>
      <ToolRows host={m.canvasHost} hidden={full} change={change} chrome={chrome} parts={{
        file:<Strip actions={file}/>,
        view:projectId?<div ref={m.mountNavigation}/>:null,
        map:projectId?<div ref={m.mountTools}/>:<fieldset disabled className="ov-local-gis-tools">
          <MapControls desktop tool="select" setTool={()=>{}} busy hasLayer={false} visible={false}
            fit={()=>{}} fitLayer={()=>{}} toggleTable={()=>{}}/></fieldset>,
        layers:<Strip actions={[...layers,browser]}/>,edit:<Strip actions={[...edit,...stepActions,...shapeActions.filter(a=>['split','merge','topology'].includes(a.glyph))]}/>,
        table:<Strip actions={[table,objects]}/>,tools:<Strip actions={[tools,modeler,settings]}/>,
        history:projectId?<EditHistory/>:null
      }}>
        {m.busy&&<button disabled={m.saving} onClick={m.cancel}>Hủy thao tác</button>}
        {m.doc.working?<span role="status" className="gis-status">{m.doc.pending?'Đang kiểm tra bản lưu…':m.doc.dirty?'Đang đồng bộ bản đồ…':'Đang đọc bản đồ…'}</span>:
         trouble?<button className="ovg-review" onClick={options.run}>Kiểm tra bản lưu</button>:
          <span className="gis-status" aria-live="polite">{m.saving?'Đang lưu…':m.loading?'Đang tải…':m.notice || m.doc.notice || (m.busy?'Đang chỉnh sửa':'')}</span>}
        {projectId&&cartography&&!globe&&<BasemapPicker value={m.terrain} change={m.change}/>}
      </ToolRows>
    </header>
    {children}
    {displays.content}
    {(mode==='project'||mode==='layer')&&createPortal(<CreateDialog mode={mode} client={m.gis}
      organizationId={organizationId} projectId={projectId||undefined} disabled={locked||m.doc.dirty}
      onCreated={id=>id===projectId?m.refresh():select(id)} close={close} onExpired={m.expire}/>,document.body)}
    {m.shapeWork&&!m.drawing&&<GeometryReview work={m.shapeWork}/>}
    {(mode==='import'||mode==='locate')&&projectId&&createPortal(<Suspense fallback={null}>
      {mode==='import'?<ProjectImport key={projectId} close={close} title={projects.find(p=>p.id===projectId)?.name??'Dự án'}/>:
        <ProjectLocator key={projectId} close={close} title={projects.find(p=>p.id===projectId)?.name??'Dự án'}/>}
    </Suspense>,document.body)}
    {mode==='cogo'&&!blocked&&active&&<Suspense fallback={null}><CogoDialog key={m.reviewKey} close={close}/></Suspense>}
    {mode==='archive'&&createPortal(<Suspense fallback={null}><ProjectArchive close={close} openLocal={openLocal} select={select} title={projects.find(p=>p.id===projectId)?.name??'Dự án'}/></Suspense>,document.body)}
    {mode==='plugins'&&createPortal(<Suspense fallback={null}><PluginManager close={close}/></Suspense>,document.body)}
    {mode==='sources'&&createPortal(<SourceManager close={close}/>,document.body)}
    {mode==='paper'&&createPortal(<Suspense fallback={<p role="status">Đang mở bố cục…</p>}><PrintStudio key={m.scope.projectId} close={close}/></Suspense>,document.body)}
    {mode==='raster'&&createPortal(<RasterStudio close={close}/>,document.body)}
    {(mode==='tools'||mode==='model')&&createPortal(<Toolbox openModel={mode==='model'} scope={m.scope} expire={m.expire} close={close}/>,document.body)}
    {mode==='layouts'&&dock&&library&&<LayoutLibrary storageKey={library} dock={dock}
      tools={projectId?onlineLayout.panels!:homeLayout.panels!} locked={locked||m.doc.dirty||m.loading}
      chrome={chrome} applyChrome={value=>change({bands:undefined,palettes:undefined,...value})} close={close}/>}
    {mode==='preferences'&&<GisPreferences profile={profile} chrome={chrome} change={change} close={close}/>}
    {mode==='help'&&<Help close={close}/>}
  </DesktopContext.Provider>;
}
