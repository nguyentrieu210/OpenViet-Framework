import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconClose} from '@arco-design/web-react/icon';
import {GisError,type CalculationInput,type FieldPreview,type GisLayer} from './api';
import {useGis} from './projectModel';
import {describe} from './useProject';
import {ExpressionInput} from './ExpressionInput';
import './fieldCalculator.css';

const show=(v:unknown)=>v===null?'Trống':v===''?'“”':typeof v==='object'?JSON.stringify(v):String(v);
const count=(n:number)=>n.toLocaleString('vi-VN');
type Scope='chosen'|'listed'|'all';
type Receipt={input:CalculationInput;value:FieldPreview};
export function FieldCalculator({selected,listed}:{selected:string[];listed?:string[]}){
  const m=useGis(),row=m.layer;
  const [open,toggle]=useState(false);
  const [notice,notify]=useState('');
  if(!row?.meta.canAttributes||!m.doc.allowed||!row.meta.fields.length)return null;
  return <>
    {notice&&<span role="status">{notice}</span>}
    <button type="button" className="ovg-calc-start" disabled={m.busy||row.pending||m.loading||m.doc.working||!!m.doc.pending}
      onClick={()=>{notify('');toggle(true);}}><i aria-hidden="true">ƒx</i>Tính trường</button>
    {open&&createPortal(<Editor layer={row.meta} selected={selected} listed={listed??m.rows.map(f=>f.id)} page={!!listed}
      close={()=>toggle(false)} done={notify}/>,document.body)}
  </>;
}

function Editor({layer,selected,listed,page,close,done}:{page:boolean;layer:GisLayer;selected:string[];listed:string[];close:()=>void;done:(s:string)=>void}){
  const {gis,refresh,choose,expire,filter}=useGis();
  const dialog=useRef<HTMLDialogElement>(null);
  const request=useRef<AbortController|null>(null);
  const title=useId();
  const [scope,setScope]=useState<Scope>(selected.length?'chosen':'listed');
  const [field,setField]=useState(layer.fields.length===1?layer.fields[0].id:'');
  const [expression,setExpression]=useState('');
  const [preview,setPreview]=useState<Receipt>();
  const [error,warn]=useState('');
  const [busy,wait]=useState('');
  const [uncertain,verify]=useState(false);
  const [conflict,stale]=useState(false);
  const listedIds=new Set(listed);
  const ids=scope==='all'?null:scope==='chosen'?selected:listed;
  const invalid=ids!==null&&(!ids.length||ids.length>20000);
  const locked=!!busy||uncertain||conflict;
  const sameIds=preview&&(ids===null?preview.input.ids===null:
    preview.input.ids?.length===ids.length&&ids.every((id,i)=>preview.input.ids?.[i]===id));
  const result=sameIds?preview?.value:undefined;
  const writable=result&&result.changed>0&&!result.failed;
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{request.current?.abort();el.close();};
  },[]);
  useEffect(()=>{
    if(!busy&&!uncertain)return;
    const leave=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',leave);
    return ()=>window.removeEventListener('beforeunload',leave);
  },[busy,uncertain]);
  function sync(changed?:number){
    close();choose(null);refresh();
    if(changed!==undefined)done('Đã cập nhật '+count(changed)+' đối tượng');
  }
  function leave(){
    if(!busy){if(uncertain||conflict)sync();else close();}
  }
  function reset(){
    setPreview(undefined);warn('');
  }
  async function run(mode:'preview'|'apply'|'verify'){
    if(request.current||conflict||invalid||!field||!expression.trim())return;
    if(mode==='apply'&&(!preview||!sameIds||!writable||uncertain))return;
    if(mode==='verify'&&(!preview||!uncertain))return;
    const task=new AbortController();
    request.current=task;
    wait(mode==='preview'?'Đang tính thử…':mode==='verify'?'Đang kiểm tra…':'Đang ghi vào PostGIS…');
    warn('');
    try{
      if(mode==='verify'&&preview){
        const history=await gis.editHistory(layer,task.signal);
        task.signal.throwIfAborted();
        const found=history.find(c=>c.operation===preview.input.operation&&c.base===layer.contentRevision&&!c.reverts);
        if(found){
          // The API commits all chunks in one transaction.
          sync();done('Đã xác nhận lần tính trường trong lịch sử');
        }else warn('Chưa thấy mã thao tác trong 200 lần chỉnh sửa gần nhất. Tải lại lớp để đối chiếu.');
        return;
      }
      const input=mode==='apply'?preview!.input:{ids,field,expression,operation:crypto.randomUUID()};
      const value=await gis.calculate(layer,input,mode==='preview',task.signal);
      task.signal.throwIfAborted();
      if(mode==='preview')setPreview({input,value});
      else sync(value.changed);
    }catch(e){
      if(task.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){close();expire();return;}
      if(e instanceof GisError&&e.status===403){reset();stale(true);verify(false);}
      else if(mode==='apply'&&(!(e instanceof GisError)||!e.status||e.status===408||e.status>=500)){
        verify(true);warn('Chưa nhận được biên nhận. Kiểm tra lịch sử trước khi tính lại.');return;
      }else if(mode==='apply'||mode==='preview'){
        setPreview(undefined);
        if(e instanceof GisError&&[404,409].includes(e.status))stale(true);
      }
      warn(describe(e));
    }finally{
      if(!task.signal.aborted){wait('');request.current=null;}
    }
  }
  return <dialog ref={dialog} className="ovg-journal ovg-calculator" aria-labelledby={title}
    onCancel={e=>{e.preventDefault();leave();}}>
    <header><i aria-hidden="true">ƒx</i><h2 id={title}>Tính trường · {layer.name}</h2>
      <button aria-label="Đóng tính trường" disabled={!!busy} onClick={leave}><IconClose/></button>
    </header>
    <div className="ovg-calc-body">
      <fieldset disabled={locked}>
        <label>Phạm vi<select value={scope} onChange={e=>{reset();setScope(e.target.value as Scope);}}>
          <option value="chosen" disabled={!selected.length}>Đã chọn trong lớp ({count(selected.length)})</option>
          <option value="listed">{page?'Trang truy vấn':filter.trim()?'Kết quả lọc đã tải':'Các dòng đã tải'} ({count(listed.length)})</option>
          <option value="all">Toàn lớp trên máy chủ</option>
        </select></label>
        <label>Trường nhận kết quả<select value={field} onChange={e=>{reset();setField(e.target.value);}}>
          <option value="">Chọn trường…</option>
          {layer.fields.map(f=><option key={f.id} value={f.id}>{f.name} · {f.type}</option>)}
        </select></label>
        {scope==='all'&&<strong>Áp dụng cả những dòng chưa tải và ngoài bộ lọc.</strong>}
        {scope==='chosen'&&filter.trim()&&selected.some(id=>!listedIds.has(id))&&<strong>Phạm vi gồm mọi dòng đã chọn trong lớp, kể cả dòng ngoài bộ lọc.</strong>}
        <ExpressionInput title="Biểu thức" layer={layer} expression={expression} spatial setExpression={s=>{reset();setExpression(s)}}/>
      </fieldset>
      {invalid&&<p role="alert">Cần từ 1 đến 20.000 đối tượng trong phạm vi.</p>}
      {result&&<section aria-label="Kết quả tính thử">
        <strong role="status">Đã xét {count(result.scanned)} · Thay đổi {count(result.changed)} · Lỗi {count(result.failed)}</strong>
        {result.errors.map(e=><p key={e.id}>{e.id} · {e.message}</p>)}
        {!!result.samples.length&&<table><thead><tr><th>Mã đối tượng</th><th>Trước</th><th>Sau</th></tr></thead>
          <tbody>{result.samples.map(r=><tr key={r.id}><td>{r.id}</td><td>{show(r.before)}</td><td>{show(r.after)}</td></tr>)}</tbody>
        </table>}
        {(result.changed>50||result.failed>50)&&<small>Hiển thị tối đa 50 dòng thay đổi và 50 lỗi.</small>}
      </section>}
    </div>
    {error&&<p role="alert">{error}</p>}
    <footer>
      <span>{busy|| (uncertain?'Chưa xác nhận kết quả':result?.failed?'Cần sửa hết lỗi trước khi ghi.':
        result&&result.changed>2000?'Ghi một giao dịch, lịch sử chia từng phần tối đa 2.000 dòng.':
        writable?'Ghi vào dữ liệu dùng chung của dự án.':'Tính thử trên PostGIS, tối đa 20.000 đối tượng.')}</span>
      {conflict||uncertain?<><button disabled={!!busy} onClick={()=>sync()}>Tải lại lớp</button>
        {uncertain&&<button disabled={!!busy} onClick={()=>void run('verify')}>Kiểm tra kết quả</button>}</>:
        <><button className={writable?'':'ovg-confirm'} disabled={locked||invalid||!field||!expression.trim()}
          onClick={()=>void run('preview')}>Xem trước</button>
          {writable&&<button className="ovg-confirm" disabled={locked} onClick={()=>void run('apply')}>Ghi {count(result.changed)} thay đổi</button>}</>}
    </footer>
  </dialog>;
}
