import {useEffect,useRef,useState} from 'react';
import {fitImage,hashImage} from '@openviet-framework/workbench/gis/map';
import {downloadBlob} from '@openviet-framework/workbench';
import type {Photo} from './photos';
import {audit,assess,type Mark} from './survey';
export default function SurveyReport({photos,selected,select,close}:{photos:Photo[];selected:number;select:(i:number)=>void;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [url,preview]=useState(''),[xy,point]=useState<number[]>(),[marks,set]=useState<Record<number,Mark[]>>({});
  const [rows,show]=useState<Awaited<ReturnType<typeof audit>>>(),[error,warn]=useState('');
  const photo=photos[selected],list=marks[selected]??[];
  const solve=(items:Mark[])=>{try{return assess(items,fitImage)}catch(e){return e instanceof Error?e.message:'Không khớp mốc.'}};
  const result=solve(list);
  useEffect(()=>{
    ref.current?.showModal();
    const job=new AbortController();
    audit(photos,hashImage,job.signal).then(r=>{if(!job.signal.aborted)show(r)},()=>{if(!job.signal.aborted)warn('Không đọc được bộ ảnh.')});
    return ()=>job.abort();
  },[photos]);
  useEffect(()=>{
    if(photo.link){preview(photo.link.url);point(undefined);warn('');return}
    const src=URL.createObjectURL(photo.file);preview(src);point(undefined);warn('');
    return ()=>URL.revokeObjectURL(src);
  },[photo]);
  function save(){
    const report={format:'ov-flight/1',crs:'EPSG:4326',units:'m',method:'affine-2d',photos:rows?.map(r=>{
      const m=marks[r.index]??[],v=solve(m);
      return {...r,marks:m,quality:typeof v==='string'?null:v};
    })};
    downloadBlob(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),'khao-sat.json');
  }
  return <dialog ref={ref} className="ov-fly-report" aria-label="Kiểm tra ảnh bay" onClose={close}>
    <header><strong>Kiểm tra ảnh bay</strong><button disabled={!rows} onClick={save}>Xuất báo cáo</button><button onClick={close}>Đóng</button></header>
    <div><aside>{rows?<>
      <b>{rows.length} ảnh · {rows.filter(r=>r.duplicate!==null).length} trùng · {rows.filter(r=>!r.position).length} thiếu GPS</b>
      {rows.map(r=><button key={r.index} aria-pressed={r.index===selected} onClick={()=>select(r.index)}>
        {r.index+1}. {r.name}<small>{r.duplicate!==null?'Trùng ảnh '+(r.duplicate+1):r.sameName?'Trùng tên':r.position?'GPS':'Thiếu GPS'}</small>
      </button>)}
    </>:<span>Đang kiểm tra ảnh…</span>}</aside>
    <section><div>{url&&<img alt="Đánh dấu mốc" src={url} onClick={e=>{
      const el=e.currentTarget,r=el.getBoundingClientRect();
      point([(e.clientX-r.x)*el.naturalWidth/r.width,(e.clientY-r.y)*el.naturalHeight/r.height,el.naturalWidth,el.naturalHeight]);
    }}/>}
      {xy&&<i style={{left:xy[0]/xy[2]*100+'%',top:xy[1]/xy[3]*100+'%'}}/>}
    </div></section>
    <aside><strong>Mốc ảnh · WGS 84</strong>
      <p>{xy?'X '+xy[0].toFixed(1)+' · Y '+xy[1].toFixed(1)+' px':'Bấm lên ảnh để chọn mốc.'}</p>
      <form key={selected} onSubmit={e=>{
        e.preventDefault();if(!xy)return;
        const d=new FormData(e.currentTarget),id=String(d.get('id')).trim();
        if(list.some(m=>m.id===id||m.x===xy[0]&&m.y===xy[1])){warn('Trùng mã hoặc vị trí mốc.');return}
        set({...marks,[selected]:[...list,{x:xy[0],y:xy[1],lon:Number(d.get('lon')),lat:Number(d.get('lat')),id,role:d.get('role')==='check'?'check':'control'}]});
        point(undefined);warn('');e.currentTarget.reset();
      }}>
        <input aria-label="Mã mốc" placeholder="Mã mốc" required name="id" pattern="[A-Za-z0-9_\-]{1,64}"/>
        <select aria-label="Vai trò mốc" name="role"><option value="control">Khống chế</option><option value="check">Kiểm độc lập</option></select>
        <input aria-label="Kinh độ mốc" placeholder="Kinh độ" type="number" name="lon" required step="any" min={-180} max={180}/>
        <input aria-label="Vĩ độ mốc" placeholder="Vĩ độ" type="number" name="lat" required step="any" min={-85} max={85}/>
        <button disabled={!xy}>Thêm mốc</button>
      </form>
      {list.map((m,i)=><button key={m.id} onClick={()=>set({...marks,[selected]:list.filter(n=>n!==m)})}>
        {m.id} · {m.role==='check'?'Kiểm':'GCP'} {typeof result!=='string'&&result.marks[i].meters.toFixed(3)+' m'} ×</button>)}
      <p role="status">{typeof result==='string'?result:'RMSE khống chế '+result.controlRms.toFixed(3)+' m · kiểm độc lập '+result.checkRms.toFixed(3)+' m'}</p>
      <small>Ước lượng phẳng trên từng ảnh. Chưa hiệu chỉnh địa hình, ống kính và độ cao.</small>
      {error&&<p role="alert">{error}</p>}
    </aside></div>
  </dialog>;
}
