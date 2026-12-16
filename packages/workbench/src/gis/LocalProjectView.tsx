import {useEffect,useRef,useState} from 'react';
import type {GisClient,GisScope} from './api';
import {projectModule} from './projectStore';

export type LocalSession={id:string;pass:string;nonce:string;owner:string;viewer:string};
export function LocalProjectView({session,connected,scope,gis,close}:{
  session:LocalSession;connected:boolean;scope:GisScope;gis:GisClient;close:()=>void;
}){
  const frame=useRef<HTMLIFrameElement>(null), task=useRef<AbortController|null>(null), leave=useRef(close);
  leave.current=close;
  const [st,set]=useState({ready:false,dirty:false,queued:false,busy:false,failed:false});
  const current=useRef(st);current.current=st;
  const [notice,say]=useState('Đang mở bản trên thiết bị…');
  const unlock=()=>{
    const child=frame.current?.contentWindow;
    try{
      if(!child||child.location.origin!==location.origin||child.location.pathname!=="/assets/project114v1.html")return;
      child.postMessage({channel:"ovg114",type:"unlock",id:session.id,pass:session.pass,owner:session.owner,nonce:session.nonce,scope},location.origin);
    }catch{/* Do not deliver a password to any other frame origin. */}
  };
  useEffect(()=>{
    const listen=(e:MessageEvent)=>{
      if(e.origin!==location.origin||e.source!==frame.current?.contentWindow||e.data?.channel!=='ovg114'||e.data.nonce!==session.nonce)return;
      switch(e.data.type){
        case 'waiting':unlock();break;
        case 'ready':set(s=>({...s,ready:true,queued:true}));say('Đã mở bản trên thiết bị.');break;
        case 'dirty':current.current={...current.current,dirty:true};set(s=>({...s,dirty:true}));break;
        case 'saved':set(s=>({...s,dirty:false,queued:true}));say('Đã lưu trên thiết bị.');break;
        case 'error':say('Chưa mở hoặc lưu được. Xem thông báo trong bản đồ.');break;
      }
    };
    addEventListener('message',listen);
    return ()=>{removeEventListener('message',listen);task.current?.abort();};
  },[session,scope]);
  useEffect(()=>{
    if(!connected||!st.ready||!st.queued||st.dirty||st.busy||st.failed)return;
    const due=setTimeout(async()=>{
      if(task.current||current.current.dirty)return;
      const ctl=new AbortController();
      task.current=ctl;
      set(s=>({...s,busy:true}));say('Đang kiểm tra quyền và đồng bộ…');
      const stop=setTimeout(()=>ctl.abort(),30000);
      try{
        if(await gis.deltaIdentity(ctl.signal)!==session.viewer)throw Error('Tài khoản đã đổi. Bản sửa vẫn giữ trên thiết bị.');
        await gis.readMap(scope,ctl.signal);
        const n=await (await projectModule()).sync(gis,scope,session.owner,session.id,session.pass,ctl.signal);
        ctl.signal.throwIfAborted();
        set(s=>({...s,queued:false}));
        if(n&&!current.current.dirty){leave.current();return;}
        say(n?'Đã đồng bộ. Cần mở lại bản để cập nhật phiên chỉnh sửa.':'Không có bản sửa chờ đồng bộ.');
      }catch(e){
        set(s=>({...s,failed:true}));
        say(e instanceof Error&&!(e instanceof TypeError)?e.message:'Chưa xác nhận đồng bộ. Bản sửa vẫn giữ trên thiết bị.');
      }finally{clearTimeout(stop);task.current=null;set(s=>({...s,busy:false}));}
    },450);
    return ()=>clearTimeout(due);
  },[connected,st,gis,scope,session]);
  useEffect(()=>{if(!connected)set(s=>s.failed?{...s,failed:false}:s);},[connected]);
  return <section className="ovg-local-project" aria-label="Bản đồ trên thiết bị">
    <div className="ovg-local-project-header"><span role="status">{notice}</span>
      {st.failed&&connected&&!st.dirty&&<button onClick={()=>set(s=>({...s,queued:true,failed:false}))}>Kiểm tra đồng bộ</button>}
      <button disabled={st.busy||st.dirty} onClick={close}>Về bản đồ dự án</button></div>
    <iframe inert={st.busy} ref={frame} onLoad={unlock} title="Bản đồ dự án đã lưu trên thiết bị"
      src={'/assets/project114v1.html#embedded='+encodeURIComponent(session.id)+'&nonce='+encodeURIComponent(session.nonce)}/>
  </section>;
}
