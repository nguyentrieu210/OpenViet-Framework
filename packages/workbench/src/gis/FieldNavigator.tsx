import {useState,useEffect,useRef,useMemo} from 'react';
import {normalizeSearchText} from '../registries';
import {navigate} from '../identity/navigation';
import {useGis,label} from './projectModel';
import {projectLink} from './projectLink';
import {network,shortest,readFix,validPoint} from './fieldRoute';
import type {Camera} from './useMapDocument';
import './fieldNavigator.css';

type Mark={name:string;camera:Camera};
function marks(key:string):Mark[]{
  try{
    const rows=JSON.parse(localStorage.getItem(key)??'[]');
    if(Array.isArray(rows))return rows.slice(0,40).filter(r=>{
      const v=r?.camera;
      return typeof r?.name==='string'&&r.name.length<=60&&validPoint(v?.center)&&
        Number.isFinite(v.resolution)&&v.resolution>=.001&&v.resolution<100000&&
        Number.isFinite(v.bearing)&&Math.abs(v.bearing)<=360&&Number.isFinite(v.pitch)&&v.pitch>=0&&v.pitch<=85;
    });
  }catch{/* Storage unavailable. */}
  return [];
}
function Places(){
  const m=useGis(),key=m.reviewKey+':places';
  const [list,update]=useState(()=>marks(key)),[name,rename]=useState(''),[error,warn]=useState('');
  function save(rows:Mark[]){
    try{localStorage.setItem(key,JSON.stringify(rows));update(rows);rename('');warn('')}
    catch{warn('Trình duyệt không lưu được dấu trang.')}
  }
  return <details><summary>Dấu trang · {list.length}</summary>
    <small>Trên thiết bị này, riêng cho tài khoản và dự án.</small>
    <div><input placeholder="Tên góc nhìn" value={name} maxLength={60} onChange={e=>rename(e.target.value)}/>
      <button disabled={!name.trim()||list.length>=40||list.some(r=>r.name===name.trim())} onClick={()=>{
        const camera=m.doc.live.current;
        if(camera)save([...list,{name:name.trim(),camera}]);else warn('Mở bản đồ trước khi lưu góc nhìn.');
      }}>Ghim</button></div>
    {list.map((r,i)=><div key={i}>
      <button onClick={()=>{m.switchView(false);m.doc.moveCamera({...r.camera});m.open('map')}}>{r.name}</button>
      <button aria-label={'Bỏ ghim '+r.name} onClick={()=>save(list.filter(p=>p!==r))}>×</button>
    </div>)}
    {error&&<p role="alert">{error}</p>}
  </details>;
}
function Survey(){
  const m=useGis(),row=m.layer;
  const [fix,set]=useState<ReturnType<typeof readFix>>(),[busy,wait]=useState(false),[error,warn]=useState('');
  const ticket=useRef(0);
  useEffect(()=>()=>{ticket.current++},[]);
  function locate(){
    set(undefined);warn('');
    if(!navigator.geolocation)return warn('Thiết bị chưa hỗ trợ định vị.');
    const seq=++ticket.current;
    wait(true);
    navigator.geolocation.getCurrentPosition(p=>{
      if(seq!==ticket.current)return;
      wait(false);
      try{set(readFix(p))}catch(e){warn((e as Error).message)}
    },e=>{
      if(seq!==ticket.current)return;
      wait(false);warn(e.code===1?'Thiết bị chưa cấp quyền vị trí.':'Không nhận được tín hiệu vị trí. Hãy thử lại.');
    },{enableHighAccuracy:true,maximumAge:0,timeout:12000});
  }
  const allowed=row?.visible&&row.meta.readable&&row.meta.canCreate&&row.meta.geometryType==='Point'&&
    !row.pending&&!row.error&&!m.prefs.get(row.meta.id)?.locked;
  return <details><summary>Khảo sát GPS</summary>
    <small>Vị trí do thiết bị cung cấp, có thể sai lệch. Kiểm tra trước khi ghi.</small>
    <button disabled={busy} onClick={locate}>{busy?'Đang định vị…':'Lấy vị trí hiện tại'}</button>
    {error&&<p role="alert">{error}</p>}
    {fix&&<>
      <output>{fix.point.map(x=>x.toFixed(6)).join(', ')} · ±{Math.ceil(fix.accuracy)} m · {new Date(fix.at).toLocaleTimeString('vi-VN')}</output>
      <div><button onClick={()=>m.locate(fix.point)}>Đến vị trí</button>
        <button disabled={!allowed||!m.connected} onClick={()=>{
          if(!allowed||!row)return;
          if(Date.now()-fix.at>60000)return warn('Vị trí đã quá một phút. Lấy lại trước khi ghi.');
          m.prepare('add',{type:'Feature',id:crypto.randomUUID(),geometry:{type:'Point',coordinates:fix.point},
            properties:Object.fromEntries(row.meta.fields.map(f=>[f.id,f.nullable?null:f.type==='boolean'?false:'']))});
        }}>Tạo điểm GPS</button></div>
      <small>{allowed?'Lớp đích · '+row.meta.name:'Hãy chọn lớp điểm EPSG:4326 có quyền tạo.'}</small>
    </>}
    <button disabled={m.doc.dirty||!m.connected} onClick={()=>navigate(projectLink(m.scope,true))}>Mở chi khảo sát GIS trong ERP</button>
  </details>;
}
function Path(){
  const m=useGis();
  const lines=m.layers.filter(l=>l.visible&&l.meta.readable&&['LineString','MultiLineString'].includes(l.meta.geometryType));
  const [layer,pick]=useState(''),[dir,direction]=useState(''),[start,from]=useState(''),[end,to]=useState(''),[error,warn]=useState('');
  const row=lines.find(r=>r.meta.id===layer);
  function clear(){warn('');m.trace(undefined)}
  const result=useMemo(()=>{
    if(!row)return;
    if(row.pending||row.next||row.error||row.meta.featureCount!==row.features.length)
      return {error:'Cần tải đủ mạng đường trước khi tính tuyến.'};
    try{return {rows:network(row.features,dir)}}catch(e){return {error:(e as Error).message}}
  },[row?.features,row?.pending,row?.next,row?.error,row?.meta.featureCount,dir]);
  const nodes=result?.rows;
  function nodeSelect(label:string,v:string,set:(v:string)=>void){
    return <label>{label}<select value={v} onChange={e=>{clear();set(e.target.value)}}>
      <option value="">Chọn nút</option>
      {nodes?.map((n,i)=><option key={i} value={i}>{i+1} · {n.label} · {n.point.map(x=>x.toFixed(5)).join(', ')}</option>)}
    </select></label>;
  }
  return <details><summary>Tìm đường trên lớp</summary>
    <label>Mạng đường<select value={layer} onChange={e=>{
      const id=e.target.value;
      pick(id);clear();from('');to('');
      direction(lines.find(r=>r.meta.id===id)?.meta.fields.find(f=>/^one_?way$/i.test(f.id))?.id??'');
    }}><option value="">Chọn lớp đường</option>
      {lines.map(r=><option key={r.meta.id} value={r.meta.id}>{r.meta.name}</option>)}</select></label>
    <small>Chỉ nối tại đỉnh chung. Tính quãng đường ước tính, chưa xét cấm rẽ hoặc giao thông.</small>
    {row&&<label>Trường chiều đi<select value={dir} onChange={e=>{direction(e.target.value);clear()}}>
      <option value="">Hai chiều</option>{row.meta.fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
    </select></label>}
    {dir&&<small>1 đi thuận · −1 đi ngược · 0 hai chiều</small>}
    {result?.error&&<p role="alert">{result.error}</p>}
    {nodes&&row&&<>
      {nodeSelect('Đi từ',start,from)}{nodeSelect('Đến nút',end,to)}
      <div><button onClick={()=>{clear();from(end);to(start)}}>Đảo chiều</button>
        <button disabled={!start||!end||start===end} onClick={()=>{
          clear();
          try{
            const path=shortest(nodes,Number(start),Number(end));
            m.trace({...path,layer:row.meta.id,revision:row.meta.contentRevision});
            m.switchView(false);m.frameShape({type:'LineString',coordinates:path.points});m.open('map');
          }catch(e){warn((e as Error).message)}
        }}>Tính tuyến</button></div>
    </>}
    {error&&<p role="alert">{error}</p>}
    {m.trail&&<div><output>{Math.round(m.trail.meters).toLocaleString('vi-VN')} m · {m.trail.points.length} nút</output>
      <button onClick={clear}>Xóa tuyến</button></div>}
  </details>;
}
export default function FieldNavigator(){
  const m=useGis(),[text,search]=useState('');
  const q=normalizeSearchText(text.trim());
  const results=useMemo(()=>{
    const out:{name:string;layerId:string;featureId:string;hit:string}[]=[];
    if(q.length>=2)for(const row of m.layers){
      if(!row.visible||!row.meta.readable||row.error)continue;
      for(const f of row.features){
        const hit=Object.values(f.properties).find(v=>typeof v==='string'&&normalizeSearchText(v).includes(q));
        if(hit)out.push({name:label(f),featureId:f.id,layerId:row.meta.id,hit:String(hit)});
        if(out.length===12)return out;
      }
    }
    return out;
  },[q,m.layers]);
  return <fieldset className="gis-panel ovg-field-nav" disabled={m.busy||m.loading||!!m.failure}>
    <label>Địa chỉ trong dữ liệu đã tải<input type="search" placeholder="Tìm từ hai ký tự" value={text} onChange={e=>search(e.target.value)}/></label>
    {q.length>=2&&!results.length&&<small>Chưa có kết quả trong các lớp đang hiện.</small>}
    {results.map(({name,hit,...ref})=><button key={ref.layerId+'/'+ref.featureId} onClick={()=>m.choose(ref,true)}>
      {name}{hit!==name?' · '+hit:''}</button>)}
    <Survey/><Path/><Places/>
  </fieldset>;
}
