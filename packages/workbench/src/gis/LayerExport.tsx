import {useLayoutEffect,useRef,useState,useId} from 'react';
import {createPortal} from 'react-dom';
import {IconClose,IconDownload} from '@arco-design/web-react/icon';
import {GisError,type GisClient} from './api';
import {useGis} from './projectModel';
import {checkSource,collectFeatures,encode,formats,type Format} from './layerExport';

function stem(name:string){
  return name.trim().replace(/[\u0000-\u001f<>:"/\\|?*]/g,'_').slice(0,120).replace(/\.+$/,'');
}
type Plan=Awaited<ReturnType<GisClient['planExport']>>;
export function LayerExport(){
  const m=useGis(),id=useId(),element=useRef<HTMLDialogElement>(null),request=useRef<AbortController|null>(null);
  const layer=m.layers.find(r=>r.meta.id===m.exportId)?.meta;
  const [format,change]=useState<Format>('geojson');
  const [name,rename]=useState(stem(layer?.name??''));
  const [selected]=useState(()=>{
    const hits=m.selection.length?m.selection:m.selected?[m.selected]:[];
    return new Set(hits.filter(p=>p.layerId===m.exportId).map(p=>p.featureId));
  });
  const [only,limit]=useState(false);
  const [fields,set]=useState(()=>layer?.fields.map(f=>f.id)??[]);
  const [plan,preview]=useState<Plan|null>(null);
  const [approved,approve]=useState(false);
  const [status,progress]=useState(''), [error,warn]=useState('');
  const binary=format==='gpkg'||format==='zip';
  const close=()=>{request.current?.abort();m.showExport('')};
  useLayoutEffect(()=>{
    const el=element.current!;
    el.showModal();
    return ()=>{request.current?.abort();el.close()};
  },[]);
  async function submit(){
    if(request.current||!layer||!stem(name))return;
    const controller=new AbortController();
    request.current=controller;
    const {signal}=controller;
    warn('');progress('Kiểm tra quyền…');
    try{
      await checkSource(m.gis,layer,signal);
      let blob:Blob;
      if(binary){
        if(!plan){
          const p=await m.gis.planExport(layer,format==='gpkg'?'geopackage':'shapefile_zip',signal);
          signal.throwIfAborted();
          preview(p);return;
        }
        if(!approved&&plan.notices.some(n=>n.required))return;
        progress('Đang tạo tệp…');
        blob=await m.gis.binaryExport(layer,plan,signal);
      }else{
        const features=await collectFeatures(m.gis,layer,only?selected:null,fields,signal,n=>progress('Đã đọc '+n+' đối tượng'));
        signal.throwIfAborted();
        blob=encode(format,features,fields);
      }
      await checkSource(m.gis,layer,signal);
      signal.throwIfAborted();
      const a=document.createElement('a');
      a.download=stem(name)+'.'+format;
      a.href=URL.createObjectURL(blob);
      try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(a.href),30000)}
      close();
    }catch(e){
      if(signal.aborted)return;
      if(e instanceof GisError&&e.status===401){close();m.expire();return}
      warn(e instanceof Error?e.message:'Không xuất được dữ liệu.');
    }finally{
      request.current=null;
      if(!signal.aborted)progress('');
    }
  }
  return createPortal(<dialog className="gis-panel ovg-data-dialog" ref={element} aria-labelledby={id}
    onCancel={e=>{e.preventDefault();close()}}>
    <header><h2 id={id}>Xuất đối tượng</h2><button aria-label="Đóng" onClick={close}><IconClose/></button></header>
    {!layer?.canExport?<p role="alert">Lớp không còn khả dụng.</p>:<form onSubmit={e=>{e.preventDefault();void submit()}}>
      <div className="ovg-data-body">
        <strong>{layer.name}</strong> · {layer.featureCount??'—'} đối tượng
        <fieldset disabled={!!status}>
          <label className="gis-field">Định dạng<select value={format} onChange={e=>{
            change(e.target.value as Format);preview(null);approve(false);warn('');
          }}>{Object.entries(formats).map(([key,text])=><option key={key} value={key}>{text}</option>)}</select></label>
          <label className="gis-field">Tên tệp (.{format})<input required maxLength={120} value={name} onChange={e=>rename(e.target.value)}/></label>
          {binary?<p>Máy chủ tạo tệp cho toàn lớp · EPSG:{layer.nativeCrs}. Kiểm tra trường dữ liệu trước khi xác nhận.</p>:<>
            <label className="gis-field">Phạm vi<select value={only?'selected':'all'} onChange={e=>limit(e.target.value==='selected')}>
              <option value="all">Toàn bộ lớp</option>
              <option value="selected" disabled={!selected.size}>Đang chọn ({selected.size})</option>
            </select></label>
            <p>WGS 84 · EPSG:4326{format==='dxf'?' · Chỉ hình học XY theo độ, vùng xuất thành đường khép kín.':
              format==='gpx'?' · Chỉ điểm, đường và tên.':format==='csv'?' · UTF-8, hình học WKT.':''}</p>
            {format!=='gpx'&&format!=='dxf'&&<details><summary>Trường thuộc tính ({fields.length}/{layer.fields.length})</summary>
              <div className="ovg-export-options">{layer.fields.map(f=><label key={f.id}><input type="checkbox"
                checked={fields.includes(f.id)} onChange={e=>set(e.target.checked?[...fields,f.id]:fields.filter(k=>k!==f.id))}/>{f.name}</label>)}</div>
            </details>}
          </>}
          {plan&&<><p>Trường xuất · {plan.fields.map(f=>f.name).join(', ')||'Không có'}</p>
            {plan.notices.map(n=><p key={n.code}>{n.message}</p>)}
            {plan.notices.some(n=>n.required)&&<label><input type="checkbox" checked={approved} onChange={e=>approve(e.target.checked)}/> Chấp nhận các thay đổi khi chuyển đổi</label>}</>}
        </fieldset>
        {error&&<p role="alert">{error}</p>}
      </div>
      <div className="gis-actions">
        <span role="status">{status}</span><button type="button" onClick={close}>Hủy</button>
        <button type="submit" className="gis-primary" disabled={!!status||!stem(name)||!!plan?.notices.some(n=>n.required)&&!approved}>
          <IconDownload/>{binary&&!plan?'Xem trước':'Tải xuống'}</button>
      </div>
    </form>}
  </dialog>,document.body);
}
