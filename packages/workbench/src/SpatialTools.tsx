import { Component, lazy, createContext, Suspense, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { navigate } from './identity/navigation';

type LocalProps = {onThree?:(files:File[])=>void;inputs?:File[];active:boolean; onCloud:()=>void; onFlycam?:()=>void; onMap?:(file:File)=>void; incoming?:File; consumed?:()=>void};
export const SpatialTools = createContext<{cartography?:import('./gis/cartography').Cartography;gis:ComponentType<LocalProps>; flycam:ComponentType<LocalProps>} | null>(null);
export const spatialTools = [
  {id:'openviet_gis', title:'OpenViet GIS', badge:'GIS', detail:'Quản lý lớp bản đồ, chỉnh sửa đối tượng và tra cứu thuộc tính.'},
  {id:'openviet_cad', title:'OpenViet CAD', badge:'CAD', detail:'Mở và chỉnh sửa bản vẽ trên máy trong Framework.'},
  {id:'openviet_3d', title:'OpenViet 3D', badge:'3D', detail:'Mở nhiều lớp, đo địa hình, xem kết quả Flycam và chuyển đường đo sang GIS.'},
  {id:'openviet_flycam', title:'OpenViet Flycam', badge:'Flycam', detail:'Xem bộ ảnh, đọc tọa độ GPS và xuất GeoJSON để mở trong GIS.'},
] as const;

class ToolBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    return this.state.failed ? <div className="ovf-service-notice" role="alert">Không tải được công cụ. Hãy lưu các tệp đang làm trước khi tải lại Framework.</div> : this.props.children;
  }
}

// These are fixed, stateless file editors. They receive no session, URLs or commands from the host.
function FileFrame({id,title,active,onPalette}:{id:string;title:string;active:boolean;onPalette:()=>void}) {
  const frame=useRef<HTMLIFrameElement>(null);
  const [attempt,retry]=useState(0);
  const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading');
  const protocol='openviet.workspace.v1';
  useEffect(()=>{
    if(status!=='loading')return;
    const timer=setTimeout(()=>setStatus('error'),45000);
    return ()=>clearTimeout(timer);
  },[attempt,status]);
  useEffect(()=>{
    // The sandbox gives the child an opaque origin. Only send visibility to this exact frame.
    const send=()=>frame.current?.contentWindow?.postMessage({protocol,id,type:'state',active},'*');
    function receive(event:MessageEvent){
      if(!frame.current || event.source!==frame.current.contentWindow || event.origin!=='null' ||
        event.data?.protocol!==protocol || event.data.id!==id)return;
      if(event.data.type==='ready'){setStatus('ready');send();}
      if(event.data.type==='palette' && active && status==='ready')onPalette();
    }
    window.addEventListener('message',receive);
    if(status==='ready')send();
    return ()=>window.removeEventListener('message',receive);
  },[active,id,status,onPalette,attempt]);
  return <>
    {status!=='ready' && <div role="status" className="ovf-service-notice">{status==='loading' ? 'Đang mở '+title+'…' :
      <>Không mở được {title}. <button type="button" onClick={()=>{retry(n=>n+1);setStatus('loading');}}>Thử lại</button></>}</div>}
    <iframe key={attempt} ref={frame} title={title} hidden={status!=='ready'} sandbox="allow-scripts allow-downloads"
      referrerPolicy="no-referrer" src={id==='openviet_cad'?'/spatial/cad/index.html':'/spatial/3d/index.html'} />
  </>;
}

const ThreeScene=lazy(()=>import('./three/Scene'));
const OnlineGis=lazy(()=>import('./gis/OnlineGis'));
export function SpatialView({tool,active,onPalette,online,dark,bind,...transfer}:{online:boolean;dark:boolean;bind:import('./gis/OnlineGis').Bind;tool:typeof spatialTools[number];onPalette:()=>void} & Omit<LocalProps,'onCloud'>) {
  const tools=useContext(SpatialTools);
  if(!tools)return null;
  const View=tool.id==='openviet_gis'?tools.gis:tool.id==='openviet_flycam'?tools.flycam:null;
  return <div className="ovf-service-view" data-tool={tool.id} hidden={!active} inert={!active}>
    <ToolBoundary><Suspense fallback={<div className="ovf-service-notice" role="status">Đang mở {tool.title}…</div>}>
      {online ? <OnlineGis incoming={transfer.incoming} consumed={transfer.consumed} active={active} dark={dark} bind={bind}/> : tool.id==='openviet_3d'? <ThreeScene active={active} incoming={transfer.inputs} consumed={transfer.consumed} onMap={transfer.onMap}/> : View ? <View active={active} {...transfer} onCloud={()=>navigate('/cloud?tab=apps')} /> :
        <FileFrame active={active} id={tool.id} title={tool.title} onPalette={onPalette}/>}
    </Suspense></ToolBoundary>
  </div>;
}
