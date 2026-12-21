import {lanes,combineParts} from './overlayPool';
import {reserve} from '../perf';
import {useRef,useState,useEffect} from 'react';
import {useGis} from './projectModel';
import {operations,pages,verifyLayers,type Output} from './overlayPages';
import {columns} from './overlayFields';
import {saveOverlay} from './overlaySave';
import type {GisLayer} from './api';

const polygon=(l:GisLayer)=>['Polygon','MultiPolygon'].includes(l.geometryType);
export function OverlayPanel(){
  const m=useGis();
  const [receipt,setReceipt]=useState({scope:'',text:''});
  const scope=m.reviewKey??'';
  const layers=m.layers.map(l=>l.meta).filter(l=>l.readable&&l.processable&&l.canExport&&/^(Multi)?(Point|LineString|Polygon)$/.test(l.geometryType));
  const signature=JSON.stringify([m.scope.organizationId,m.scope.projectId,m.delta.batch?.source,
    layers.map(l=>[l.id,l.sourceId,l.contentRevision,l.schemaRevision,l.featureCount])]);
  if(!m.doc.allowed||layers.length<2||!layers.some(polygon))
    return <section>Cần quyền xử lý dự án và quyền đọc, xuất hai lớp khác nhau, trong đó có một lớp vùng.</section>;
  return <>
    {receipt.scope===scope&&receipt.text&&<strong role="status">{receipt.text}</strong>}
    <Inputs key={signature} layers={layers} confirmSave={text=>setReceipt({scope,text})}/>
  </>;
}
function Inputs({layers,confirmSave}:{layers:GisLayer[];confirmSave:(s:string)=>void}){
  const m=useGis();
  const [op,choose]=useState(0),[first,setFirst]=useState(m.layer?.meta.id),[second,setSecond]=useState('');
  const [progress,report]=useState(''),[error,warn]=useState(''),[result,save]=useState<Output>();
  const [keep,setKeep]=useState(true),[name,rename]=useState(''),[writing,setWriting]=useState(false);
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const left=layers.filter(l=>(op<3||polygon(l))&&layers.some(other=>polygon(other)&&other.id!==l.id));
  const a=left.find(l=>l.id===first)??left[0];
  const right=layers.filter(l=>polygon(l)&&l.id!==a?.id);
  const b=right.find(l=>l.id===second)??right[0];
  if(!a||!b)return <section>Phép này cần hai lớp vùng. <button onClick={()=>choose(0)}>Quay lại phép cắt</button></section>;
  const pending=[a,b].some(l=>l.sourceId===m.delta.batch?.source);
  const reset=()=>{save(undefined);warn('');confirmSave('')};
  async function persist(){
    if(!result||task.current||pending||m.doc.dirty||m.busy)return;
    const c=new AbortController();
    task.current=c;setWriting(true);warn('');report('Chuẩn bị lưu…');
    try{
      const saved=await saveOverlay({client:m.gis,scope:m.scope,layers:[a,b],blob:result.blob,
        columns:keep?columns([a,b],op):[],name,key:m.reviewKey??'',signal:c.signal,storage:sessionStorage,report});
      c.signal.throwIfAborted();
      confirmSave('Đã lưu '+saved.name+' · '+saved.count+' đối tượng vào PostGIS.');
      m.refresh();
    }catch(e){warn(e instanceof Error?e.message:'Không thể lưu lớp.')}
    finally{task.current=null;setWriting(false);report('')}
  }
  function cancel(){if(writing){task.current?.abort();return}
    task.current?.abort();task.current=null;report('');warn('Đã hủy.')}
  async function run(download=false){
    if(task.current||pending)return;
    const c=new AbortController(),signal=c.signal;
    task.current=c;report('Đang kiểm tra quyền và phiên bản…');warn('');
    const workers:Worker[]=[];
    const requested=lanes(op,keep,a.geometryType,a.featureCount??0,b.featureCount??0,4,(navigator as Navigator & {deviceMemory?:number}).deviceMemory??4);
    const lease=reserve('overlay',requested);
    try{
      if(download&&result){
        await verifyLayers(m.gis,m.scope,[a,b],signal);
        signal.throwIfAborted();
        const link=document.createElement('a');
        link.href=URL.createObjectURL(result.blob);
        link.download=['clip','intersection','difference','union','symmetric-difference'][op]+'.geojson';
        link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        return;
      }
      reset();
      for(let i=0;i<lease.threads;i++)workers.push(new Worker(new URL('./overlay.worker.ts',import.meta.url),{type:'module'}));
      let vertices=0,bytes=0,offset=0;
      const request=(w:Worker,message:unknown)=>new Promise<Output>((resolve,reject)=>{
        signal.throwIfAborted();
        const timer=setTimeout(()=>fail('Quá thời gian xử lý. Dùng PostGIS cho lớp này.'),180000);
        const aborted=()=>fail('Đã hủy.');
        const clear=()=>{clearTimeout(timer);signal.removeEventListener('abort',aborted)};
        function fail(text:string){clear();reject(Error(text))}
        signal.addEventListener('abort',aborted,{once:true});
        w.onerror=w.onmessageerror=()=>fail('Không chạy được WASM trên thiết bị này.');
        w.onmessage=({data})=>{
          if(data.progress){report(data.progress);return}
          if(data.error){fail(data.error);return}
          if(data.ack){
            vertices+=data.vertices;bytes+=data.bytes;
            if(vertices>1200000||bytes>64*1024*1024){fail('Vượt ngân sách dữ liệu. Dùng PostGIS.');return}
          }
          clear();resolve(data.result);
        };
        w.postMessage(message);
      });
      const span=Math.ceil((a.featureCount||1)/workers.length);
      const empty=await pages(m.gis,m.scope,[a,b],signal,async(side,rows,attributes)=>{
        const payload={side,rows,attributes:keep?attributes:undefined,measure:workers.length>1};
        if(side===1){
          await Promise.all(workers.map((w,i)=>request(w,{...payload,measure:payload.measure&&i===0})));
        }else{
          const index=Math.min(workers.length-1,Math.floor(offset/span));
          offset+=rows.length;
          await request(workers[index],payload);
        }
      },report);
      report('Đang lập chỉ mục và chồng lớp…');
      const output=combineParts(await Promise.all(workers.map(w=>request(w,{op,fields:keep?columns([a,b],op):undefined}))));
      await verifyLayers(m.gis,m.scope,[a,b],signal);
      signal.throwIfAborted();
      save({...output,empty});
    }catch(e){if(!signal.aborted){save(undefined);warn(e instanceof Error?e.message:'Không xử lý được dữ liệu.')}}
    finally{lease.release();workers.forEach(w=>w.terminate());if(task.current===c){task.current=null;report('')}}
  }
  const option=(l:GisLayer)=><option key={l.id} value={l.id}>{l.name} · {l.featureCount??'?'} bản ghi</option>;
  return <section aria-label="Chồng lớp lớn" style={{display:'grid',gap:12}}>
    <fieldset disabled={!!progress} style={{display:'grid',gap:10,border:0,padding:0,minWidth:0}}>
      <label>Phép chồng lớp <select name="overlayOp" value={op} onChange={e=>{reset();choose(+e.target.value)}}>
        {operations.map((name,i)=><option key={name} value={i} disabled={i>=3&&layers.filter(polygon).length<2}>{name}</option>)}</select></label>
      <label>Lớp A <select name="overlayA" value={a.id} onChange={e=>{reset();setFirst(e.target.value)}}>{left.map(option)}</select></label>
      <label>Lớp B · vùng <select name="overlayB" value={b.id} onChange={e=>{reset();setSecond(e.target.value)}}>{right.map(option)}</select></label>
      {polygon(a)&&<button onClick={()=>{reset();setFirst(b.id);setSecond(a.id)}}>Đảo A và B</button>}
      <label><input type="checkbox" checked={keep} onChange={e=>{reset();setKeep(e.target.checked)}}/> Giữ thuộc tính</label>
    </fieldset>
    <small>{!keep?'Chỉ lấy hình học theo diện phủ.':op===0||op===2?'Giữ mã và thuộc tính lớp A (a_).':
      'Các cột có tiền tố a_ và b_. Phần giao giữ từng cặp nguồn, phần riêng để trống phía còn lại.'}</small>
    {keep&&polygon(a)&&<small>Nếu các vùng cùng lớp chồng nhau, tổng diện tích có thể tính trùng.</small>}
    <small>Tối đa 200.000 bản ghi và 1,2 triệu đỉnh cho cả hai lớp, 20.000 đỉnh mỗi hình. Kết quả tối đa 64 MiB.</small>
    {pending&&<div role="alert">Hãy đồng bộ thay đổi của lớp trước khi chồng lớp.</div>}
    {error&&<div role="alert">{error}</div>}
    <output role="status">{progress||(result&&((result.count?result.count+' hình kết quả':'Kết quả rỗng')+' · '+result.empty+' bản ghi không có hình'))}</output>
    <div className="ovg-create-actions">
      {!progress&&!!result?.count&&<button onClick={()=>run(true)}>Tải GeoJSON</button>}
      {progress?<button onClick={cancel}>{writing?'Dừng lưu':'Hủy chồng lớp'}</button>:<button disabled={pending} onClick={()=>run()}>Chạy chồng lớp</button>}
    </div>
    {!!result?.count&&<fieldset disabled={!!progress||pending||m.doc.dirty||m.busy}>
      <label>Tên lớp mới <input value={name} maxLength={120} onChange={e=>rename(e.target.value)}/></label>
      <p>Hình nhiều phần sẽ tách thành nhiều dòng trong lớp WGS84. Nếu bị ngắt, chạy lại cùng dữ liệu và tên lớp trong tab này để tiếp tục.</p>
      {m.doc.dirty&&<p>Hãy lưu bản đồ trước.</p>}
      <button disabled={!name.trim()} onClick={persist}>Lưu lớp mới vào PostGIS</button>
    </fieldset>}
  </section>;
}
