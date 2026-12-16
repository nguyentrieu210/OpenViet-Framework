import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import './displayTools.css';

type Target=Screen & {label:string;left:number;top:number;availLeft:number;availTop:number;isPrimary:boolean};
type Displays=EventTarget & {screens:readonly Target[];currentScreen:Target};
type DisplayHost=Window & {
  getScreenDetails?:()=>Promise<Displays>;
  documentPictureInPicture?:{window:Window|null;requestWindow:(size:{width:number;height:number})=>Promise<Window>};
};
const host=window as DisplayHost;
const identity=(s:Target)=>JSON.stringify([s.label,s.left,s.top,s.width,s.height,s.availLeft,s.availTop,s.isPrimary]);
type DisplayProps={frame:RefObject<HTMLElement|null>;close:()=>void};

function DisplayPicker({frame,close}:DisplayProps){
  const ref=useRef<HTMLDialogElement>(null);
  const [details,show]=useState<Displays>();
  const [notice,say]=useState('');
  const [waiting,wait]=useState(false);
  const [,refresh]=useState(0);
  const generation=useRef(0);
  const [moveWindow,method]=useState(()=>!document.fullscreenEnabled||matchMedia('(display-mode: standalone)').matches);
  const available=!!host.getScreenDetails;
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>{generation.current++;dialog.close()};
  },[]);
  useLayoutEffect(()=>{
    if(!details)return;
    const update=()=>{refresh(n=>n+1);say('Danh sách màn hình đã thay đổi. Kiểm tra lại trước khi chọn.')};
    const events=['screenschange','currentscreenchange'];
    for(const event of events)details.addEventListener(event,update);
    return ()=>{for(const event of events)details.removeEventListener(event,update)};
  },[details]);
  async function list(){
    if(waiting||!host.getScreenDetails)return;
    const ticket=++generation.current;
    wait(true);say('');show(undefined);
    try{
      const result=await host.getScreenDetails();
      if(ticket===generation.current)show(result);
    }catch{if(ticket===generation.current)say('Không đọc được danh sách. Kiểm tra quyền quản lý cửa sổ của trang.')}
    finally{if(ticket===generation.current)wait(false)}
  }
  async function move(screen:Target,key:string){
    if(waiting||!details)return;
    const main=frame.current?.closest<HTMLElement>('.ovg-online');
    if(!main||!details.screens.includes(screen)||identity(screen)!==key||screen===details.currentScreen){
      refresh(n=>n+1);say('Màn hình đích đã thay đổi. Hãy chọn lại.');return;
    }
    if(document.fullscreenElement){say('Thoát toàn màn hình trước khi chuyển.');return}
    const ticket=++generation.current;
    wait(true);say('');
    try{
      if(moveWindow){
        window.moveTo(screen.availLeft,screen.availTop);
      }else{
        await main.requestFullscreen({screen} as FullscreenOptions);
      }
      // Fullscreen may resolve before the host reports its new current screen.
      const until=performance.now()+1500;
      while(ticket===generation.current&&details.screens.includes(screen)&&identity(screen)===key){
        if(details.currentScreen===screen&&(moveWindow||document.fullscreenElement===main)){close();return}
        if(performance.now()>=until)break;
        await new Promise(resolve=>setTimeout(resolve,40));
      }
      if(!moveWindow&&document.fullscreenElement===main)await document.exitFullscreen();
      if(ticket===generation.current)say('Chưa xác nhận được màn hình đích. Thử cách chuyển khác hoặc kéo cửa sổ sang màn hình cần dùng.');
    }catch{if(ticket===generation.current)say('Không chuyển được màn hình. Kiểm tra kết nối và quyền toàn màn hình.')}
    finally{if(ticket===generation.current)wait(false)}
  }
  return <dialog ref={ref} aria-labelledby="ovg-display-title" className="ovg-displays"
    onCancel={e=>{e.preventDefault();close()}}>
    <h2 id="ovg-display-title">Chuyển màn hình GIS</h2>
    {available?<p>Chọn màn hình cho dự án đang mở. Trình duyệt có thể hỏi quyền khi lấy danh sách.</p>:
      <p role="status">Trình duyệt chưa hỗ trợ chọn màn hình. Kéo cửa sổ GIS sang màn hình khác rồi bật toàn màn hình.</p>}
    {details&&<div className="ovg-screen-list">
      <label>Cách chuyển <select value={moveWindow?'move':'full'} disabled={waiting} onChange={e=>{method(e.target.value==='move');say('')}}>
        <option value="full" disabled={!document.fullscreenEnabled}>Toàn màn hình</option>
        <option value="move">Di chuyển cửa sổ</option>
      </select></label>
      <small>{moveWindow?'Giữ kích thước cửa sổ hiện tại. Trình duyệt có thể chặn di chuyển tab.':'Nhấn Esc để thoát toàn màn hình.'}</small>
      {details.screens.map((s,i)=>{
        const here=details.currentScreen===s,key=identity(s);
        return <button key={key+i} type="button" disabled={waiting||here} aria-current={here}
          onClick={()=>void move(s,key)}>
          <span>{s.label||'Màn hình '+(i+1)}{s.isPrimary?' · Chính':''}</span>
          <small>{s.width} × {s.height}{here?' · Hiện tại':''}</small>
        </button>;
      })}
      {details.screens.length<2&&<small>Chưa tìm thấy màn hình thứ hai.</small>}
    </div>}
    {notice&&<p role="alert">{notice}</p>}
    <footer><button onClick={close}>Đóng</button>
      {available&&<button className="gis-primary" disabled={waiting} onClick={()=>void list()}>
        {waiting?'Đang xử lý…':details?'Làm mới danh sách':'Xem danh sách màn hình'}</button>}
    </footer>
  </dialog>;
}

type Snapshot={project:string;mode:string;status:string};
type Overview={scope:string;child?:Window;reason?:string};

function OverviewCard({snapshot,overview,close}:{snapshot:Snapshot;overview:Overview;close:()=>void}){
  const theme=getComputedStyle(document.documentElement);
  const color=(key:string,fallback:string)=>theme.getPropertyValue(key).trim()||fallback;
  return <aside aria-label="Trạng thái GIS" style={{font:'13px/1.45 system-ui,sans-serif',padding:16,
    background:color('--surface-card','white'),color:color('--text-primary','#132339'),overflowWrap:'anywhere'}}>
    <button type="button" aria-label="Đóng trạng thái GIS" onClick={close}
      style={{float:'right',font:'inherit',fontSize:17,cursor:'pointer',color:'inherit',border:0,background:'transparent'}}>×</button>
    <small style={{color:color('--wb-active','#076888')}}>OpenViệt GIS · Chỉ đọc</small>
    <h2 style={{fontSize:18,margin:'5px 0 12px'}}>{snapshot.project}</h2>
    <div aria-live="polite">{snapshot.mode} · {snapshot.status}</div>
    {overview.reason&&<p role="status" style={{marginBottom:0}}>{overview.reason}</p>}
  </aside>;
}

// Keep the editing session, credentials and object data exclusively in the parent.
// Only a short, explicit status snapshot is rendered into the browser-owned window.
export function useDisplayTools(scope:string|undefined,frame:DisplayProps['frame'],snapshot:Snapshot){
  const [overview,show]=useState<Overview>();
  const [target,choose]=useState<string>();
  const pending=useRef(false);
  const generation=useRef(0);
  const child=useRef<Window|null>(null);
  function clear(){
    generation.current++;
    pending.current=false;
    const previous=child.current;
    child.current=null;
    if(previous&&!previous.closed)previous.close();
  }
  function close(){clear();show(undefined)}
  useLayoutEffect(()=>{
    const leave=()=>{close();choose(undefined)};
    leave();
    window.addEventListener('pagehide',leave);
    return ()=>{window.removeEventListener('pagehide',leave);clear()};
  },[scope]);
  async function open(){
    if(!scope||pending.current||overview)return;
    const ticket=++generation.current;
    const api=host.documentPictureInPicture;
    if(!api||api.window){
      show({scope,reason:api?'Đang có cửa sổ nổi khác.':'Trình duyệt chỉ hỗ trợ xem trạng thái trong GIS.'});return;
    }
    pending.current=true;
    try{
      const next=await api.requestWindow({width:360,height:168});
      if(ticket!==generation.current){next.close();return}
      child.current=next;
      next.addEventListener('pagehide',()=>{
        if(child.current===next){child.current=null;show(undefined)}
      },{once:true});
      next.document.title='OpenViệt GIS';
      next.document.body.style.margin='0';
      next.document.body.style.background=getComputedStyle(document.documentElement).getPropertyValue('--surface-card');
      show({scope,child:next});
    }catch{
      if(ticket===generation.current){clear();show({scope,reason:'Không mở được cửa sổ phụ. Đang xem trong GIS.'})}
    }finally{if(ticket===generation.current)pending.current=false}
  }
  const visible=scope&&overview?.scope===scope?overview:undefined;
  const card=visible&&<OverviewCard overview={visible} snapshot={snapshot} close={close}/>;
  return {open,close,showing:!!visible,pick:()=>choose(scope),content:<>
    {target&&target===scope&&<DisplayPicker frame={frame} close={()=>choose(undefined)}/>}
    {visible?.child?createPortal(card,visible.child.document.body):card&&<div className="ovg-status-window">{card}</div>}
  </>};
}
