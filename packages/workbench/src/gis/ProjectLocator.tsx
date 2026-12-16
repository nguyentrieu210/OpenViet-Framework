import {useEffect,useRef,useState} from 'react';
import {IconClose,IconSearch} from '@arco-design/web-react/icon';
import {useGis} from './projectModel';
import type {GisClient} from './api';
import {sameSource} from './sourceCatalog';
import './projectImport.css';

type Results=Awaited<ReturnType<GisClient['lookup']>>;
export default function ProjectLocator({title,close}:{title:string;close:()=>void}){
  const m=useGis(),ref=useRef<HTMLDialogElement>(null),task=useRef<AbortController|null>(null);
  const [query,type]=useState(''),[kind,filter]=useState<'all'|'feature'|'layer'>('all');
  const [result,render]=useState<Results>(),[error,warn]=useState(''),[busy,wait]=useState(false);
  const [bounds,box]=useState('')
  const coords=bounds.trim().split(/[, ]+/).map(Number)
  const local=coords.length===4&&coords.every(Number.isFinite)&&coords[0]<=coords[2]&&coords[1]<=coords[3]?m.projectStore?.query(...coords):undefined
  function clear(){task.current?.abort();task.current=null;render(undefined);wait(false);warn('')}
  useEffect(()=>{ref.current?.showModal();return ()=>task.current?.abort()},[]);
  async function run(work:(signal:AbortSignal)=>Promise<void>){
    if(task.current)return;
    const ctl=new AbortController();task.current=ctl;wait(true);warn('');
    try{await work(ctl.signal)}
    catch(e){if(!ctl.signal.aborted){render(undefined);warn(e instanceof Error?e.message:'Hãy tìm lại.')}}
    finally{if(!ctl.signal.aborted){task.current=null;wait(false)}}
  }
  function search(){
    clear();
    void run(async signal=>{
      const value=await m.gis.lookup(m.scope,query,kind,signal);
      if(!signal.aborted)render(value);
    });
  }
  function visit({meta,id}:Results['hits'][number]){
    void run(async signal=>{
      const local=m.catalogLayers.find(r=>r.meta.id===meta.id);
      if(!local?.meta.readable||!sameSource(local.meta,meta)||local.meta.revision!==meta.revision)
        throw Error('Danh mục đã đổi. Hãy làm mới bản đồ trước khi mở.');
      if(id){
        // Zoom to the verified geometry without switching layers or changing filters.
        const original=await m.gis.original(m.scope,meta,id,signal);
        if(signal.aborted)return;
        if(!original.geometry)throw Error('Đối tượng chưa có hình học.');
        m.switchView(false);m.open('map');m.frameShape(original.geometry);
      }else if(!await m.openSource(meta.id,signal))throw Error('Chưa mở được lớp. Kiểm tra dữ liệu và quyền.');
      if(!signal.aborted)close();
    });
  }
  return <dialog ref={ref} className="gis-panel ovg-transfer" aria-label="Tìm trong dự án" onCancel={e=>{e.preventDefault();close()}}>
    <header><IconSearch/><h2>Tìm trong dự án · {title}</h2><button aria-label="Đóng tìm kiếm" onClick={close}><IconClose/></button></header>
    <section>
      <form className="ovg-transfer-row" onSubmit={e=>{e.preventDefault();search()}}>
        <input autoFocus aria-label="Từ khóa dự án" placeholder="Tên lớp, mã hoặc thuộc tính…" value={query} maxLength={120}
          onChange={e=>{clear();type(e.target.value)}}/>
        <select aria-label="Tìm theo" value={kind} onChange={e=>{clear();filter(e.target.value as typeof kind)}}>
          <option value="all">Tất cả</option><option value="layer">Lớp</option><option value="feature">Đối tượng</option>
        </select>
        <button className="gis-primary" disabled={busy||query.trim().length<2}>Tìm</button>
      </form>
      <small>Tra cứu trên máy chủ, kể cả lớp chưa mở. Đến vị trí giữ nguyên bộ lọc và lớp đang ẩn.</small>
      {m.projectStore&&<details><summary>Trong phạm vi đã tải · Rust</summary>
        <input aria-label="Phạm vi EPSG:4326" placeholder="Tây, Nam, Đông, Bắc" value={bounds} onChange={e=>box(e.target.value)}/>
        {local&&<><small>{local.length} hộp bao giao phạm vi · hiện tối đa 50</small>
        {local.slice(0,50).map(h=><button key={h.h} onClick={()=>{if(m.projectStore){m.switchView(false);m.open('map');m.frameShape(m.projectStore.geometry(h.h));close()}}}>{m.catalogLayers.find(r=>r.meta.id===h.layer)?.meta.name} · {h.id}</button>)}</>}
      </details>}
      {busy&&<small role="status">Đang tra cứu…</small>}{error&&<p role="alert">{error}</p>}
      {result&&<>
        <small role="status">{result.hits.length} kết quả{result.truncated?' · Hãy thu hẹp từ khóa để xem thêm.':''}</small>
        {result.hits.map(h=><button key={h.key} className="ovg-transfer-hit" disabled={busy||!!(!h.id&&m.filter.trim())}
          title={!h.id&&m.filter.trim()?'Xóa bộ lọc trước khi chuyển lớp':undefined}
          onClick={()=>visit(h)}><span>{h.label}<small>{h.id?h.meta.name+' · '+h.id:'Lớp · EPSG:'+h.meta.nativeCrs}</small></span>
          <span>{h.id?'Đến vị trí':'Mở lớp'}</span></button>)}
      </>}
    </section>
  </dialog>;
}
