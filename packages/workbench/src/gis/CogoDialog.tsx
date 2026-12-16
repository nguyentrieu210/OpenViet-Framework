import {useLayoutEffect,useRef,useState} from 'react';
import {IconClose} from '@arco-design/web-react/icon';
import {useGis} from './projectModel';
import {GisError} from './api';
import {body,guidance,labels,readResult,type Operation,type Values} from './cogo';
import './projectImport.css';
import './cogo.css';

export default function CogoDialog({close}:{close:()=>void}){
  const {scope,gis,expire}=useGis();
  const dialog=useRef<HTMLDialogElement>(null),task=useRef<AbortController|null>(null);
  const [op,choose]=useState<Operation>('traverse');
  const [values,set]=useState<Values>({}),[lines,update]=useState<Values[]>([{}]);
  const [result,show]=useState<ReturnType<typeof readResult>>(),[busy,wait]=useState(false);
  const [error,warn]=useState('');
  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    node.querySelector('input')?.focus();
    return ()=>{task.current?.abort();node.close()};
  },[]);
  function invalidate(){
    task.current?.abort();task.current=null;
    wait(false);show(undefined);warn('');
  }
  async function run(){
    if(task.current)return;
    const ctl=new AbortController();
    task.current=ctl;wait(true);warn('');show(undefined);
    try{
      const data=body(op,values,lines);
      const response=await gis.cogo(scope,op,data,ctl.signal);
      if(!ctl.signal.aborted)show(readResult(op,response));
    }catch(e){
      if(ctl.signal.aborted)return;
      if(e instanceof GisError){
        if(e.status===401){close();expire();return}
        if(e.status===403){set({});update([{}]);warn('Không có quyền tính COGO trong dự án này.');return}
        if(e.status===422){warn('Kiểm tra tọa độ, độ dài và giới hạn kết quả.');return}
        if(!e.status){warn('Không kết nối được dịch vụ tính tọa độ.');return}
      }
      warn(e instanceof Error?e.message:'Chưa tính được tọa độ.');
    }finally{if(!ctl.signal.aborted){task.current=null;wait(false)}}
  }
  function field(key:string,label:string,index?:number){
    const row=index===undefined?values:lines[index];
    return <label>{label}<input type="text" inputMode="decimal" spellCheck={false}
      autoComplete="off" maxLength={36} value={row[key]??''} onChange={e=>{
        invalidate();
        const next={...row,[key]:e.target.value};
        if(index===undefined)set(next);
        else update(lines.map((v,i)=>index===i?next:v));
      }}/></label>;
  }
  const pair=(key:string,name:string,index?:number)=><>{field(key+'x',name+' · X',index)}{field(key+'y',name+' · Y',index)}</>;
  return <dialog ref={dialog} className="gis-panel ovg-transfer ovg-cogo" aria-label="Tính tọa độ COGO"
    onCancel={e=>{e.preventDefault();close()}}>
    <header><h2>Tính tọa độ COGO</h2><button onClick={close} aria-label="Đóng COGO"><IconClose/></button></header>
    <form onSubmit={e=>{e.preventDefault();void run()}}>
      <section>
        <div className="ovg-cogo-modes" role="group" aria-label="Phép tính">
          {(Object.keys(labels) as Operation[]).map(k=><button key={k} type="button" aria-pressed={k===op}
            onClick={()=>{if(op!==k){invalidate();choose(k)}}}>{labels[k]}</button>)}
        </div>
        <small>{guidance[op]}</small>
        <div className="ovg-transfer-grid">
          {op==='snap'?<>{pair('target','Điểm cần bắt')}{field('tolerance','Dung sai')}</>:
            <>{pair('a','A')}{op==='traverse'?<>{field('distance','Khoảng cách')}{field('angle','Phương vị (°)')}</>:
              <>{pair('b','B')}{op==='offset'?field('offset','Độ dịch'):<>{pair('c','C')}{pair('d','D')}</>}</>}</>}
        </div>
        {op==='snap'&&<>
          {lines.map((_,i)=><fieldset className="ovg-transfer-grid" key={i}>
            {pair('a','A'+(i+1),i)}{pair('b','B'+(i+1),i)}
            {lines.length>1&&<button type="button" onClick={()=>{invalidate();update(lines.filter((_,j)=>i!==j))}}>Bỏ đoạn {i+1}</button>}
          </fieldset>)}
          <button type="button" disabled={lines.length>=10000} onClick={()=>{invalidate();update([...lines,{}])}}>Thêm đoạn</button>
        </>}
        {error&&<p role="alert">{error}</p>}
        {result&&<output><strong>{result.message}</strong>
          {result.points.map(([label,[x,y]])=><span key={label}><b>{label}</b><span>X = {x}</span><span>Y = {y}</span></span>)}
        </output>}
      </section>
      <footer>
        <small>Tọa độ phẳng, cùng đơn vị đầu vào. Chỉ xem trước, không ghi vào lớp.</small>
        <button type="button" onClick={()=>{invalidate();set({});update([{}])}}>Đặt lại</button>
        <button type="submit" className="gis-primary" disabled={busy}>{busy?'Đang tính…':'Tính'}</button>
      </footer>
    </form>
  </dialog>;
}
