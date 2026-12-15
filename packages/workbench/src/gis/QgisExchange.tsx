import {useRef,useState,useEffect} from 'react';
import type {LayerState} from './useProject';
import {useGis} from './projectModel';
import {catalog} from './displayCrs';
import {fromProject,pack,toProject} from './qgisProject';
import {checkSource} from './layerExport';
import {GisError} from './api';

type Change={changes:LayerState[];code:number;warnings:string[]};
type Export={blob:Blob;name:string;warnings:string[]};
export function QgisExchange(){
  const m=useGis(),d=m.doc;
  const [issue,warn]=useState(''),[busy,spin]=useState(false);
  const [plan,preview]=useState<Change|Export>();
  const ref=useRef<AbortController|null>(null);
  const rows=m.catalogLayers.filter(r=>!r.outside);
  const disabled=m.loading||m.busy||d.working||d.dirty||d.conflict||!!d.pending||!d.base||!d.base.revision||!rows.length;
  const signature=JSON.stringify([d.base?.revision,m.revision,d.dirty,rows.map(({meta:l})=>[l.id,l.readable,l.canExport,l.schemaRevision,l.contentRevision])]);
  useEffect(()=>{
    preview(undefined);warn('');spin(false);
    return ()=>ref.current?.abort();
  },[signature]);
  async function task(action:'qgs'|'qgz'|'apply'|File){
    if(disabled||busy||!d.base)return;
    const c=new AbortController(),s=c.signal;
    ref.current=c;spin(true);warn('');
    try{
      if(action==='apply'&&plan){
        for(const row of rows){await checkSource(m.gis,row.meta,s);s.throwIfAborted()}
        const current=await m.gis.readMap(m.scope,s);
        s.throwIfAborted();
        if(current.id!==d.base.id||current.revision!==d.base.revision)throw Error('Dự án đã thay đổi. Tải lại trước khi tiếp tục.');
        if('blob' in plan){
          const a=document.createElement('a'),url=URL.createObjectURL(plan.blob);
          a.href=url;a.download=plan.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
        }else{
          if(!m.importPresentation(plan.changes))throw Error('Không áp dụng được cấu hình. Kiểm tra quyền và phiên bản lớp.');
          d.selectProjectCrs(plan.code);
        }
        preview(undefined);
      }else if(typeof action==='object'){
        const result=await fromProject(action,rows,d.base);s.throwIfAborted();preview(result);
      }else if(action==='qgs'||action==='qgz'){
        const {xml,warnings}=toProject(rows,d.base,d.projectCrs);
        const blob=await pack(xml,action==='qgz');s.throwIfAborted();
        preview({name:'openviet-v'+d.base.revision+'.'+action,blob,warnings});
      }
    }catch(e){
      if(s.aborted)return;
      if(e instanceof GisError&&e.status===401)m.expire();
      warn(e instanceof Error?e.message:'Không đọc được cấu hình.');preview(undefined);
    }finally{if(!s.aborted)spin(false)}
  }
  return <details className="ovg-qgis-project">
    <summary>Trao đổi cấu hình QGIS</summary>
    <p>{!d.base?.revision||d.dirty?'Lưu bản đồ trước khi trao đổi.':'QGS / QGZ · Tối đa 2 MiB. Chỉ nhận lại mẫu của phiên bản này.'}</p>
    <div><button disabled={disabled||busy} onClick={()=>void task('qgs')}>Xuất QGS</button>
      <button disabled={disabled||busy} onClick={()=>void task('qgz')}>Xuất QGZ</button></div>
    {d.allowed&&<label>Đọc lại cấu hình<input type="file" accept=".qgs,.qgz" aria-label="Cấu hình QGIS" disabled={disabled||busy}
      onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void task(f)}}/></label>}
    {busy&&<p role="status">Đang kiểm tra…</p>}
    {issue&&<p role="alert">{issue}</p>}
    {plan&&<section><b>{'blob' in plan?plan.name:'EPSG:'+plan.code+' · '+plan.changes.length+' lớp'}</b>
      {'changes' in plan&&plan.changes.map(r=><p key={r.meta.id}><i style={{backgroundColor:r.color}}/>{r.visible?'Hiện':'Ẩn'} · {r.meta.name}</p>)}
      <ul>{plan.warnings.map(v=><li key={v}>{v}</li>)}</ul>
      <div><button className="gis-primary" disabled={disabled||busy} onClick={()=>void task('apply')}>{'blob' in plan?'Tải cấu hình':'Áp dụng vào bản nháp'}</button>
      <button disabled={busy} onClick={()=>preview(undefined)}>Bỏ qua</button></div>
    </section>}
  </details>;
}

export function ProjectCrs(){
  const m=useGis(),d=m.doc;
  const locked=m.loading||m.busy||d.working||d.conflict||!!d.pending||!d.base;
  const native=m.layer?.meta.nativeCrs;
  return <section className="ovg-project-crs">
    <label>Hệ tọa độ dự án<select value={d.projectCrs} disabled={locked||!d.allowed||!m.layers.some(r=>r.meta.readable)}
      onChange={e=>d.selectProjectCrs(Number(e.target.value))}>
      {catalog.map(c=><option key={c.code} value={c.code}>EPSG:{c.code} · {c.name}</option>)}
    </select></label>
    <small>Mặc định cho tọa độ hiển thị khi chưa có lựa chọn riêng. Hệ gốc của lớp{native?' · EPSG:'+native:' chưa xác định'}.</small>
    <div><button disabled={locked} onClick={()=>m.setDisplayCrs({code:d.projectCrs})}>Hiện theo dự án</button>
      <button disabled={locked||!catalog.some(c=>c.code===native)} onClick={()=>m.setDisplayCrs({code:native!})}>Hiện theo lớp</button></div>
  </section>;
}
