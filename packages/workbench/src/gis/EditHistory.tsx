import {useMapCommands} from './commands';
import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconClose,IconHistory,IconRefresh,IconUndo,IconRedo} from '@arco-design/web-react/icon';
import {GisError,isReversal,isTableChange,reversalMode,type ChangeOperation,type GisLayer,type LayerChange} from './api';
import {useGis} from './projectModel';
import {describe} from './useProject';
import './editHistory.css';

const verb={create:'Thêm',update:'Sửa',delete:'Xóa'};
const show=(value:unknown)=>value===undefined?'—':value===null?'Trống':value===''?'“”':
  typeof value==='object'?JSON.stringify(value):String(value);
function summary(row:LayerChange){
  if(isTableChange(row)&&/^(UNDO|REDO)_TABLE · /.test(row.summary))return reversalMode(row)==='REDO'?'Hoàn tác thuộc tính':'Làm lại thuộc tính';
  if(row.reverts)return reversalMode(row)==='REDO'?'Hoàn tác':'Làm lại';
  return row.summary&&row.summary!=='Feature edit'?row.summary:'Chỉnh sửa dữ liệu';
}
const date=(value:string)=>new Date(value).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'medium'});

function Operation({op,layer}:{op:ChangeOperation;layer:GisLayer}){
  const ids=[...new Set([...Object.keys(op.before??{}),...Object.keys(op.after??{})])];
  const get=(record:ChangeOperation['before'],id:string)=>record&&Object.hasOwn(record,id)?record[id]:undefined;
  const fields=ids.filter(id=>JSON.stringify(get(op.before,id))!==JSON.stringify(get(op.after,id)));
  const moved=JSON.stringify(op.beforeGeometry)!==JSON.stringify(op.afterGeometry);
  return <article>
    <strong>{verb[op.kind]} đối tượng</strong> <code>{op.feature}</code>
    {!!fields.length&&<table>
      <thead><tr><th>Thuộc tính</th><th>Trước</th><th>Sau</th></tr></thead>
      <tbody>{fields.map(id=><tr key={id}>
        <td>{layer.fields.find(f=>f.id===id)?.name??id}</td>
        <td>{show(get(op.before,id))}</td><td>{show(get(op.after,id))}</td>
      </tr>)}</tbody>
    </table>}
    {moved&&<details><summary>Hình học · EPSG:{layer.nativeCrs}</summary>
      <small>Trước</small><pre>{show(op.beforeGeometry)}</pre>
      <small>Sau</small><pre>{show(op.afterGeometry)}</pre></details>}
  </article>;
}

export function EditHistory(){
  const m=useGis();
  const [open,toggle]=useState(false);
  const layer=m.layer;
  const action={id:'edit.history',title:'Lịch sử chỉnh sửa lớp',run:()=>toggle(true),
    off:!layer?.meta.readable||m.busy||m.loading||m.doc.working||!!m.doc.pending};
  const hotkey=useMapCommands('gis.history',[action])?.[action.id];
  if(!layer?.meta.readable)return null;
  return <>
    <button type="button" className="ovg-log-trigger" aria-label={action.title} data-command={'gis:'+action.id}
      title={'Lịch sử chỉnh sửa · '+layer.meta.name+(hotkey?' · '+hotkey:'')} disabled={action.off}
      onClick={action.run}><IconHistory/>Lịch sử</button>
    {open&&createPortal(<Journal key={layer.meta.id} layer={layer.meta} close={()=>toggle(false)}/>,document.body)}
  </>;
}

function Journal({layer,close}:{layer:GisLayer;close:()=>void}){
  const {gis,refresh,expire,choose,doc,busy}=useGis();
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useId(),task=useRef<AbortController|null>(null);
  const [rows,list]=useState<LayerChange[]>([]);
  const [selected,select]=useState('');
  const [entry,detail]=useState<LayerChange>();
  const [waiting,wait]=useState(false);
  const [error,warn]=useState('');
  const [confirm,ask]=useState(false);
  const [pending,retain]=useState('');
  const [stale,conflict]=useState(false);
  const head=rows[0];
  const mismatch=stale||!!head&&head.result!==layer.contentRevision;
  const table=head&&isTableChange(head);
  const editable=layer.editable&&doc.allowed&&!busy&&!mismatch&&(!table||layer.canAttributes);
  const redo=head&&reversalMode(head)==='REDO';
  const action=redo?'Làm lại':'Hoàn tác';
  function sync(){
    close();choose(null);refresh();
  }
  async function run(work:(signal:AbortSignal)=>Promise<void>){
    if(task.current)return;
    const controller=new AbortController();
    task.current=controller;wait(true);warn('');
    try{await work(controller.signal);}
    catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){close();expire();return;}
      if(e instanceof GisError&&e.status===403){list([]);detail(undefined);retain('');ask(false);}
      warn(describe(e));
    }finally{
      if(!controller.signal.aborted){wait(false);task.current=null;}
    }
  }
  async function preview(row:LayerChange,signal:AbortSignal){
    select(row.id);detail(undefined);ask(false);
    const full=await gis.changeDetails(layer,row,signal);
    signal.throwIfAborted();
    detail(full);
  }
  function load(){
    void run(async signal=>{
      list([]);detail(undefined);select('');ask(false);
      const result=await gis.editHistory(layer,signal);
      signal.throwIfAborted();list(result);
      if(result.length)await preview(result[0],signal);
    });
  }
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();load();
    return ()=>{task.current?.abort();task.current=null;el.close();};
  },[]);
  function reverse(){
    if(!editable||entry?.id!==head?.id||!head||!confirm)return;
    const operation=pending||crypto.randomUUID();
    void run(async signal=>{
      retain(operation);
      try{
        await gis.reverse(layer,head,operation,signal);
        signal.throwIfAborted();sync();
      }catch(e){
        if(signal.aborted)return;
        if(e instanceof GisError&&e.status>=400&&e.status<500&&e.status!==408){
          retain('');ask(false);
          if(e.status===409)conflict(true);
        }
        throw e;
      }
    });
  }
  function verify(){
    void run(async signal=>{
      const current=await gis.editHistory(layer,signal);
      signal.throwIfAborted();
      if(current.some(row=>isReversal(row,head,pending))){sync();return;}
      if(current[0]?.id!==head.id){retain('');conflict(true);ask(false);return;}
      warn('Chưa tìm thấy lần ghi này. Có thể gửi lại cùng mã thao tác.');
    });
  }
  const leave=()=>{if(pending)sync();else close();};
  return <dialog ref={dialog} className="ovg-journal" aria-labelledby={title} onCancel={e=>{e.preventDefault();if(!waiting||!pending)leave();}}>
    <header>
      <IconHistory/><h2 id={title}>Lịch sử chỉnh sửa · {layer.name}</h2>
      <button type="button" aria-label="Làm mới lịch sử" disabled={waiting||!!pending} onClick={load}><IconRefresh/></button>
      <button type="button" aria-label="Đóng lịch sử" disabled={waiting&&!!pending} onClick={leave}><IconClose/></button>
    </header>
    <div className="ovg-log-body">
      <div className="ovg-log-list" aria-label="Các lần chỉnh sửa">
        {rows.map((row,i)=><button type="button" key={row.id} disabled={waiting||!!pending}
          aria-pressed={selected===row.id} onClick={()=>void run(signal=>preview(row,signal))}>
          <strong>{summary(row)}{i===0&&<small>Mới nhất</small>}</strong>
          <span>{row.actor}</span><time dateTime={row.when}>{date(row.when)}</time>
        </button>)}
        {rows.length===200&&<small>Hiện 200 lần chỉnh sửa gần nhất.</small>}
      </div>
      <section key={selected} aria-label="Chi tiết chỉnh sửa">
        {entry?<><h3>{summary(entry)}</h3><p>{entry.actor} · {date(entry.when)} · {entry.count} thao tác</p>
          {entry.operations.map(op=><Operation key={op.feature} op={op} layer={layer}/>)}</>:
          !waiting&&!error&&<p>Lớp chưa có lịch sử chỉnh sửa.</p>}
      </section>
    </div>
    {error&&<p role="alert">{error}</p>}
    <footer>
      {waiting?<span role="status">{pending?'Đang ghi thay đổi…':'Đang đọc lịch sử…'}</span>:
        mismatch?<><span>Phiên bản lớp đã thay đổi. Tải lại để đối chiếu.</span><button onClick={sync}>Tải lại lớp</button></>:
        pending?<><span>Chưa xác nhận được kết quả.</span><button onClick={verify}>Kiểm tra kết quả</button>
          <button onClick={reverse}>Gửi lại cùng mã</button></>:
        confirm&&entry&&editable?<><span>{action} {entry.count} thao tác của {entry.actor}? {table?'Ghi lại thuộc tính bằng giao dịch mới, giữ nguyên hình học.':'Thay đổi áp dụng cho cả dự án.'}</span>
          <button onClick={()=>ask(false)}>Hủy</button>
          <button className="ovg-confirm" onClick={reverse}>Xác nhận {action.toLowerCase()}</button></>:
        <><span>{!editable?'Chỉ xem lịch sử':entry&&entry.id!==head?.id?'Chỉ có thể đảo lần chỉnh sửa mới nhất.':'Mỗi lần thay đổi đều được ghi vào lịch sử.'}</span>
          {editable&&entry&&entry.id===head?.id&&<button onClick={()=>ask(true)}>{redo?<IconRedo/>:<IconUndo/>}{action}</button>}</>}
    </footer>
  </dialog>;
}
