import {useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconClose,IconEdit} from '@arco-design/web-react/icon';
import {useGis} from './projectModel';
import {GisError,type GisLayer} from './api';
import {formatAttribute,type Result} from './attributeQuery';
import {checkForm} from './layerProfiles';
import {columns,delimited,planEdit,readAll,type Column,type DraftRow,type Item} from './tablePlan';
import {compile,summarize} from './fieldMath';
import {FieldCalculator} from './FieldCalculator';

type Virtual={title:string;value:(row:Item)=>string};
type Task={kind:'columns'|'summary'|'virtual'|'edit'|'copy';single?:Item};
type State={layout:Column[];save:(next:Column[])=>void;virtual?:Virtual;show:(v?:Virtual)=>void};
const names={columns:'Cột hiển thị',summary:'Thống kê',virtual:'Trường ảo',edit:'Sửa thuộc tính',copy:'Sao chép và xuất'};
function personal(key:string|undefined,layer:GisLayer){
  try{return columns(key?localStorage.getItem(key):null,layer.fields)}
  catch{return columns(null,layer.fields)}
}

export function useTableTools(page:Result|undefined,selected:Set<string>,locked:boolean){
  const m=useGis(),row=m.layer!,layer=row.meta;
  const pref=m.reviewKey&&m.reviewKey+':columns:'+layer.id+':'+layer.schemaRevision;
  const [layout,change]=useState(()=>personal(pref,layer));
  const [virtual,show]=useState<Virtual>();
  const [task,dialog]=useState<Task>();
  const available=layer.canAttributes&&m.doc.allowed&&!m.prefs.get(layer.id)?.locked;
  const writable=available&&!row.pending&&!m.doc.pending&&!m.doc.working&&!locked;
  const save=(next:Column[])=>{
    change(next);
    try{if(pref)localStorage.setItem(pref,JSON.stringify(next))}catch{/* ephemeral */}
  };
  const visible=layout.flatMap(c=>{
    const f=layer.fields.find(x=>x.id===c.id);
    return f&&!c.hidden?[{...f,width:c.width}]:[];
  });
  const selection=[...selected];
  const control=(kind:Task['kind'],label:string,disabled=false)=>
    <button type="button" disabled={locked||disabled} onClick={()=>dialog({kind})}>{label}</button>;
  const edit=(item:Item)=>available&&<button type="button" aria-label={'Sửa dòng '+item.id}
    onClick={()=>dialog({kind:'edit',single:item})} disabled={!writable}><IconEdit/></button>;
  const actions=<>
    {control('columns','Cột')}
    {control('summary','Thống kê')}
    {control('virtual','Trường ảo')}
    {available&&control('edit','Sửa đã chọn',!writable||!selected.size)}
    {layer.canExport&&control('copy','Sao chép / xuất',!selected.size)}
    <FieldCalculator selected={selection} listed={page?.rows.map(r=>r.id)}/>
    {task&&page&&createPortal(<Tools key={JSON.stringify([task.kind,selection,layer.id,page.fingerprint,page.offset])}
      {...{layout,save,virtual,show,task,page,selected,writable}} close={()=>dialog(undefined)}/>,document.body)}
  </>;
  return {visible,actions,virtual,edit};
}

type Preview={changes:DraftRow[];operation:string;field:string};
function Tools({layout,save,virtual,show,task,page,selected,writable,close}:State&{
  task:Task;page:Result;selected:Set<string>;writable:boolean;close:()=>void;
}){
  const m=useGis(),row=m.layer!,layer=row.meta;
  const {kind,single}=task;
  const dialog=useRef<HTMLDialogElement>(null),request=useRef<AbortController|null>(null);
  const [draft,configure]=useState(layout);
  const [field,setField]=useState(kind==='edit'?layer.fields[0]?.id??'':'');
  const target=layer.fields.find(f=>f.id===field);
  const [mode,setMode]=useState<'value'|'paste'|'null'>('value');
  const [value,setValue]=useState(single?String(single.properties[field]??''):'');
  const [title,name]=useState(virtual?.title??'');
  const [formula,write]=useState('');
  const [scope,choose]=useState<'page'|'selected'|'all'>('page');
  const [result,report]=useState<ReturnType<typeof summarize>[number]>();
  const [error,warn]=useState(''),[progress,loading]=useState('');
  const [preview,setPreview]=useState<Preview>();
  const [uncertain,lost]=useState(false),[conflict,stale]=useState(false);
  const frozen=!!progress||uncertain||conflict;
  const selectedRows=row.features.filter(r=>selected.has(r.id));
  const items=single?[single]:selectedRows;
  const count=items.length;
  function leave(){
    if(progress&&kind==='edit')return;
    if(uncertain||conflict)m.refresh();
    close();
  }
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{request.current?.abort();el.close()};
  },[]);
  useLayoutEffect(()=>{
    if(kind!=='edit'||(!progress&&!uncertain))return;
    const block=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
    window.addEventListener('beforeunload',block);
    return ()=>window.removeEventListener('beforeunload',block);
  },[kind,progress,uncertain]);

  function reset(){setPreview(undefined);warn('');report(undefined)}
  function update(i:number,patch:Partial<Column>){
    configure(draft.map((c,j)=>i===j?{...c,...patch}:c));
  }
  function move(i:number,delta:number){
    const list=[...draft];
    list.splice(i+delta,0,...list.splice(i,1));configure(list);
  }
  function plan(){
    reset();
    try{
      if(!single&&selected.size!==count)throw Error('Tập chọn chưa đủ dữ liệu gốc.');
      const changes=planEdit(layer,items,field,value,mode);
      for(const change of changes)checkForm(m.layer!,change.properties,new Set([field]));
      setPreview({changes,operation:crypto.randomUUID(),field});
    }catch(e){warn(e instanceof Error?e.message:'Không thể lập bản xem trước.')}
  }
  function addVirtual(){
    try{
      const label=title.trim();
      if(!label||layer.fields.some(f=>[f.id,f.name].includes(label)))throw Error('Đặt tên riêng cho trường ảo.');
      const fn=compile(formula);
      for(const token of formula.matchAll(/\[([^\]]+)\]/g))
        if(!layer.fields.some(f=>f.id===token[1]))throw Error('Không có trường '+token[1]);
      const value=(item:Item)=>{try{return fn(item,8)}catch{return 'NULL'}};
      if(!page.rows.some(r=>value(r)!=='NULL'))throw Error('Không tính được dòng nào trên trang này.');
      show({title:label,value});close();
    }catch(e){warn(e instanceof Error?e.message:'Công thức không hợp lệ.')}
  }
  async function run(job:'write'|'verify'|'summary'|'copy'|'csv'){
    if(request.current||conflict||m.busy||uncertain&&job!=='verify')return;
    if(job==='write'&&(!preview||!writable||preview.field!==field))return;
    const c=new AbortController(),signal=c.signal;
    request.current=c;loading('Đang kiểm tra…');warn('');report(undefined);
    let sent=false;
    try{
      if(job==='verify'&&preview){
        const log=await m.gis.editHistory(layer,signal);
        signal.throwIfAborted();
        if(!log.some(r=>!r.reverts&&r.operation===preview.operation&&r.base===layer.contentRevision&&r.count===preview.changes.length))
          throw Error('Chưa tìm thấy giao dịch trong lịch sử. Tải lại lớp trước khi sửa tiếp.');
        close();m.refresh();return;
      }
      const live=await m.gis.resolveSource(m.scope,layer.id,signal);
      signal.throwIfAborted();
      if(live.sourceId!==layer.sourceId||live.contentRevision!==layer.contentRevision||live.schemaRevision!==layer.schemaRevision)
        throw new GisError(409,'Lớp đã thay đổi. Tải lại trước khi tiếp tục.');
      if(job==='write'&&preview){
        if(!live.canAttributes)throw new GisError(403,'Quyền sửa lớp đã thay đổi.');
        loading('Đang ghi giao dịch…');sent=true;
        await m.gis.updateAttributes(m.scope,layer,preview.changes,preview.operation,signal);
        signal.throwIfAborted();close();m.refresh();
      }else if(job==='summary'){
        if(scope==='selected'&&selected.size!==selectedRows.length)throw Error('Thiếu dữ liệu trong tập chọn.');
        const data=scope==='page'?page.rows:scope==='selected'?selectedRows:
          await readAll(m.gis,m.scope,layer,signal,(n,total)=>loading('Đã đọc '+n+' / '+total));
        signal.throwIfAborted();
        report(summarize(data,field,'')[0]??{name:'Tất cả',count:0,missing:0,sum:'',min:'',max:'',mean:''});
      }else if(job==='copy'||job==='csv'){
        if(!live.canExport||!layer.canExport||selected.size!==selectedRows.length)throw Error('Không thể xuất tập chọn.');
        const text=delimited(live,layout,selectedRows,job==='csv');
        if(job==='copy')await navigator.clipboard.writeText(text);
        else{
          const url=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/csv;charset=utf-8'}));
          const link=document.createElement('a');link.href=url;link.download='lua-chon.csv';link.click();
          setTimeout(()=>URL.revokeObjectURL(url),30000);
        }
        if(!signal.aborted)close();
      }
    }catch(e){
      if(signal.aborted)return;
      if(e instanceof GisError){
        if(e.status===401){m.expire();return}
        if(e.status===403||e.status===404){m.revokeWindow(layer.id);return}
        if(e.status===409)stale(true);
      }
      if(sent&&(!(e instanceof GisError)||!e.status||e.status===408||e.status>=500)){
        lost(true);warn('Chưa nhận được biên nhận. Kiểm tra lịch sử trước khi tiếp tục.');
      }else warn(e instanceof Error?e.message:'Không thể xử lý bảng.');
    }finally{if(!signal.aborted){request.current=null;loading('')}}
  }
  return <dialog className="ovg-journal ovg-calculator ovg-sheet" ref={dialog} aria-label={names[kind]}
    onCancel={e=>{e.preventDefault();leave()}}>
    <header><h2>{names[kind]} · {layer.name}</h2><button aria-label="Đóng" disabled={!!progress&&kind==='edit'} onClick={leave}><IconClose/></button></header>
    <div className="ovg-calc-body">
      {kind==='columns'&&draft.map((col,i)=>{
        const f=layer.fields.find(x=>x.id===col.id)!;
        return <div className="ovg-col" key={col.id}>
          <label><input type="checkbox" checked={!col.hidden} onChange={e=>update(i,{hidden:!e.target.checked})}/>{f.name}</label>
          <input aria-label={'Độ rộng '+f.name} type="number" min={70} max={600} value={col.width} onChange={e=>update(i,{width:Number(e.target.value)})}/>
          <button disabled={!i} aria-label={'Đưa lên '+f.name} onClick={()=>move(i,-1)}>↑</button>
          <button disabled={i+1===draft.length} aria-label={'Đưa xuống '+f.name} onClick={()=>move(i,1)}>↓</button>
        </div>;
      })}
      {kind==='edit'&&<>
        <p>{single?'Mã '+single.id:count+' đối tượng đã chọn'} · Chỉ cập nhật trường đã chọn.</p>
        <fieldset disabled={frozen}>
          <label>Trường cần sửa<select value={field} onChange={e=>{
            reset();setMode('value');setField(e.target.value);
            setValue(single?String(single.properties[e.target.value]??''):'');
          }}>{layer.fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label>Cách nhập<select value={mode} onChange={e=>{reset();setMode(e.target.value as typeof mode);setValue('')}}>
            <option value="value">Một giá trị</option>
            <option value="paste">Dán hai cột theo mã</option>
            {target?.nullable&&<option value="null">Đặt thành NULL</option>}
          </select></label>
          {mode!=='null'&&<label className="ovg-expression">{mode==='paste'?'Mã và giá trị, cách nhau bằng Tab':'Giá trị mới'}
            {target?.type==='boolean'&&mode==='value'?<select value={value} onChange={e=>{reset();setValue(e.target.value)}}>
              <option value="" disabled>Chọn…</option><option value="true">Có</option><option value="false">Không</option>
            </select>:<textarea maxLength={mode==='paste'?8388608:4096} rows={mode==='paste'?5:2}
              value={value} onChange={e=>{reset();setValue(e.target.value)}}/>}
          </label>}
        </fieldset>
        {preview&&<>
          <table><thead><tr><th>Mã</th><th>Trước</th><th>Sau</th></tr></thead><tbody>
            {preview.changes.slice(0,50).map(c=><tr key={c.id}><td>{c.id}</td><td>{formatAttribute(c.before)}</td><td>{formatAttribute(c.after)}</td></tr>)}
          </tbody></table>
          {preview.changes.length>50&&<small>Hiển thị 50 trong {preview.changes.length} thay đổi.</small>}
          {uncertain&&<p>Mã giao dịch {preview.operation}</p>}
        </>}
      </>}
      {kind==='summary'&&<>
        <fieldset disabled={!!progress}>
          <label>Phạm vi<select value={scope} onChange={e=>{reset();choose(e.target.value as typeof scope)}}>
            <option value="page">Trang này ({page.rows.length})</option>
            <option value="selected" disabled={!selected.size}>Tập chọn ({selected.size})</option>
            <option value="all">Toàn lớp, bỏ qua bộ lọc</option>
          </select></label>
          <label>Trường thống kê<select value={field} onChange={e=>{reset();setField(e.target.value)}}>
            <option value="">Đếm đối tượng</option>
            {layer.fields.filter(f=>['integer','decimal'].includes(f.type)).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
          </select></label>
        </fieldset>
        {result&&<table><tbody>{Object.entries({'Số dòng':result.count,...(field?{'Thiếu':result.missing,'Tổng':result.sum,'Nhỏ nhất':result.min,
          'Lớn nhất':result.max,'Trung bình':result.mean}:{})}).map(([name,val])=><tr key={name}><th>{name}</th><td>{val===''?'—':val}</td></tr>)}</tbody></table>}
      </>}
      {kind==='virtual'&&<>
        <p>Cột tính tạm trong bảng này. Không thay đổi cấu trúc lớp trên máy chủ.</p>
        <label>Tên trường ảo<input maxLength={64} value={title} onChange={e=>{warn('');name(e.target.value)}}/></label>
        <label>Biểu thức số<textarea value={formula} maxLength={512} placeholder="[diện_tích] / 10000" onChange={e=>{warn('');write(e.target.value)}}/></label>
        <div className="ovg-insert">{layer.fields.map(f=><button key={f.id} onClick={()=>write(v=>v+'['+f.id+']')}>{f.name}</button>)}</div>
        <small>Dùng + − × (*) và ÷ (/). Dòng không tính được hiện NULL.</small>
      </>}
      {kind==='copy'&&<p>Xuất {count} dòng đã chọn với mã đối tượng và {layout.filter(c=>!c.hidden).length} cột dữ liệu đang hiện.</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <footer>
      <span role="status">{progress}</span>
      {kind==='columns'&&<>
        <button onClick={()=>configure(columns(null,layer.fields))}>Đặt lại</button>
        <button className="ovg-confirm" onClick={()=>{save(columns(JSON.stringify(draft),layer.fields));close()}}>Áp dụng</button>
      </>}
      {kind==='summary'&&<button className="ovg-confirm" disabled={frozen} onClick={()=>void run('summary')}>Tính thống kê</button>}
      {kind==='copy'&&<>
        <button disabled={frozen} onClick={()=>void run('copy')}>Sao chép bảng</button>
        <button className="ovg-confirm" disabled={frozen} onClick={()=>void run('csv')}>Tải CSV</button>
      </>}
      {kind==='virtual'&&<>
        {virtual&&<button onClick={()=>{show(undefined);close()}}>Bỏ trường ảo</button>}
        <button className="ovg-confirm" onClick={addVirtual}>Hiện cột</button>
      </>}
      {conflict?<button onClick={leave}>Tải lại lớp</button>:kind==='edit'&&(uncertain?
        <button disabled={!!progress} onClick={()=>void run('verify')}>Kiểm tra lịch sử</button>:
        <>
          <button disabled={!writable||frozen} onClick={plan}>Xem trước</button>
          {preview&&<button className="ovg-confirm" disabled={!writable||frozen} onClick={()=>void run('write')}>Ghi {preview.changes.length} thay đổi</button>}
        </>)}
    </footer>
  </dialog>;
}
