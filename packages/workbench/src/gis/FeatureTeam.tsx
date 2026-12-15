import {useEffect,useRef,useState} from 'react';
import {GisError,type GisLayer} from './api';
import {useGis} from './projectModel';
import {thread,type TeamAction} from './featureTeam';
import {describe} from './useProject';
import './team.css';

const status:Record<string,string>={todo:'Chưa làm',in_progress:'Đang làm',done:'Hoàn thành',
  pending:'Chờ duyệt',approved:'Đã duyệt',changes_requested:'Cần sửa'};
export function FeatureTeam({layer,id}:{layer:GisLayer;id:string}){
  const [open,set]=useState(false);
  return <details className="ovg-team" onToggle={e=>set(e.currentTarget.open)}>
    <summary>Trao đổi và giao việc</summary>
    {open&&<Thread layer={layer} id={id}/>}
  </details>;
}
function Thread({layer,id}:{layer:GisLayer;id:string}){
  const {gis,expire,busy}=useGis();
  const [data,view]=useState<Awaited<ReturnType<typeof thread>>>();
  const [error,warn]=useState(''),[user,assign]=useState(''),[message,type]=useState(''),[due,date]=useState('');
  const [reload,refresh]=useState(0),[sending,wait]=useState(false);
  const current=useRef<AbortController|undefined>(undefined);
  useEffect(()=>{
    const ctl=new AbortController();
    current.current=ctl;view(undefined);warn('');
    thread(gis,layer,id,ctl.signal).then(r=>{if(!ctl.signal.aborted)view(r)},e=>{
      if(!ctl.signal.aborted)warn(describe(e));
    });
    return ()=>ctl.abort();
  },[gis,layer.sourceId,layer.contentRevision,id,reload]);
  const change=data?.change;
  const person=data?.members.find(r=>r.id===user);
  const editable=layer.editable&&!busy;
  async function send(action:TeamAction,label:string){
    const signal=current.current?.signal;
    if(!data||!signal||signal.aborted||sending||error||!navigator.onLine)return;
    const all=action.kind==='review'||action.kind==='decision';
    if(!confirm(label+'\n'+layer.name+' · '+(all?'Toàn bộ đợt gồm '+change?.count+' thao tác':id)))return;
    wait(true);
    try{
      const fresh=await gis.resolveSource(layer,layer.id,signal);
      if(fresh.contentRevision!==layer.contentRevision||fresh.schemaRevision!==layer.schemaRevision||!fresh.editable){
        warn('Quyền hoặc phiên bản lớp đã đổi. Hãy tải lại lớp.');return;
      }
      await gis.teamWrite(layer,id,action,signal);
      if(!signal.aborted){
        if(action.kind==='comment'||action.kind==='task'||action.kind==='decision')type('');
        if(action.kind==='task')date('');
        refresh(n=>n+1);
      }
    }catch(e){
      if(signal.aborted)return;
      if(e instanceof GisError&&e.status===401)return expire();
      if(e instanceof GisError&&e.status===403)view(undefined);
      warn(describe(e)+' Làm mới trước khi tiếp tục.');
    }finally{if(!signal.aborted)wait(false)}
  }
  return <>
    <div><small>{id.slice(0,18)} · {layer.contentRevision.slice(0,8)}</small>
      <button disabled={sending} onClick={()=>refresh(n=>n+1)}>Làm mới</button></div>
    {error&&<p role="alert">{error}</p>}
    {!data&&!error&&<p role="status">Đang tải…</p>}
    {data&&<fieldset disabled={sending||!!error||busy}>
      {data.comments.map(c=><p key={c.id}><b>{c.name}</b> <small>{new Date(c.at).toLocaleString('vi-VN')}</small><br/>{c.body}</p>)}
      {!data.comments.length&&<small>Chưa có bình luận.</small>}
      {editable&&<>
        <textarea aria-label="Nội dung trao đổi" placeholder="Bình luận, tên việc hoặc ý kiến duyệt" rows={2} maxLength={4000}
          value={message} onChange={e=>type(e.target.value)}/>
        <button disabled={!message.trim()} onClick={()=>send({kind:'comment',body:message},'Gửi bình luận?')}>Gửi bình luận</button>
        <select aria-label="Thành viên dự án" value={user} onChange={e=>assign(e.target.value)}>
          <option value="">Chọn người thực hiện hoặc duyệt</option>
          {data.members.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <div><input type="date" aria-label="Hạn hoàn thành" value={due} onChange={e=>date(e.target.value)}/>
          <button disabled={!person||!message.trim()||message.length>200}
            onClick={()=>send({kind:'task',title:message,due,user},'Giao việc cho '+person?.name+'?')}>Giao việc</button></div>
      </>}
      {data.full&&<small>Trong 200 việc gần đây của dự án</small>}
      {data.tasks.map(t=><div key={t.id}><span>{t.title}<br/><small>{t.assignee} {t.due}</small></span>
        <select aria-label={'Tiến độ '+t.title} disabled={!editable||!t.allowed} value={t.status}
          onChange={e=>send({kind:'status',id:t.id,revision:t.revision,status:e.target.value as 'todo'|'in_progress'|'done'},'Đổi tiến độ của '+t.title+'?')}>
          {['todo','in_progress','done'].map(k=><option key={k} value={k}>{status[k]}</option>)}</select></div>)}
      {change===null&&<small>Chưa tải được lịch sử để duyệt.</small>}
      {change&&<>
        <strong>Duyệt toàn bộ đợt · {change.count} thao tác</strong>
        <small>{change.actor} · {change.summary}</small>
        <details><summary>Kiểm tra thay đổi</summary>
          {change.operations.map((op,i)=><details key={i}><summary>{op.feature} · {op.kind}</summary>
            <pre>{JSON.stringify({trước:[op.before,op.beforeGeometry],sau:[op.after,op.afterGeometry]},null,2)}</pre></details>)}
        </details>
        {editable&&!data.reviews.length&&<button disabled={!person}
          onClick={()=>send({kind:'review',change:change.id,user},'Gửi toàn bộ đợt cho '+person?.name+' duyệt?')}>Gửi duyệt cả đợt</button>}
        {data.reviews.map(r=><section key={r.id}>
          <p>{data.members.find(p=>p.id===r.owner)?.name} · {status[r.status]} {r.note}</p>
          {editable&&r.owner===data.me&&r.status==='pending'&&<>
            <button onClick={()=>send({kind:'decision',id:r.id,status:'approved',note:message},'Duyệt cả đợt?')}>Duyệt cả đợt</button>
            <button disabled={!message.trim()} onClick={()=>send({kind:'decision',id:r.id,status:'changes_requested',note:message},'Yêu cầu sửa?')}>Yêu cầu sửa</button>
          </>}</section>)}
      </>}
    </fieldset>}
  </>;
}
