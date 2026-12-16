import {useEffect,useRef,useState} from 'react';
import {useGis} from './projectModel';
import {GisError,type GisFeature} from './api';
import {describe} from './useProject';
import {flightPoints,addFlight} from './flightPoints';
export default function FlightImport({file,close,project,projects,select}:{file:File;close:()=>void;project:string;projects:{id:string;name:string}[];select:(id:string)=>void}){
  const {gis,scope,refresh,doc}=useGis();
  const ref=useRef<HTMLDialogElement>(null),controller=useRef(new AbortController());
  const [name,set]=useState('Điểm chụp Flycam'),[rows,show]=useState<GisFeature[]>([]);
  const [error,warn]=useState(''),[busy,wait]=useState(false);
  useEffect(()=>{
    const ctl=new AbortController();controller.current=ctl;
    ref.current?.showModal();
    flightPoints(file).then(r=>{if(!ctl.signal.aborted)show(r)},()=>{if(!ctl.signal.aborted)warn('Kiểm tra dữ liệu GPS. Tối đa 2.000 điểm trong một lần.')});
    return ()=>ctl.abort();
  },[file]);
  async function send(){
    const signal=controller.current.signal;
    if(busy||!rows.length||!name.trim()||doc.dirty||!confirm('Tạo lớp '+name+' với '+rows.length+' điểm trong '+project+'?'))return;
    wait(true);
    try{
      await addFlight(gis,scope,name.trim(),rows,signal);
      if(!signal.aborted){refresh();close()}
    }catch(e){if(!signal.aborted){show([]);warn(e instanceof GisError?describe(e):e instanceof Error?e.message:'Hãy kiểm tra lại lớp.')}}
    finally{if(!signal.aborted)wait(false)}
  }
  return <dialog aria-label="Điểm chụp Flycam" ref={ref} className="ovg-create" onClose={close} onCancel={e=>{if(busy)e.preventDefault()}}>
    <form onSubmit={e=>{e.preventDefault();void send()}}>
      <h2>Điểm chụp Flycam</h2>
      <label>Dự án đích<select disabled={busy} value={scope.projectId} onChange={e=>select(e.target.value)}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <small>Chỉ lưu tọa độ, tên ảnh và thông tin EXIF vào PostGIS. Ảnh gốc ở lại thiết bị. Lớp mới nằm trong danh mục nguồn của dự án.</small>
      <label>Tên lớp điểm<input required value={name} maxLength={200} onChange={e=>set(e.target.value)}/></label>
      <div style={{maxHeight:200,overflow:'auto'}}>{rows.map(r=><div key={r.id}>{String(r.properties.name)} · {(r.geometry!.coordinates as number[]).map(v=>v.toFixed(6)).join(', ')}</div>)}</div>
      {error&&<p role="alert">{error}</p>}
      <div className="ovg-create-actions"><button type="button" disabled={busy} onClick={close}>Hủy</button>
        <button disabled={busy||!rows.length||!name.trim()||doc.dirty} type="submit">Lưu {rows.length} điểm</button></div>
    </form>
  </dialog>;
}
