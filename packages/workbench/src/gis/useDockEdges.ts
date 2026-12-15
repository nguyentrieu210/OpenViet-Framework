import {useLayoutEffect} from 'react';
import type {DockviewApi} from 'dockview-react';
import {panelKey} from '../registries';

const key=(id:string)=>panelKey('openviet_gis',id);
const selector='.dv-sash:is(.dv-enabled,.dv-minimum,.dv-maximum)';
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));

// Resolve the two neighbours from the current split, not from the initial
// layout. Tabs, splits, floating windows and imported layouts can all move.
function edge(dock:DockviewApi,handle:HTMLElement){
  const row=handle.parentElement,split=row?.parentElement;
  const items=row?.nextElementSibling;
  if(!row||!split||!items?.classList.contains('dv-view-container'))return;
  const i=Array.from(row.children).indexOf(handle);
  const before=items.children[i],after=items.children[i+1];
  if(!before||!after)return;
  const x=split.classList.contains('dv-horizontal');
  const axis=x?'width':'height';
  const groups=dock.groups;
  function side(node:Element){
    const parts=groups.filter(group=>node.contains(group.element));
    const ids=new Set(parts.flatMap(group=>group.panels.map(panel=>panel.id)));
    const size=Math.round(node.getBoundingClientRect()[axis]);
    const map=ids.has(key('map'));
    const layers=ids.has(key('layers'));
    const min=x?(map?260:170):map?180:ids.has(key('digitizing'))?60:100;
    // Setting either member of a perpendicular stack resizes the stack.
    const same=parts.filter(g=>Math.abs(g.api[axis]-size)<=1);
    const group=same.find(g=>g.panels.some(p=>p.id===key('layers')))??same[0];
    const initial=x?(ids.has(key('details'))?288:ids.has(key('compare'))?470:300)
      :ids.has(key('browser'))?174:ids.has(key('digitizing'))?60:ids.has(key('table'))?246:180;
    return {group,size,min,initial,map,layers};
  }
  const a=side(before),b=side(after);
  if(!a.size||!b.size)return;
  const trailing=a.map||(!b.map&&!x&&a.layers);
  const main=trailing?b:a,peer=trailing?a:b;
  const group=main.group;
  if(!group)return;
  const {size,initial}=main;
  const min=Math.min(size,main.min);
  const max=size+Math.max(0,peer.size-peer.min);
  const sign=trailing?-1:1;
  const range=(v:number)=>clamp(Math.round(v),min,max);
  const label=(x?'Chiều rộng ':'Chiều cao ')+(group.activePanel?.title??'khung');
  const commit=(value:number)=>{
    if(!handle.isConnected||!dock.groups.includes(group)||dock.hasMaximizedGroup())return;
    const next=range(value);
    group.api.setSize(x?{width:next}:{height:next});
    // Dockview distributes spare pixels from the last child. Balance the
    // adjacent pair so the opposite sidebar keeps its own width.
    const target=peer.size+size-next;
    if(peer.group&&peer.group.api[axis]!==target)
      peer.group.api.setSize(x?{width:target}:{height:target});
  }
  return {x,size,initial,min,max,sign,range,commit,label};
}

function describe(handle:HTMLElement,info:NonNullable<ReturnType<typeof edge>>){
  const {x,size,min,max,label}=info;
  handle.tabIndex=0;
  handle.setAttribute('role','separator');
  handle.setAttribute('aria-orientation',x?'vertical':'horizontal');
  handle.setAttribute('aria-label',label);
  handle.setAttribute('aria-valuemin',String(min));
  handle.setAttribute('aria-valuemax',String(max));
  handle.setAttribute('aria-valuenow',String(size));
  handle.setAttribute('aria-valuetext',size+' px');
  handle.setAttribute('aria-keyshortcuts',(x?'ArrowLeft ArrowRight':'ArrowUp ArrowDown')+' Home End');
  handle.title=label+' · Kéo hoặc dùng phím mũi tên · Shift để chỉnh nhỏ · Nhấp đúp để đặt lại';
}

export function useDockEdges(dock?:DockviewApi){
  useLayoutEffect(()=>{
    if(!dock)return;
    const root=dock.getPanel(key('map'))?.group.element.closest<HTMLElement>('.dv-shell');
    if(!root)return;
    dock.updateOptions({floatingGroupBounds:'boundedWithinViewport'});
    let frame=0,cancel:(()=>void)|undefined;
    let protectedGroup:DockviewApi['groups'][number]|undefined;
    const refresh=()=>{
      const map=dock.getPanel(key('map'));
      if(map&&map.group!==protectedGroup){
        if(protectedGroup&&dock.groups.includes(protectedGroup))protectedGroup.api.setConstraints({minimumWidth:100,minimumHeight:100});
        protectedGroup=map.group;
        map.group.api.setConstraints({minimumWidth:260,minimumHeight:180});
      }
      frame=0;
      for(const handle of root.querySelectorAll<HTMLElement>('.dv-sash')){
        const info=handle.matches(selector)&&!dock.hasMaximizedGroup()&&edge(dock,handle);
        if(info)describe(handle,info);
        else if(handle.hasAttribute('role')){
          handle.removeAttribute('role');
          handle.removeAttribute('tabindex');
        }
      }
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(refresh)};
    const from=(e:Event)=>e.target instanceof HTMLElement&&e.target.matches(selector)?e.target:undefined;
    const press=(e:KeyboardEvent)=>{
      const handle=from(e);
      if(!handle||e.isComposing||e.metaKey||e.ctrlKey||e.altKey||cancel)return;
      const info=edge(dock,handle);
      if(!info)return;
      const {x,min,max,sign,size}=info;
      const delta=e.key===(x?'ArrowLeft':'ArrowUp')?-1:e.key===(x?'ArrowRight':'ArrowDown')?1:0;
      if(!delta&&e.key!=='Home'&&e.key!=='End')return;
      e.preventDefault();e.stopPropagation();
      info.commit(e.key==='Home'?min:e.key==='End'?max:size+sign*delta*(e.shiftKey?5:20));
      schedule();
    };
    const reset=(e:MouseEvent)=>{
      const handle=from(e);
      if(!handle)return;
      const info=edge(dock,handle);
      if(info){e.preventDefault();e.stopPropagation();info.commit(info.initial);schedule()}
    };
    const start=(e:PointerEvent)=>{
      const handle=from(e);
      if(!handle||e.button!==0||!e.isPrimary||cancel||dock.hasMaximizedGroup())return;
      const info=edge(dock,handle);
      if(!info)return;
      // Keep Dockview as the sole layout owner. Delay the resize until release
      // so pointer motion never recreates tiles or persists an aborted size.
      e.preventDefault();e.stopPropagation();
      handle.focus({preventScroll:true});
      const {x,size,range,sign}=info;
      const rect=handle.getBoundingClientRect();
      const guide=document.createElement('div');
      guide.className='ovg-split-guide';
      guide.style.backgroundColor=getComputedStyle(handle).getPropertyValue('--wb-active');
      Object.assign(guide.style,{width:(x?2:rect.width)+'px',height:(x?rect.height:2)+'px',
        left:(rect.left+(x?rect.width/2-1:0))+'px',top:(rect.top+(x?0:rect.height/2-1))+'px'});
      (document.fullscreenElement??document.body).appendChild(guide);
      const pointer=e.pointerId;
      const session=new AbortController();
      const opts={capture:true,signal:session.signal};
      let value=size;
      const move=(event:PointerEvent)=>{
        if(event.pointerId!==pointer)return;
        value=range(size+sign*(x?event.clientX-e.clientX:event.clientY-e.clientY));
        guide.style.transform=(x?'translateX(':'translateY(')+sign*(value-size)+'px)';
      };
      const stop=()=>{
        if(session.signal.aborted)return;
        session.abort();cancel=undefined;guide.remove();
        if(handle.hasPointerCapture(pointer))handle.releasePointerCapture(pointer);
      };
      cancel=stop;
      window.addEventListener('pointermove',move,opts);
      window.addEventListener('pointerup',event=>{
        if(event.pointerId!==pointer)return;
        move(event);stop();
        if(value!==size)info.commit(value);
        schedule();
      },opts);
      window.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();stop()}
      },opts);
      window.addEventListener('pointercancel',stop,opts);
      window.addEventListener('blur',stop,opts);
      window.addEventListener('resize',stop,opts);
      handle.addEventListener('lostpointercapture',stop,opts);
      try{handle.setPointerCapture(pointer)}catch{/* window listeners remain active */}
    };
    root.addEventListener('keydown',press,true);
    root.addEventListener('dblclick',reset,true);
    root.addEventListener('pointerdown',start,true);
    const layout=dock.onDidLayoutChange(schedule);
    const mutate=dock.onDidMutateLayout(()=>{cancel?.();schedule()});
    const active=dock.onDidActivePanelChange(schedule);
    const resize=new ResizeObserver(schedule);
    resize.observe(root);
    schedule();
    return ()=>{
      cancel?.();cancelAnimationFrame(frame);
      resize.disconnect();layout.dispose();mutate.dispose();active.dispose();
      root.removeEventListener('keydown',press,true);
      root.removeEventListener('dblclick',reset,true);
      root.removeEventListener('pointerdown',start,true);
    };
  },[dock]);
}
