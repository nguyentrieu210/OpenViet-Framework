import {useRef,useState,useEffect} from 'react';
import {useGis} from './projectModel';
import {operations,pages,verifyLayers,type Output} from './overlayPages';
import type {GisLayer} from './api';

const polygon=(l:GisLayer)=>['Polygon','MultiPolygon'].includes(l.geometryType);
export function OverlayPanel(){
  const m=useGis();
  const layers=m.layers.map(l=>l.meta).filter(l=>l.readable&&l.processable&&l.canExport&&/^(Multi)?(Point|LineString|Polygon)$/.test(l.geometryType));
  const signature=JSON.stringify([m.scope.organizationId,m.scope.projectId,m.delta.batch?.source,
    layers.map(l=>[l.id,l.sourceId,l.contentRevision,l.schemaRevision,l.featureCount])]);
  if(!m.doc.allowed||layers.length<2||!layers.some(polygon))
    return <section>Cần quyền xử lý dự án và quyền đọc, xuất hai lớp khác nhau, trong đó có một lớp vùng.</section>;
  return <Inputs key={signature} layers={layers}/>;
}
function Inputs({layers}:{layers:GisLayer[]}){
  const m=useGis();
  const [op,choose]=useState(0),[first,setFirst]=useState(m.layer?.meta.id),[second,setSecond]=useState('');
  const [progress,report]=useState(''),[error,warn]=useState(''),[result,save]=useState<Output>();
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const left=layers.filter(l=>(op<3||polygon(l))&&layers.some(other=>polygon(other)&&other.id!==l.id));
  const a=left.find(l=>l.id===first)??left[0];
  const right=layers.filter(l=>polygon(l)&&l.id!==a?.id);
  const b=right.find(l=>l.id===second)??right[0];
  if(!a||!b)return <section>Phép này cần hai lớp vùng. <button onClick={()=>choose(0)}>Quay lại phép cắt</button></section>;
  const pending=[a,b].some(l=>l.sourceId===m.delta.batch?.source);
  const reset=()=>{save(undefined);warn('')};
  function cancel(){task.current?.abort();task.current=null;report('');warn('Đã hủy.')}
  async function run(download=false){
    if(task.current||pending)return;
    const c=new AbortController(),signal=c.signal;
    task.current=c;report('Đang kiểm tra quyền và phiên bản…');warn('');
    let worker:Worker|undefined;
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
      const w=new Worker(new URL('./overlay.worker.ts',import.meta.url),{type:'module'});
      worker=w;
      const request=(message:unknown)=>new Promise<Output>((resolve,reject)=>{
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
          clear();resolve(data.result);
        };
        w.postMessage(message);
      });
      const empty=await pages(m.gis,m.scope,[a,b],signal,async(side,rows)=>{await request({side,rows})},report);
      report('Đang lập chỉ mục và chồng lớp…');
      const output=await request({op});
      await verifyLayers(m.gis,m.scope,[a,b],signal);
      signal.throwIfAborted();
      save({...output,empty});
    }catch(e){if(!signal.aborted){save(undefined);warn(e instanceof Error?e.message:'Không xử lý được dữ liệu.')}}
    finally{worker?.terminate();if(task.current===c){task.current=null;report('')}}
  }
  const option=(l:GisLayer)=><option key={l.id} value={l.id}>{l.name} · {l.featureCount??'?'} bản ghi</option>;
  return <section aria-label="Chồng lớp lớn" style={{display:'grid',gap:12}}>
    <fieldset disabled={!!progress} style={{display:'grid',gap:10,border:0,padding:0,minWidth:0}}>
      <label>Phép chồng lớp <select name="overlayOp" value={op} onChange={e=>{reset();choose(+e.target.value)}}>
        {operations.map((name,i)=><option key={name} value={i} disabled={i>=3&&layers.filter(polygon).length<2}>{name}</option>)}</select></label>
      <label>Lớp A <select name="overlayA" value={a.id} onChange={e=>{reset();setFirst(e.target.value)}}>{left.map(option)}</select></label>
      <label>Lớp B · vùng <select name="overlayB" value={b.id} onChange={e=>{reset();setSecond(e.target.value)}}>{right.map(option)}</select></label>
      {polygon(a)&&<button onClick={()=>{reset();setFirst(b.id);setSecond(a.id)}}>Đảo A và B</button>}
    </fieldset>
    <small>Đọc cả hai lớp đã đồng bộ. {op===0?'Cắt riêng từng hình A.':polygon(a)?'Gộp vùng trùng trong mỗi lớp trước khi tính.':'Giữ kiểu hình đầu vào.'} Kết quả GeoJSON WGS84 chỉ chứa hình học, không ghi vào dự án.</small>
    <small>Tối đa 200.000 bản ghi và 1,2 triệu đỉnh cho cả hai lớp, 20.000 đỉnh mỗi hình. Kết quả tối đa 64 MiB.</small>
    {pending&&<div role="alert">Hãy đồng bộ thay đổi của lớp trước khi chồng lớp.</div>}
    {error&&<div role="alert">{error}</div>}
    <output role="status">{progress||(result&&((result.count?result.count+' hình kết quả':'Kết quả rỗng')+' · '+result.empty+' bản ghi không có hình'))}</output>
    <div className="ovg-create-actions">
      {!progress&&!!result?.count&&<button onClick={()=>run(true)}>Tải GeoJSON</button>}
      {progress?<button onClick={cancel}>Hủy chồng lớp</button>:<button disabled={pending} onClick={()=>run()}>Chạy chồng lớp</button>}
    </div>
  </section>;
}
