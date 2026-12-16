import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {IconMessage,IconClose,IconMinus,IconPlus,IconDown,IconLock,IconUserGroup,IconSend,IconArrowLeft,IconPushpin,IconCheck,IconRefresh} from '@arco-design/web-react/icon';
import type {useAssistantRail} from './AssistantRail';
import {normalizeSearchText} from '../registries';
import './team-chat.css';

type Rail=ReturnType<typeof useAssistantRail>;
type Member={user_id:string;name:string};
type Room={id:string;name:string;members:string[]|null;unread:number};
type Message={seq:number;sender:string;name:string|null;text:string;sent:string;operation:string};
type Snapshot={rooms:Room[];messages:Message[];people:Member[]};
type Props={rail:Rail;token:string;user:string;organization?:string;setCount:(n:number)=>void};
const lobby='00000000-0000-0000-0000-000000000000';
const format=new Intl.DateTimeFormat('vi-VN',{hour:'2-digit',minute:'2-digit'});
const clamp=(n:number,max:number)=>Math.max(8,Math.min(max,n));
function display(name?:string|null){return name&&!name.startsWith('identity:')?name:'Thành viên';}
function initials(label:string){
 const words=label.trim().split(/\s+/);
 return (words[0][0]+(words.length>1?words[words.length-1][0]:'')).toLocaleUpperCase();
}
function Badge({count}:{count:number}){return count>0?<b className="tc-badge">{count>99?'99+':count}</b>:null;}

function Bubble({rail,count}:{rail:Rail;count:number}){
 const drag=useRef<{x:number;y:number;left:number;top:number;moved:boolean}|null>(null);
 const [size,resize]=useState(()=>[window.innerWidth,window.innerHeight]);
 useEffect(()=>{
   const measure=()=>resize([window.innerWidth,window.innerHeight]);
   window.addEventListener('resize',measure);
   return ()=>window.removeEventListener('resize',measure);
 },[]);
 const point=rail.value.point;
 const left=clamp(point?.x??(size[0]-76),size[0]-64);
 const top=clamp(point?.y??(size[1]-100),size[1]-68);
 return <button type="button" className="tc-bubble" style={{left,top}} aria-label="Mở bóng chat" title="Mở Chat nhóm · Kéo để di chuyển"
   onPointerDown={e=>{
     if(e.button!==0)return;
     e.currentTarget.setPointerCapture(e.pointerId);
     drag.current={x:e.clientX,y:e.clientY,left,top,moved:false};
   }}
   onPointerMove={e=>{
     const d=drag.current;
     if(!d||!e.currentTarget.hasPointerCapture(e.pointerId))return;
     const dx=e.clientX-d.x,dy=e.clientY-d.y;
     if(!d.moved&&Math.hypot(dx,dy)<5)return;
     d.moved=true;
     rail.update({point:{x:clamp(d.left+dx,size[0]-64),y:clamp(d.top+dy,size[1]-68)}});
   }}
   onPointerCancel={()=>{drag.current=null;}}
   onClick={e=>{if(!e.detail||!drag.current?.moved)rail.update({panel:'chat'});drag.current=null;}}>
   <IconMessage/><Badge count={count}/>
 </button>
}

export function TeamChat({rail,token,user,organization,setCount}:Props){
 const {value:{panel,bubble,room},update,close,compact}=rail;
 const open=panel==='chat';
 const [view,setView]=useState<'chat'|'rooms'|'create'|'members'>('chat');
 const [rooms,setRooms]=useState<Room[]>([]);
 const [people,setPeople]=useState<Member[]>([]);
 const [messages,setMessages]=useState<Message[]>([]);
 const [loaded,setLoaded]=useState('');
 const [drafts,setDrafts]=useState<Record<string,string>>({});
 const [selected,select]=useState<string[]>([]);
 const [title,setTitle]=useState('');
 const [search,setSearch]=useState('');
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [fault,setFault]=useState('');
 const [generation,refresh]=useState(0);
 const [older,setOlder]=useState(false);
 const [atEnd,setAtEnd]=useState(true);
 const [visible,visibility]=useState(!document.hidden);
 const retries=useRef(new Map<string,string>());
 const log=useRef<HTMLDivElement>(null);
 const input=useRef<HTMLTextAreaElement>(null);
 const aside=useRef<HTMLElement>(null);
 const stick=useRef(true);
 const reading=open&&view==='chat';
 const directory=open&&(view==='create'||view==='members');
 const current=rooms.find(r=>r.id===room);
 const draft=drafts[room]??'';
 const total=rooms.reduce((n,r)=>n+r.unread,0);
 const last=messages.at(-1)?.seq;
 const active=loaded===room&&!!current;
 function change(id:string){
   if(id!==room){setMessages([]);setLoaded('');setOlder(false);stick.current=true;setAtEnd(true);}
   setView('chat');setNotice('');setSearch('');update({room:id});
 }
 async function request(query:string,signal:AbortSignal,body?:object){
   const response=await fetch('/api/team-chat'+query,{signal,cache:'no-store',redirect:'error',
     method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
     body:body?JSON.stringify(body):undefined});
   if(!response.ok)throw new Error(String(response.status));
   return response;
 }
 useEffect(()=>{setCount(total);},[total,setCount]);
 useEffect(()=>()=>setCount(0),[setCount]);
 useEffect(()=>{
   const watch=()=>visibility(!document.hidden);
   document.addEventListener('visibilitychange',watch);
   return ()=>document.removeEventListener('visibilitychange',watch);
 },[]);
 useEffect(()=>{
   if(!visible)return;
   const controller=new AbortController();
   const {signal}=controller;
   let timer:number;
   let firstBatch=loaded!==room;
   const poll=async()=>{
     let delay=reading?3500:20000;
     try{
       const query=reading?'?room='+room:directory?'?directory=true':'';
       const res=await request(query,AbortSignal.any([signal,AbortSignal.timeout(12000)]));
       const data:Snapshot=await res.json();
       if(signal.aborted)return;
       if(!Array.isArray(data.rooms))throw Error();
       setFault('');setRooms(data.rooms);
       if(directory)setPeople(data.people);
       if(reading){
         setLoaded(room);
         setMessages(prev=>{
           if(!prev.length||!data.messages.some(m=>m.seq===prev.at(-1)?.seq))return data.messages;
           return [...prev.filter(m=>m.seq<data.messages[0].seq),...data.messages];
         });
         if(firstBatch){setOlder(data.messages.length===60);firstBatch=false;}
       }
     }catch(e){
       if(signal.aborted)return;
       const code=e instanceof Error?e.message:'';
       if(['401','403','404'].includes(code)){
         setMessages([]);setPeople([]);setRooms([]);setLoaded('');
         if(code==='404'&&room!==lobby){change(lobby);return;}
       }
       setFault(code==='403'?'Bạn không có quyền truy cập Chat nhóm.':'Chưa kết nối được Chat nhóm.');
       delay=25000;
     }
     if(!signal.aborted)timer=window.setTimeout(poll,delay);
   };
   void poll();
   return ()=>{controller.abort();window.clearTimeout(timer);};
 },[room,reading,directory,visible,token,generation]);
 useLayoutEffect(()=>{
   if(reading&&active&&stick.current&&log.current)log.current.scrollTop=log.current.scrollHeight;
 },[reading,active,last]);
 useEffect(()=>{
   if(!reading||!visible||!active||!atEnd||!last||!current?.unread)return;
   const controller=new AbortController();
   request('',controller.signal,{action:'seen',room,seq:last}).then(()=>{
     if(!controller.signal.aborted)setRooms(rs=>rs.map(r=>r.id===room?{...r,unread:0}:r));
   }).catch(()=>{});
   return ()=>controller.abort();
 },[reading,visible,active,atEnd,last,room,current?.unread,token,generation]);
 useEffect(()=>{
   if(!open)return;
   const esc=(e:KeyboardEvent)=>{
     if(e.key!=='Escape'||e.defaultPrevented||document.querySelector('dialog[open]'))return;
     if(view==='chat')close();else setView('chat');
   };
   const away=(e:PointerEvent)=>{
     if((bubble||compact)&&e.target instanceof Element&&!aside.current?.contains(e.target)&&!e.target.closest('.wh-utilities,dialog'))close();
   };
   document.addEventListener('keydown',esc);document.addEventListener('pointerdown',away,true);
   return ()=>{document.removeEventListener('keydown',esc);document.removeEventListener('pointerdown',away,true);};
 },[open,bubble,compact,view,close]);

 async function submit(create=false){
   const text=draft.trim();
   if(busy||(create?(!title.trim()||!selected.length):(!text||!active)))return;
   const key=JSON.stringify(create?[title,selected]:[room,text]);
   const id=retries.current.get(key)??crypto.randomUUID();
   if(retries.current.size>=16)retries.current.clear();
   retries.current.set(key,id);
   setBusy(true);setNotice('');
   try{
     await request('',AbortSignal.timeout(15000),create?{action:'create',id,name:title.trim(),members:selected}:{action:'send',room,operation:id,text});
     retries.current.delete(key);
     if(create){change(id);select([]);setTitle('');}
     else{
       setDrafts(ds=>({...ds,[room]:ds[room]===draft?'':ds[room]}));
       stick.current=true;setAtEnd(true);
       input.current?.focus();
     }
     refresh(n=>n+1);
   }catch(e){
     setNotice(e instanceof Error&&['409','429'].includes(e.message)?'Chưa thể gửi. Hãy thử lại sau một phút.':create?'Chưa tạo được nhóm. Kiểm tra lại thành viên.':'Chưa gửi được. Nhấn gửi để thử lại.');
   }finally{setBusy(false);}
 }
 async function previous(){
   if(!messages.length||busy)return;
   setBusy(true);
   try{
     const response=await request('?room='+room+'&before='+messages[0].seq,AbortSignal.timeout(12000));
     const data:Snapshot=await response.json();
     const node=log.current;
     const height=node?.scrollHeight??0;
     setMessages(prev=>[...data.messages,...prev]);
     setOlder(data.messages.length===60);
     requestAnimationFrame(()=>{if(node)node.scrollTop+=node.scrollHeight-height;});
   }catch{setNotice('Không tải được tin nhắn cũ.');}
   finally{setBusy(false);}
 }
 if(!open)return bubble&&panel!=='ai'?<Bubble rail={rail} count={total}/>:null;
 const creating=view==='create';
 const list=people.filter(p=>(creating?p.user_id!==user:current?.members?.includes(p.user_id))&&normalizeSearchText(p.name).includes(normalizeSearchText(search)));
 return <aside ref={aside} className={'tc-panel'+(bubble?' tc-floating':'')} aria-label="Chat nhóm">
   <header className="tc-head">
     {view!=='chat'?<button aria-label="Quay lại cuộc trò chuyện" onClick={()=>change(room)}><IconArrowLeft/></button>:
       <span className="tc-mark"><IconMessage/></span>}
     <strong>{creating?'Tạo nhóm riêng':view==='members'?'Thành viên':view==='rooms'?'Cuộc trò chuyện':'Chat nhóm'}</strong>
     <button title={bubble?'Ghim bên phải':'Dùng bóng chat'} aria-label={bubble?'Ghim bên phải':'Dùng bóng chat'}
       onClick={()=>update({bubble:!bubble})}>{bubble?<IconPushpin/>:<IconMessage/>}</button>
     {bubble&&<button title="Thu thành bóng chat" aria-label="Thu thành bóng chat" onClick={close}><IconMinus/></button>}
     <button title="Đóng Chat nhóm" aria-label="Đóng Chat nhóm" onClick={()=>update({panel:null,bubble:false})}><IconClose/></button>
   </header>
   {fault&&<div className="tc-error" role="alert">{fault}<button aria-label="Kết nối lại" onClick={()=>refresh(n=>n+1)}><IconRefresh/></button></div>}
   {notice&&<div className="tc-error" role="alert">{notice}</div>}
   {view==='chat'?<>
     <div className="tc-room">
       <button aria-label="Chọn cuộc trò chuyện" disabled={busy} onClick={()=>setView('rooms')}>
         {current?.members?<IconLock/>:<IconUserGroup/>}
         <span><strong>{current?.name??'Chat nhóm'}</strong><small>{current?.members?current.members.length+' thành viên':organization||'Toàn tổ chức'}</small></span>
         <Badge count={total-(current?.unread??0)}/><IconDown/>
       </button>
       {current?.members&&<button aria-label="Xem thành viên" title="Thành viên" disabled={busy} onClick={()=>{setSearch('');setView('members');}}><IconUserGroup/></button>}
       <button aria-label="Tạo nhóm riêng" title="Tạo nhóm riêng" disabled={busy} onClick={()=>{setSearch('');setView('create');}}><IconPlus/></button>
     </div>
     <div className="tc-log" role="log" aria-label="Tin nhắn" ref={log} onScroll={e=>{
       const n=e.currentTarget;
       stick.current=n.scrollHeight-n.scrollTop-n.clientHeight<32;setAtEnd(stick.current);
     }}>
       {active&&older&&<button className="tc-older" disabled={busy} onClick={previous}>Xem tin cũ hơn</button>}
       {active&&!messages.length&&<div className="tc-empty"><IconUserGroup/><strong>{current.name}</strong>
        <span>{current.members?'Chỉ thành viên trong nhóm xem được tin nhắn.':'Mọi thành viên nội bộ của tổ chức đều xem được tin nhắn ở đây.'}</span></div>}
       {active&&messages.map((m,i)=>{
         const mine=m.sender===user,previous=messages[i-1],sent=new Date(m.sent);
         const day=sent.toLocaleDateString('vi-VN');
         const newDay=!previous||day!==new Date(previous.sent).toLocaleDateString('vi-VN');
         const first=newDay||previous?.sender!==m.sender||sent.getTime()-Date.parse(previous.sent)>180000;
         const label=display(m.name);
         return <div key={m.seq}>
           {newDay&&<div className="tc-day">{day===new Date().toLocaleDateString('vi-VN')?'Hôm nay':day}</div>}
           <div className={'tc-message'+(mine?' mine':'')+(first?' first':'')}>
             {!mine&&first&&<b className="tc-initials">{initials(label)}</b>}
             {first&&<small>{!mine&&<strong>{label}</strong>} <time dateTime={m.sent}>{format.format(sent)}</time></small>}
             <p title={format.format(sent)}>{m.text}</p>
           </div>
         </div>;
       })}
     </div>
     {!atEnd&&<button className="tc-older" onClick={()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;}}>Tin mới nhất <IconDown/></button>}
     <form className="tc-compose" onSubmit={e=>{e.preventDefault();void submit();}}>
       <textarea rows={1} ref={input} aria-label="Nhắn tin" placeholder="Nhắn tin…" maxLength={2000} value={draft}
         onChange={e=>setDrafts({...drafts,[room]:e.target.value})}
         onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void submit();}}}/>
       <button type="submit" className="tc-action" title="Gửi tin nhắn" aria-label="Gửi tin nhắn" disabled={busy||!draft.trim()||!active}><IconSend/></button>
     </form>
   </>:view==='rooms'?<div className="tc-list">
      {rooms.map(r=><button key={r.id} aria-pressed={r.id===room} onClick={()=>change(r.id)}>
        {r.members?<IconLock/>:<IconUserGroup/>}<span>{r.name}</span><Badge count={r.unread}/></button>)}
      <button onClick={()=>{setSearch('');setView('create');}}><IconPlus/> Tạo nhóm riêng</button>
   </div>:<>
     {creating&&<input placeholder="Tên nhóm" aria-label="Tên nhóm" maxLength={64} value={title} onChange={e=>setTitle(e.target.value)}/>}
     <input type="search" placeholder="Tìm thành viên" aria-label="Tìm thành viên" value={search} onChange={e=>setSearch(e.target.value)}/>
     <div className="tc-list">
       {!list.length&&<p>{search?'Không tìm thấy thành viên.':'Chưa có thành viên khác để hiển thị.'}</p>}
       {list.map(p=>{
         const checked=selected.includes(p.user_id);
         return <button key={p.user_id} disabled={!creating||busy||(!checked&&selected.length>=99)} aria-pressed={creating?checked:undefined}
           onClick={()=>select(checked?selected.filter(id=>id!==p.user_id):[...selected,p.user_id])}>
           <b className="tc-initials">{initials(display(p.name))}</b><span>{display(p.name)}</span>{creating&&checked&&<IconCheck/>}
         </button>;
       })}
     </div>
     {creating&&<button className="tc-action tc-create" disabled={!selected.length||busy||!title.trim()} onClick={()=>submit(true)}>Tạo nhóm{selected.length?' · '+(selected.length+1)+' người':''}</button>}
   </>}
 </aside>;
}
