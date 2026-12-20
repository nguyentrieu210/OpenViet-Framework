import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SpatialTools, spatialTools, SpatialView } from './SpatialTools';
import { palettes } from './identity/appearance';
import type { WorkbenchTheme } from './preferences';
import type { CommandRegistry } from './registries';
import { navigate, safeIdentityUrl } from './identity/navigation';
import { isServiceApp, isWorkspaceService, serviceApps, serviceOrigin, type Runtime } from './ServiceApps';

import {safeTool,type MapRequest} from './assistantTools';
import {mapTools} from './gis/assistant';
import type {useProjectModel} from './gis/projectModel';

const protocol = 'openviet.workspace.v1';
// Hosts with older services can opt out of framing without overriding any tenant URLs.
const standalone = typeof document !== 'undefined' &&
  !!document.querySelector('meta[name="openviet-workspaces"][content="standalone"]');
const products = standalone ? [] : serviceApps.filter(app => isWorkspaceService(app.id));

type Item = { id: string; title: string; selected: boolean };
type Menu = { items: Item[]; reset: boolean };
const emptyMenu: Menu = { items: [], reset: false };
const action = /^(?:nav:overview|workspace:[\w-]+|domain:[\w-]+:[\w-]+|doctype:[\w-]+:[\w-]+|workbench:(?:session|reset-layout|reports|notifications-jobs))$/;

function safeOrigin(value: string) {
  return safeIdentityUrl(value) && new URL(value).origin === value && value !== location.origin;
}

function ServiceView({ id, title, origin, active, theme, onMenu, onPalette, bind }: {
  id: string; title: string; origin: string; active: boolean; theme: WorkbenchTheme;
  onMenu: (menu: Menu) => void; onPalette: () => void;
  bind: (send: (command: string) => void, map?:MapRequest) => () => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [palette, setPalette] = useState(()=>document.documentElement.dataset.ovfPalette || 'classic');
  useEffect(()=>{
    const root = document.documentElement;
    const update = () => setPalette(root.dataset.ovfPalette || 'classic');
    const observer = new MutationObserver(update);
    observer.observe(root,{attributes:true,attributeFilter:['data-ovf-palette']});
    update();
    return ()=>observer.disconnect();
  },[]);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const send = useCallback((data: object) => {
    ref.current?.contentWindow?.postMessage({protocol, id, ...data}, origin);
  }, [id, origin]);
  useEffect(() => {
    if (ready || failed) return;
    const timer = window.setTimeout(() => setFailed(true), 12000);
    return () => clearTimeout(timer);
  }, [ready, failed, attempt]);
  useEffect(() => {
    const receive = (e: MessageEvent) => {
      if (e.origin !== origin || !ref.current || e.source !== ref.current.contentWindow ||
          e.data?.protocol !== protocol || e.data.id !== id) return;
      if (e.data.type === 'ready') {
        setReady(true);
        setFailed(false);
        send({type:'state', active, theme, palette});
      }
      if (!active) return;
      if (e.data.type === 'palette') onPalette();
      if (id === 'openviet_cad' || e.data.type !== 'menu' || !Array.isArray(e.data.items)) return;
      const items: Item[] = [];
      for (const item of e.data.items.slice(0, 250)) {
        if (typeof item?.id !== 'string' || !action.test(item.id) || typeof item.title !== 'string' ||
            items.some(it => it.id === item.id)) continue;
        items.push({id:item.id, title:item.title.slice(0,120), selected:item.selected === true});
      }
      onMenu({items, reset:e.data.reset === true});
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [active, id, origin, theme, palette, send, onMenu, onPalette]);
  useEffect(() => {
    if (ready) send({type:'state', active, theme, palette});
    if (!active || !ready) return;
    const lifecycle=new AbortController();
    const map:MapRequest=(tool,cancel)=>new Promise((resolve,reject)=>{
      const signal=AbortSignal.any([cancel,lifecycle.signal,AbortSignal.timeout(4500)]);
      const target=ref.current?.contentWindow;
      if(!target||signal.aborted||!safeTool(tool,true))return reject(Error());
      const {port1,port2}=new MessageChannel();
      const close=()=>{port1.close();signal.removeEventListener('abort',stop);};
      const stop=()=>{close();reject(Error());};
      signal.addEventListener('abort',stop);
      port1.onmessage=({data})=>{
        close();
        if(signal.aborted||typeof data?.message!=='string'||data.message.length>5000)return reject(Error());
        const hits=Array.isArray(data.hits)?data.hits.slice(0,6).filter((h:any)=>
          typeof h?.label==='string'&&h.label.length<=200&&safeTool({name:'focus_feature',query:h.key},true)):undefined;
        resolve({message:data.message,hits});
      };
      target.postMessage({protocol,id,type:'map-tool',tool},origin,[port2]);
    });
    const release=bind(command => send({type:'command', command}),id==='openviet_gis'?map:undefined);
    return ()=>{release();lifecycle.abort();};
  }, [active, ready, theme, palette, send, bind,id,origin]);
  return <div className="ovf-service-view" hidden={!active} inert={!active}>
    {!ready && <section className="ovf-service-notice" role="status">
      {failed ? <>Không thể kết nối {title} trong Framework.
        <button onClick={() => { setFailed(false); retry(n => n + 1); }}>Thử lại</button>
        <a href={origin} target="_blank" rel="noopener noreferrer">Mở riêng</a>
      </> : 'Đang mở ' + title + '…'}
    </section>}
    <iframe key={attempt} ref={ref} title={title} hidden={!ready}
      src={origin + '/__ovf/workspace'} referrerPolicy="no-referrer"
      sandbox="allow-scripts allow-forms allow-same-origin allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox"
      allow={id==='openviet_cad' ? 'fullscreen' : undefined}
      onLoad={() => send({type:'state', active, theme, palette})} />
  </div>;
}

/** Keep each visited service document mounted until the service or principal is removed. */
export function useServiceWorkspaces(rows: Runtime[], scope: string | undefined, active: boolean,
  theme: WorkbenchTheme, onPalette: () => void, offline: boolean, loading: boolean, verified:boolean, tenant?:string) {
  // A tenant runtime, even when stopped, always owns its ID. Never replace it with a local tool.
  const spatial=useContext(SpatialTools);
  const local=useMemo(()=>spatial && !standalone && verified
    ? spatialTools.filter(tool=>!rows.some(row=>row.app_id===tool.id)) : [],[spatial,verified,rows]);
  const gisRow=rows.find(row=>row.app_id==='openviet_gis');
  const gisOrigin=gisRow&&serviceOrigin(gisRow);
  const online=!!tenant && !gisRow && !standalone && document.querySelector<HTMLMetaElement>('meta[name="openviet-gis"]')?.content===tenant;
  const dual=!!(spatial&&!standalone&&verified&&gisOrigin&&safeOrigin(gisOrigin));
  const [files,setFilesMode]=useState(false);
  const [openedFiles,keepFiles]=useState(false);
  const tools=dual?spatialTools.filter(t=>t.id==='openviet_gis'||local.includes(t)):local;
  const showFiles=dual&&files;
  const fileTool=tools.find(tool=>tool.id===scope&&(tool.id!=='openviet_gis'||!dual||showFiles));
  useEffect(()=>{
    if(!dual)setFilesMode(false);
    if(fileTool?.id==='openviet_gis')keepFiles(true);
  },[dual,fileTool?.id]);
  const [models,setModels]=useState<File[]>();
  useEffect(()=>{
    if(!tools.some(t=>t.id==='openviet_3d'))return
    const open=(e:Event)=>{
      const files=(e as CustomEvent<File[]>).detail
      if(!Array.isArray(files)||!files.length||!files.every(f=>f instanceof File))return
      setModels(files);navigate('/app?app=openviet_3d')
    }
    window.addEventListener('ov:open-3d',open)
    return ()=>window.removeEventListener('ov:open-3d',open)
  },[tools])
  const [incoming,setIncoming]=useState<File>();
  const canMap=tools.some(tool=>tool.id==='openviet_gis');
  useEffect(()=>{if(!canMap)setIncoming(undefined);},[canMap]);
  const current = scope && (isServiceApp(scope) || fileTool || (spatial && scope==='openviet_flycam')) ? scope : undefined;
  // Standalone services cannot be framed. Resolve only a ready origin for the verified tenant.
  const external = current && !products.some(item => item.id === current)
    ? rows.find(row => row.app_id === current) : undefined;
  const destination = external && serviceOrigin(external);
  useEffect(() => {
    if (standalone && active && !loading && !offline && destination && safeOrigin(destination)) window.location.replace(destination);
  }, [active, loading, offline, destination]);
  const [visited, setVisited] = useState<string[]>([]);
  const [menu, setMenu] = useState<Menu>(emptyMenu);
  const sender = useRef<((command: string) => void) | null>(null);
  const mapRef=useRef<MapRequest|undefined>(undefined);
  const queryMap=useCallback<MapRequest>((tool,signal)=>mapRef.current?.(tool,signal)??Promise.reject(Error()),[]);
  const bind = useCallback((send: (command: string) => void,map?:MapRequest) => {
    mapRef.current=map;
    sender.current = send;
    return () => { if (sender.current === send) {sender.current = null;mapRef.current=undefined;} };
  }, []);
  const run = useCallback((command: string) => sender.current?.(command), []);
  useEffect(() => {
    setMenu(emptyMenu);
    if (current) setVisited(list => list.includes(current) ? list : [...list, current]);
  }, [current]);
  const available = products.flatMap(product => {
    const row = rows.find(r => r.app_id === product.id);
    const origin = row && serviceOrigin(row);
    return origin && safeOrigin(origin) ? [{ ...product, origin }] : [];
  });
  const modePicker=dual&&current==='openviet_gis'&&<div className="ovf-gis-mode" role="group" aria-label="Nguồn GIS">
    <button type="button" aria-pressed={!showFiles} onClick={()=>setFilesMode(false)}>Dự án</button>
    <button type="button" aria-pressed={showFiles} onClick={()=>{keepFiles(true);setFilesMode(true)}}>Tệp</button>
  </div>;
  const views = <>
    {tools.map(tool=>(current===tool.id || visited.includes(tool.id)) &&
      (tool.id!=='openviet_gis'||!dual||openedFiles) &&
      <SpatialView key={tool.id} tool={tool} online={online && tool.id==='openviet_gis'} dark={theme==='dark'} bind={bind}
        onFlycam={tool.id==='openviet_gis' && local.some(t=>t.id==='openviet_flycam')
          ? ()=>navigate('/app?app=openviet_flycam') : undefined}
        incoming={tool.id==='openviet_gis'?incoming:undefined} inputs={tool.id==='openviet_3d'?models:undefined}
        consumed={()=>tool.id==='openviet_3d'?setModels(undefined):setIncoming(undefined)}
        onThree={tools.some(t=>t.id==='openviet_3d')? files=>{setModels(files);navigate('/app?app=openviet_3d')}:undefined}
        onMap={(tool.id==='openviet_flycam'||tool.id==='openviet_3d') && canMap ? file=>{
          if(dual){keepFiles(true);setFilesMode(true)}
          setIncoming(file);
          navigate('/app?app=openviet_gis');
        }:undefined}
        active={active && fileTool?.id===tool.id} onPalette={onPalette}/>)}
    {current && !fileTool && (loading || offline || (!available.some(item => item.id === current) && !(destination && safeOrigin(destination)))) &&
      <section className="ovf-service-notice" role="status">{loading ? 'Đang mở ứng dụng…' : offline ? 'Chưa kiểm tra được trạng thái dịch vụ.' : 'Ứng dụng chưa sẵn sàng cho tổ chức này.'}</section>}
    {!standalone && current && !loading && !offline && destination && safeOrigin(destination) &&
      <section className="ovf-service-notice"><a href={destination} target="_blank" rel="noopener noreferrer">
        Mở {serviceApps.find(row=>row.id===current)?.title} trong thẻ mới</a></section>}
    {available.map(({id, title, origin}) => (current === id || visited.includes(id)) &&
      <ServiceView key={id + origin} {...{id, title, origin, theme, bind, onPalette}}
        active={active && current === id && !fileTool && !offline} onMenu={setMenu} />)}
  </>;
  return {current, online, menu:fileTool?emptyMenu:menu, views, run,queryMap,local,fileTool,modePicker};
}

const Parent = createContext<{origin:string; id:string} | null>(null);
export const useWorkspaceParent = () => useContext(Parent);

/** Only a service-configured Framework origin can control the embedded workspace. */
export function WorkspaceGuest({id, children}: {id:string; children:ReactNode}) {
  const [origin, setOrigin] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void fetch('/__ovf/parent', {signal:abort.signal, cache:'no-store', redirect:'error'})
      .then(async response => {
        const value = (await response.text()).trim();
        if (!response.ok || !safeOrigin(value)) throw Error();
        if (!abort.signal.aborted) setOrigin(value);
      }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, []);
  const [connected, connect] = useState(false);
  useEffect(() => {
    if (!origin) return;
    function receive(e:MessageEvent) {
      if (e.origin === origin && e.source === parent && e.data?.protocol === protocol &&
          e.data.id === id && e.data.type === 'state') {
        if (location.pathname === '/__ovf/workspace') history.replaceState(null, '', '/');
        connect(true);
      }
    }
    window.addEventListener('message', receive);
    parent.postMessage({protocol,id,type:'ready'}, origin);
    return () => window.removeEventListener('message', receive);
  }, [origin,id]);
  if (!connected) return <main role="status">{failed ? 'Không có cấu hình Framework.' : 'Đang kết nối Framework…'}</main>;
  return <Parent.Provider value={{origin,id}}>{children}</Parent.Provider>;
}

export function useGuestControls(commands:CommandRegistry, selected:string | null, workspace:string | undefined,
  resetDisabled:boolean, setTheme:(value:WorkbenchTheme)=>void, openSession:()=>void) {
  const host = useWorkspaceParent();
  useEffect(() => {
    if (!host) return;
    const post = (data:object) => parent.postMessage({protocol,id:host.id,...data},host.origin);
    const items:Item[] = commands.list().filter(c => action.test(c.id) && c.id !== 'workbench:reset-layout' &&
      (!c.id.startsWith('domain:') || c.id.startsWith('domain:' + workspace + ':'))).map(c => ({
        id:c.id, title:({
          'workbench:session':'Phiên ERP', 'workbench:reports':'Báo cáo & Dashboard',
          'workbench:notifications-jobs':'Thông báo', 'nav:overview':'Tổng quan',
        } as Record<string,string>)[c.id] ?? c.title,
        selected:c.id === selected || c.id === 'workspace:' + workspace ||
          (selected?.startsWith('record:') === true && c.id === 'doctype:' + selected.split(':').slice(1,3).join(':')),
      }));
    if (host.id === 'openviet_gis') items.push({id:'workbench:session',title:'Phiên GIS',selected:false});
    const menu = () => post({type:'menu', items, reset:!resetDisabled});
    const receive = (e:MessageEvent) => {
      if (e.source !== parent || e.origin !== host.origin || e.data?.protocol !== protocol || e.data.id !== host.id) return;
      if (e.data.type === 'state') {
        const theme = e.data.theme;
        if (theme === 'dark' || theme === 'light' || theme === 'enterprise') setTheme(theme);
        const color = e.data.palette;
        if (color === 'classic') delete document.documentElement.dataset.ovfPalette;
        else if (typeof color === 'string' && Object.hasOwn(palettes,color)) document.documentElement.dataset.ovfPalette=color;
        if (e.data.active) menu();
      }
      if (e.data.type !== 'command') return;
      const command = e.data.command;
      if (command === 'workbench:reset-layout' ? resetDisabled : !items.some(item => item.id === command)) return;
      if (command === 'workbench:session') openSession();
      else commands.execute(command);
    };
    function shortcut(e:KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault(); e.stopImmediatePropagation(); post({type:'palette'});
      }
    }
    window.addEventListener('message', receive);
    window.addEventListener('keydown', shortcut, true);
    menu();
    return () => {
      window.removeEventListener('message', receive);
      window.removeEventListener('keydown', shortcut, true);
    };
  }, [host, commands, selected, workspace, resetDisabled, setTheme, openSession]);
  return !!host;
}


export function useMapAssistant(model:ReturnType<typeof useProjectModel>,enabled:boolean){
  const host=useWorkspaceParent();
  const [run]=useState(mapTools);
  useEffect(()=>{
    if(!enabled||host?.id!=='openviet_gis')return;
    function receive(e:MessageEvent){
      if(document.hidden||e.source!==parent||e.origin!==host?.origin||e.data?.protocol!==protocol||
        e.data.id!==host.id||e.data.type!=='map-tool'||!e.ports[0])return;
      const port=e.ports[0];
      try{
        if(!safeTool(e.data.tool,true))throw Error();
        port.postMessage(run(model,e.data.tool));
      }catch{port.postMessage(null);}
      finally{port.close();}
    }
    window.addEventListener('message',receive);
    return ()=>window.removeEventListener('message',receive);
  },[host,model,enabled,run]);
}
