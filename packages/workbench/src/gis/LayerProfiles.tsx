import {useEffect,useMemo,useState} from 'react';
import {GisError} from './api';
import type {LayerState} from './useProject';
import {useGis} from './projectModel';
import {condition,formatAttribute,type Result} from './attributeQuery';
import {profile,related,histogram,cell,type Profile} from './layerProfiles';
import type {StylePatch} from './mapLabels';

type Props={row:LayerState;apply:(patch:StylePatch)=>void};
export function ProfileEditor({row,apply,relations}:{relations:boolean}&Props){
  const m=useGis(),p=profile(row);
  const edit=(patch:Partial<Profile>)=>apply({profile:{...p,...patch}});
  const fields=row.meta.fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>);
  const bars=useMemo(()=>histogram(row,p.chart),[row,p.chart]);
  const options=m.layers.filter(({meta:t})=>t.readable&&t.id!==row.meta.id&&t.projectId===row.meta.projectId&&
    t.organizationId===row.meta.organizationId&&t.fields.some(f=>row.meta.fields.some(k=>k.type===f.type)));
  const match=related(row,m.layers);
  const target=match?.target;
  function connect(t?:LayerState,local?:string,foreign?:string){
    const f=row.meta.fields.find(k=>(!local||k.id===local)&&t?.meta.fields.some(f=>f.type===k.type));
    const g=t?.meta.fields.find(k=>k.type===f?.type&&(!foreign||k.id===foreign));
    edit({relation:t&&f&&g?{target:t.meta.id,source:t.meta.sourceId,schema:t.meta.schemaRevision,local:f.id,foreign:g.id}:undefined});
  }
  if(relations)return <>
    <label>Lớp liên kết<select value={target?.meta.id??''} onChange={e=>connect(options.find(t=>t.meta.id===e.target.value))}>
      <option value="">Không nối</option>{options.map(t=><option key={t.meta.id} value={t.meta.id}>{t.meta.name}</option>)}</select></label>
    {p.relation&&!match&&<p role="alert">Nguồn hoặc cấu trúc đã thay đổi. <button onClick={()=>connect()}>Bỏ liên kết</button></p>}
    {match&&target&&<>
      <label>Khóa lớp này<select value={match.local.id} onChange={e=>connect(target,e.target.value)}>
        {row.meta.fields.filter(f=>target.meta.fields.some(k=>f.type===k.type)).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <label>Khóa lớp đích<select value={match.field.id} onChange={e=>connect(target,match.local.id,e.target.value)}>
        {target.meta.fields.filter(f=>f.type===match.local.type).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <small>Hiện mọi bản ghi cùng khóa trong phiếu. Bỏ qua khóa rỗng.</small>
    </>}
    <strong>Bắt buộc trong biểu mẫu</strong>
    {row.meta.fields.map(f=><label key={f.id}>{f.name}
      <input type="checkbox" aria-label={'Bắt buộc '+f.name} checked={!f.nullable||p.required.includes(f.id)} disabled={!f.nullable}
        onChange={e=>edit({required:e.target.checked?[...p.required,f.id]:p.required.filter(id=>id!==f.id)})}/></label>)}
    <small>Áp dụng cho phiếu và chỉnh sửa trong bảng của bản đồ này. Các ràng buộc của nguồn luôn được giữ.</small>
  </>;
  return <>
    <label>Mô tả lớp<textarea rows={3} maxLength={420} value={p.description} onChange={e=>edit({description:e.target.value})}/></label>
    <label>Chú thích khi trỏ<select value={p.tip} onChange={e=>edit({tip:e.target.value})}>
      <option value="">Tắt</option>{fields}</select></label>
    <label>Thao tác trên phiếu<select value={p.action} onChange={e=>edit({action:e.target.value as Profile['action']})}>
      <option value="">Không dùng</option><option value="center">Đến đối tượng</option><option value="table">Xem bảng lớp</option></select></label>
    <label>Biểu đồ tần suất<select value={p.chart} onChange={e=>edit({chart:e.target.value})}>
      <option value="">Tắt</option>{fields}</select></label>
    {p.chart&&<figure className="ovg-frequency"><figcaption>10 giá trị phổ biến nhất · {row.features.length} đối tượng đã tải</figcaption>
      {bars.map(([name,n])=><div key={name}><span title={name}>{name}</span><meter min={0} max={bars[0][1]} value={n}/><b>{n}</b></div>)}</figure>}
  </>;
}

type RecordProps={row:LayerState;item:{id:string;properties:Record<string,unknown>};map?:boolean};
export function RecordLinks({row,item,map}:RecordProps){
  const m=useGis(),p=profile(row);
  const match=related(row,m.layers);
  const key=match?cell(item.properties,match.local.id):null;
  if(!row.meta.readable)return null;
  return <>
    {map&&p.description&&<p>{p.description}</p>}
    {map&&p.action&&<button type="button" disabled={m.busy||!row.visible} onClick={()=>{
      if(m.busy||!row.meta.readable||!row.visible||m.layer?.meta.id!==row.meta.id)return;
      if(p.action==='table')m.open('table');
      if(p.action==='center')m.choose({layerId:row.meta.id,featureId:item.id},true);
    }}>{p.action==='center'?'Định vị trên bản đồ':'Xem bảng lớp'}</button>}
    {match&&key!==null&&<Matches key={JSON.stringify([row.meta.contentRevision,item.id,key,match.target.meta.id,match.target.meta.contentRevision,
      match.field.id,match.target.meta.schemaRevision,match.target.meta.sourceId])} target={match.target} name={match.field.id} value={String(key)}/>}
  </>;
}
function Matches({target,name,value}:{target:LayerState;name:string;value:string}){
  const m=useGis(),layer=target.meta;
  const [open,toggle]=useState(false),[page,set]=useState<Result>(),[error,warn]=useState('');
  const [offset,go]=useState(0);
  const [busy,wait]=useState(false);
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController(),signal=c.signal;
    wait(true);warn('');
    void (async()=>{
      try{
        const filter=condition(layer.fields.find(f=>f.id===name)!,'eq',value);
        const result=await m.gis.attributePage(m.scope,layer,{filter,offset,fingerprint:offset?page?.fingerprint:undefined},signal);
        signal.throwIfAborted();
        if(offset&&page?.total!==result.total)throw new GisError(409,'Lớp đã thay đổi.');
        set(result);
      }catch(e){
        if(signal.aborted)return;
        set(undefined);
        if(e instanceof GisError&&e.status===401)m.expire();
        if(e instanceof GisError&&e.status===403)m.revokeWindow(layer.id);
        warn(e instanceof Error?e.message:'Không đọc được liên kết.');
      }finally{if(!signal.aborted)wait(false)}
    })();
    return ()=>c.abort();
  },[open,offset]);
  return <details className="ovg-relations" onToggle={e=>{toggle(e.currentTarget.open);if(!e.currentTarget.open){go(0);set(undefined)}}}>
    <summary>Liên kết · {layer.name}</summary>
    {busy?<small>Đang đọc…</small>:error?<small role="alert">{error}</small>:page&&<>
      <b>{page.total} bản ghi liên kết</b>
      {page.total>100&&<div><button type="button" disabled={!page.offset} onClick={()=>go(page.offset-100)}>Trước</button>
        {page.offset+1}–{page.offset+page.rows.length}<button type="button" disabled={!page.more} onClick={()=>go(page.offset+100)}>Sau</button></div>}
      {page.rows.map(item=><details key={item.id}><summary>{formatAttribute(item.properties[layer.fields[0].id])} · {item.id}</summary>
        <dl>{layer.fields.map(f=><div key={f.id}><dt>{f.name}</dt><dd>{formatAttribute(item.properties[f.id])}</dd></div>)}</dl></details>)}
    </>}
  </details>;
}
