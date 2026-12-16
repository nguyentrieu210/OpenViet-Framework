import {createContext, useContext, useEffect, useRef, useState, type ReactNode} from 'react';
import {DockviewReact, type DockviewApi, type IDockviewPanelHeaderProps, type IDockviewPanelProps} from 'dockview-react';
import {IconClose} from '@arco-design/web-react/icon';
import {loadPersistedLayout,savePersistedLayout} from '@openviet-framework/workbench/gis/map';
import './gisSpace.css';

const titles={map:'Bản đồ',layers:'Quản lý lớp',feature:'Chi tiết',info:'Thông tin lớp',table:'Bảng thuộc tính',
  cloud:'Dự án Cloud',tools:'Công cụ và plugin',quality:'Chất lượng lớp'};
export type Pane=keyof typeof titles;
type Slots=Record<Pane,ReactNode>;
const known=new Set(Object.keys(titles));
const views=createContext<Slots|null>(null);
const right:Pane[]=['feature','info','cloud','tools','quality'];

function Panel({api}:IDockviewPanelProps) {
  const slots=useContext(views);
  return <div className="gis-slot" data-pane={api.id}>{slots?.[api.id as Pane]}</div>;
}
function Tab({api}:IDockviewPanelHeaderProps){
  const name=titles[api.id as Pane];
  return <div className="gis-space-tab"><span>{name}</span>{api.id!=='map' &&
    <button type="button" aria-label={'Đóng bảng '+name} onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();api.close()}}><IconClose/></button>}</div>;
}
const registry=Object.fromEntries(Object.keys(titles).map(id=>[id,Panel]));
function show(api:DockviewApi,id:Pane){
  const old=api.getPanel(id);
  if(old){old.api.setActive();return}
  const sibling=right.includes(id) ? right.find(p=>api.getPanel(p)&&api.getPanel(p)?.group!==api.getPanel('map')?.group):undefined;
  const direction=id==='layers'?'left':id==='table'?'below':sibling?'within':'right';
  api.addPanel({id,component:id,title:titles[id],renderer:'always',
    position:id==='map'?undefined:{referencePanel:sibling??'map',direction},
    initialWidth:id==='layers'?304:direction==='right'?332:undefined, initialHeight:id==='table'?244:undefined,
    minimumWidth:id==='map'?275:id==='table'?290:245,minimumHeight:id==='map'?174:126});
}
export function useGisSpace(owner:string) {
  const [api,setApi]=useState<DockviewApi>();
  const [opened,setOpened]=useState<string[]>(['layers','map']);
  function ready({api:dock}:{api:DockviewApi}){
    const saved=loadPersistedLayout('hosted-gis-1',owner,known);
    if(saved?.panels.map && !saved.popoutGroups?.length && !saved.floatingGroups?.length &&
      Object.entries(saved.panels).every(([key,p])=>key===p.id && p.contentComponent===key && known.has(key))){
      try{dock.fromJSON(saved)}catch{dock.clear()}
    }
    if(!dock.getPanel('map')){dock.clear();show(dock,'map');show(dock,'layers')}
    dock.getPanel('map')?.api.setActive();
    setApi(dock);
  }
  useEffect(()=>{
    if(!api)return;
    let timer:number|undefined;
    const persist=()=>{if(api.width>0 && api.height>0 && api.getPanel('map'))savePersistedLayout('hosted-gis-1',owner,api.toJSON())};
    const refresh=()=>{
      const ids=api.panels.map(p=>p.id);
      setOpened(old=>old.join(',')===ids.join(',')?old:ids);
      for(const g of api.groups){
        const hide=g.panels.length===1&&g.activePanel?.id==='map';
        if(g.header.hidden!==hide)g.header.hidden=hide;
      }
      window.clearTimeout(timer);
      timer=window.setTimeout(persist,200);
    };
    refresh();
    const subs=[api.onDidLayoutChange(refresh),api.onDidAddPanel(refresh),api.onDidRemovePanel(refresh)];
    window.addEventListener('pagehide',persist);
    return ()=>{subs.forEach(s=>s.dispose());window.clearTimeout(timer);window.removeEventListener('pagehide',persist)};
  },[api,owner]);
  const open=(id:Pane)=>{if(api)show(api,id)};
  const close=(id:Pane)=>{if(id!=='map')api?.getPanel(id)?.api.close()};
  const has=(id:Pane)=>opened.includes(id);
  const toggle=(id:Pane)=>api?.getPanel(id)?.api.isVisible?close(id):open(id);
  function preset(kind:'map'|'edit'|'analyze'){
    if(!api)return;
    for(const id of opened)if(id!=='map')close(id as Pane);
    open('layers');
    if(kind!=='map'){open(kind==='edit'?'feature':'tools');open('table')}
    open('map');
  }
  return {ready,has,open,close,toggle,preset};
}
export function GisSpace({slots,ready}:{slots:Slots;ready:ReturnType<typeof useGisSpace>['ready']}){
  return <views.Provider value={slots}>
    <div className="gis-space"><DockviewReact className="ovf-dockview" onReady={ready}
      disableFloatingGroups components={registry} defaultTabComponent={Tab} /></div>
  </views.Provider>;
}
export function SpaceMenu({space}:{space:ReturnType<typeof useGisSpace>}){
  const menu=useRef<HTMLDetailsElement>(null);
  return <details ref={menu} className="gis-space-menu" onKeyDown={e=>{if(e.key==='Escape')menu.current!.open=false}}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))e.currentTarget.open=false}}>
    <summary>Không gian ▾</summary>
    <div onClick={()=>{menu.current!.open=false}}>
      <b>Bố cục</b>
      <button type="button" onClick={()=>space.preset('map')}>Bản đồ</button>
      <button type="button" onClick={()=>space.preset('edit')}>Biên tập</button>
      <button type="button" onClick={()=>space.preset('analyze')}>Phân tích</button>
      <b>Bảng làm việc</b>
      {(['layers','info','feature','table','tools','cloud'] as Pane[]).map(id=>
        <button type="button" key={id} onClick={()=>space.open(id)}>{titles[id]}{space.has(id)?' ✓':''}</button>)}
    </div>
  </details>;
}
