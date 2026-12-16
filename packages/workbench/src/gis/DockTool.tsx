import {useEffect,useState,useLayoutEffect,useRef} from 'react';
import {IconClose,IconCopy,IconLayout} from '@arco-design/web-react/icon';
import type {IDockviewPanelHeaderProps,DockviewApi} from 'dockview-react';
import {useGis} from './projectModel';
import {panelKey} from '../registries';

type Tool='layers'|'browser'|'digitizing';
const key=(id:string)=>panelKey('openviet_gis',id);
export const browserHeight=174,restHeight=60,drawHeight=180;

// The middle tree consumes freed height. Remember manual splitter choices while
// a neighbour is detached or closed, without saving transient map/tool state.
type Sizes={top:number;bottom:number};
const memory=new WeakMap<DockviewApi,Sizes>();
function sizes(dock:DockviewApi){
  const remembered=memory.get(dock)??{top:browserHeight,bottom:restHeight};
  memory.set(dock,remembered);
  return remembered;
}
function column(dock:DockviewApi){
  const grid=(id:string)=>{
    const group=dock.getPanel(key(id))?.group;
    return group?.api.location.type==='grid'?group:undefined;
  };
  const middle=grid('layers')??grid('objects');
  const top=grid('browser'),bottom=grid('digitizing');
  const box=middle?.element.getBoundingClientRect();
  const above=top?.element.getBoundingClientRect(),below=bottom?.element.getBoundingClientRect();
  return {top:box&&above&&box.x===above.x&&above.bottom<=box.y+1?top:undefined,
    bottom:box&&below&&box.x===below.x&&below.y>=box.bottom-1?bottom:undefined};
}
export function fitSides(dock:DockviewApi){
  const {top,bottom}=column(dock),size=sizes(dock);
  if(top)top.api.setSize({height:size.top});
  if(bottom)bottom.api.setSize({height:size.bottom});
}

// Shared by the View menu and by the title bar's re-dock button.
export function sideSlot(dock:DockviewApi,tool:Tool|'objects'|'legend'){
  const find=(id:string)=>dock.getPanel(key(id));
  const order=['browser','layers','legend','digitizing'];
  const attached=(id:string)=>find(id)?.api.location.type==='grid';
  if(tool==='objects'&&attached('layers'))return {relativeTo:'layers',direction:'within' as const};
  if(tool==='layers'&&attached('objects'))return {relativeTo:'objects',direction:'within' as const};
  const i=order.indexOf(tool==='objects'?'layers':tool);
  const above=order.slice(0,i).reverse().find(attached);
  const below=order.slice(i+1).find(attached);
  const anchor=(tool==='browser'?below:above??below)??(attached('objects')?'objects':undefined);
  if(!anchor)return {relativeTo:'map',direction:'left' as const,size:300};
  const space=find(anchor)!.group.api.height;
  const {top,bottom}=sizes(dock);
  const size=tool==='browser'?top:tool==='digitizing'?bottom:tool==='legend'?155:
    Math.max(90,space-(above?top:anchor==='digitizing'?bottom:155));
  return {relativeTo:anchor,direction:anchor===above||(!above&&!below&&tool!=='browser')?'below' as const:'above' as const,size};
}

// A newly detached window must leave the title bars of older ones accessible.
// Compare only this workspace, in CSS pixels, without moving existing panels.
function floatBox(dock:DockviewApi,host:HTMLElement,w:number,h:number){
  const box=host.closest('.dv-shell')?.getBoundingClientRect();
  const frames=box?dock.groups.filter(g=>g.api.location.type==='floating').map(g=>{
    const r=g.element.getBoundingClientRect();
    return {x:r.left-box.left,y:r.top-box.top,right:r.right-box.left,bottom:r.bottom-box.top};
  }):[];
  const width=Math.min(dock.width,Math.max(270,w));
  const height=Math.min(Math.max(0,dock.height-(frames.length?32:0)),Math.max(210,h));
  const maxX=dock.width-width,maxY=dock.height-height;
  const xs=[112,...frames.flatMap(f=>[f.right+12,f.x-width-12]),0,maxX];
  const ys=[80,...frames.flatMap(f=>[f.bottom+12,f.y-height-12,f.y+32]),0,maxY];
  let best={x:0,y:0,width,height},cost=Infinity;
  for(const top of ys)for(const left of xs){
    const x=Math.round(Math.min(maxX,Math.max(0,left)));
    const y=Math.round(Math.min(maxY,Math.max(0,top)));
    let overlap=0;
    for(const f of frames){
      const dx=Math.min(f.right,x+width)-Math.max(f.x,x);
      const dy=Math.min(f.bottom,y+height)-Math.max(f.y,y);
      if(dx<=0||dy<=0)continue;
      overlap+=dx*dy;
      if(y<f.y+28)overlap+=dock.width*dock.height;
    }
    if(overlap<cost){cost=overlap;best={x,y,width,height}}
    if(cost===0)return best;
  }
  return best;
}

// Render in Dockview's real tab so dragging, splitting and stacking work natively.
export function dockTitle(tool:Tool){
  return function DockTitle({api,containerApi:dock}:IDockviewPanelHeaderProps){
    const [floating,setFloating]=useState(api.location.type==='floating');
    useEffect(()=>{
      const sync=()=>setFloating(api.location.type==='floating');
      sync();
      const sub=api.onDidLocationChange(sync);
      return ()=>sub.dispose();
    },[api]);
    useLayoutEffect(()=>{
      if(tool==='digitizing')api.setConstraints({minimumHeight:restHeight});
    },[api]);
    const {sketching}=useGis();
    const title=api.title;
    const action=(floating?'Gắn lại ':'Tách khung ')+title;
    function toggle(){
      const self=dock.getPanel(api.id);
      if(!self)return;
      if(!floating){
        const group=self.group;
        dock.addFloatingGroup(self,floatBox(dock,group.element,group.api.width,group.api.height));
        return;
      }
      const {relativeTo,direction,size}=sideSlot(dock,tool);
      const group=dock.getPanel(key(relativeTo))?.group;
      if(!group||group.api.location.type!=='grid')return;
      const position=direction==='above'?'top':direction==='below'?'bottom':direction==='within'?'center':'left';
      api.moveTo({group,position});
      if(size)api.setSize(position==='left'?{width:size}:{height:size});
      if(tool==='digitizing'&&sketching)sizes(dock).bottom=drawHeight;
      fitSides(dock);
    }
    return <div className="ovf-dock-tab ovg-dock-title" onDoubleClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)toggle()}}>
      {title}
      <button type="button" title={action} aria-label={action} onPointerDown={e=>e.stopPropagation()} onClick={toggle}>{floating?<IconLayout/>:<IconCopy/>}</button>
      <button type="button" title={'Đóng '+title} aria-label={'Đóng '+title} onPointerDown={e=>e.stopPropagation()} onClick={()=>api.close()}><IconClose/></button>
    </div>;
  };
}

export function useSideStack(dock:DockviewApi|null|undefined,scope:string,active:boolean,host:HTMLElement|null,openTemporary:(dock:DockviewApi)=>void){
  useLayoutEffect(()=>{
    if(!dock)return;
    let preserve=false;
    const before=dock.onWillMutateLayout(({kind})=>{
      preserve=!dock.hasMaximizedGroup()&&['remove','float','add','move'].includes(kind);
      if(!preserve)return;
      const {top,bottom}=column(dock),size=sizes(dock);
      if(top)size.top=top.api.height;
      if(bottom)size.bottom=bottom.api.height;
      if(kind==='add'||kind==='move')preserve=false;
    });
    const after=dock.onDidMutateLayout(()=>{
      if(preserve){preserve=false;fitSides(dock)}
    });
    return ()=>{before.dispose();after.dispose()};
  },[dock]);
  const last=useRef<{height:number;idle:number}>({height:drawHeight,idle:restHeight});
  useLayoutEffect(()=>{
    if(!dock||window.innerWidth<=768)return;
    const flag=scope+':split-sources';
    try{
      if(localStorage.getItem(flag))return;
      const browser=dock.getPanel(key('browser')),tree=dock.getPanel(key('layers')),lower=dock.getPanel(key('digitizing'));
      // Upgrade only the old default tab pair, once. Leave floating and named layouts intact.
      if(browser&&tree&&lower&&tree.group===browser.group&&tree.group.panels.length===2&&
        tree.api.location.type==='grid'&&lower.api.location.type==='grid'&&lower.group.panels.length===1&&
        tree.group!==lower.group&&tree.group.element.getBoundingClientRect().x===lower.group.element.getBoundingClientRect().x){
        browser.api.moveTo({group:tree.group,position:'top'});
        browser.api.setSize({height:browserHeight});
        lower.api.setConstraints({minimumHeight:restHeight});
        lower.api.setSize({height:restHeight});
      }
      localStorage.setItem(flag,'1');
    }catch{/* Optional browser storage. */}
  },[dock,scope]);
  // Old default layouts persisted the disabled tools in their own bottom split.
  // Migrate that split once. Explicit tabs, floating tools and named layouts survive.
  useLayoutEffect(()=>{
    if(!dock||window.innerWidth<=768)return;
    const tool=dock.getPanel(key('digitizing'));
    const flag=scope+':context-digitizing';
    try{
      if(!localStorage.getItem(flag)){
        const old=tool&&!tool.params?.digitizingMode&&tool.group.panels.length===1&&column(dock).bottom===tool.group;
        if(old&&!active&&dock.panels.length>1)tool.api.close();
        localStorage.setItem(flag,'1');
      }
    }catch{/* Private storage may be unavailable. */}
  },[dock,scope]);
  useLayoutEffect(()=>{
    if(!dock||window.innerWidth<=768)return;
    const existing=dock.getPanel(key('digitizing'));
    if(!active){
      if(existing?.params?.digitizingMode==='auto'&&dock.panels.length>1)existing.api.close();
      return;
    }
    if(existing||dock.hasMaximizedGroup()||!['layers','browser','objects','legend'].some(id=>dock.getPanel(key(id))?.api.location.type==='grid'))return;
    const previous=dock.activePanel;
    openTemporary(dock);
    previous?.api.setActive();
  },[dock,active,openTemporary]);
  useLayoutEffect(()=>{
    if(!dock||!host)return;
    const panel=dock.getPanel(key('digitizing'));
    if(!panel||panel.group.panels.length!==1||panel.api.location.type!=='grid'||dock.hasMaximizedGroup())return;
    const group=panel.group,tree=dock.getPanel(key('layers'))??dock.getPanel(key('browser'));
    if(!tree||tree.api.location.type!=='grid')return;
    const a=tree.group.element.getBoundingClientRect(),b=group.element.getBoundingClientRect();
    if(!b.height||a.x!==b.x||a.bottom>b.y+1)return;
    const prefs=last.current;
    if(!active&&group.api.height===100)group.api.setSize({height:restHeight});
    if(active){
      if(group.api.height<drawHeight)prefs.idle=group.api.height;
      group.api.setSize({height:Math.max(prefs.idle,prefs.height)});
      return ()=>{
        if(dock.groups.includes(group)&&group.api.location.type==='grid'&&group.panels.length===1&&!dock.hasMaximizedGroup()){
          if(group.api.height>=140)prefs.height=group.api.height;
          group.api.setSize({height:prefs.idle});
        }
      };
    }
  },[dock,active,host]);
}
