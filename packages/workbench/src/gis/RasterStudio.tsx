import {useEffect,useRef,useState,type FormEvent} from 'react';
import {GisError} from './api';
import {useGis} from './projectModel';
import {ControlPoints} from './ControlPoints';
import {canStretch,dual,methods,metadata,native,rasterForm,type Paint,type Raster,type Method} from './raster';
import './raster.css';

function NumberField({name,label,v,min,max,optional}:{name:string;label:string;v?:number;min?:number;max?:number;optional?:boolean}){
  return <label>{label}<input type="number" name={name} required={!optional} defaultValue={v} min={min} max={max} step="any"/></label>;
}
function Fields({method,other}:{method:Method;other:boolean}){
  return <>
    {method==='calculator'&&<label>Biểu thức A, B<input name="formula" required maxLength={200} placeholder="(A - B) / (A + B)"/></label>}
    {method==='reclassify'&&<label>Từ · đến · giá trị<textarea name="classes" rows={5} placeholder="0 10 1" required/></label>}
    {method==='resample'&&<NumberField name="factor" label="Hệ số" min={.1} max={10} v={2}/>}
    {method==='reproject'&&<NumberField name="epsg" label="Mã EPSG đích" min={1} v={3857}/>}
    {(method==='resample'||method==='reproject')&&<label>Lấy mẫu<select name="resampling">
      <option value="near">Gần nhất</option><option value="bilinear">Song tuyến tính</option></select></label>}
    {method==='hillshade'&&<><NumberField name="azimuth" label="Phương vị (°)" v={315} min={0} max={360}/>
      <NumberField name="altitude" label="Góc cao (°)" v={45} min={0} max={90}/></>}
    {method==='cut_fill'&&<>{!other&&<NumberField name="level" label="Cao độ thiết kế (m)" v={0}/>}
      <NumberField name="deadband" label="Ngưỡng bỏ qua (m)" min={0} v={0}/></>}
    {(method==='viewshed'||method==='watershed')&&<>
      <small>{method==='viewshed'?'Điểm quan sát':'Cửa xả (tùy chọn)'} · WGS 84</small>
      <NumberField name="x" label="Kinh độ" min={-180} max={180} optional={method==='watershed'}/>
      <NumberField name="y" label="Vĩ độ" min={-90} max={90} optional={method==='watershed'}/>
      {method==='watershed'?<NumberField name="snap" label="Bắt dính (ô)" min={0} v={2}/>:<>
        <NumberField name="observer" label="Chiều cao quan sát (m)" min={0} v={1.7}/>
        <NumberField name="target" label="Chiều cao mục tiêu (m)" min={0} v={0}/>
        <NumberField name="distance" label="Khoảng cách tối đa (m)" min={0} v={0}/></>}
    </>}
  </>;
}
const pages=['Lớp dự án','Tạo raster','Nắn tọa độ'];
export function RasterStudio({close}:{close:()=>void}){
  const m=useGis();
  const dialog=useRef<HTMLDialogElement>(null),current=useRef<AbortController|null>(null);
  const [tab,page]=useState(0),[busy,wait]=useState(false),[error,warn]=useState('');
  const [items,list]=useState<Raster[]>([]),[selected,select]=useState(''),[method,change]=useState<Method>('band');
  const [file,upload]=useState<File>(),[source,pick]=useState(''),[second,pair]=useState('');
  const [paint,set]=useState<Paint>(),[unknown,uncertain]=useState(false);
  const row=items.find(r=>r.id===selected)??items[0];
  const shown=(r:Raster)=>m.rasters.find(s=>s.item.id===r.id);
  const style=row&&(paint??shown(row)?.paint??native(row));
  const write=m.doc.allowed&&!m.doc.dirty&&!m.busy;
  function run(task:(signal:AbortSignal)=>Promise<void>){
    if(current.current)return;
    const c=new AbortController();current.current=c;wait(true);warn('');
    void task(c.signal).catch(e=>{
      if(c.signal.aborted)return;
      if(e instanceof GisError&&e.status===401)return m.expire();
      if(e instanceof GisError&&e.status===403){m.paintRaster([]);list([])}
      warn(e instanceof Error?e.message:'Không xử lý được dữ liệu raster.');
    }).finally(()=>{if(current.current===c){current.current=null;wait(false)}});
  }
  function refresh(){
    run(async signal=>{
      const all=(await m.gis.rasters(m.scope,signal)).map(metadata);
      if(signal.aborted)return;
      list(all);set(undefined);
      m.paintRaster(m.rasters.filter(v=>all.some(r=>r.id===v.item.id)));uncertain(false);
    });
  }
  useEffect(()=>{
    const el=dialog.current!;el.showModal();refresh();
    return ()=>{current.current?.abort();current.current=null;el.close()};
  },[]);
  function display(item:Raster,paint:Paint,zoom:boolean){
    const rest=m.rasters.filter(v=>v.item.id!==item.id);
    if(rest.length>=4){warn('Ẩn bớt một lớp trước khi bật thêm.');return}
    m.paintRaster([...rest,{item,paint}]);m.switchView(false);m.open('map');
    if(zoom){
      const [w,s,e,n]=item.bounds;
      m.frameShape({type:'Polygon',coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]});
    }
    close();
  }
  function compute(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!write||busy||unknown)return;
    const values=new FormData(e.currentTarget);
    run(async signal=>{
      let clip=m.feature?.geometry;
      if(method==='clip'){
        if(!m.layer||!m.feature||m.selection.length>1||clip?.type!=='Polygon')throw Error('Chọn một đa giác để cắt raster.');
        if(m.layer.meta.windowSource)clip=(await m.gis.original(m.scope,m.layer.meta,m.feature.id,signal)).geometry;
      }
      const data=rasterForm(values,file,clip,items);
      if(!window.confirm('Tạo lớp '+data.get('name')+' trong dự án bằng '+methods[method]+'?'))return;
      try{
        const next=metadata(await m.gis.computeRaster(m.scope,'layers',data,signal));
        if(signal.aborted)return;
        list([next,...items]);select(next.id);set(undefined);page(0);pick(next.id);pair('');upload(undefined);
      }catch(e){
        if(!(e instanceof GisError)||e.status>=500||e.status===408)uncertain(true);
        throw e;
      }
    });
  }
  const option=items.map(v=><option value={v.id} key={v.id}>{v.name} · {v.output_bands??1} băng</option>);
  return <dialog className="ovg-create ovg-process ovg-raster" aria-label="Raster và nắn tọa độ" ref={dialog}
    onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><h2>Raster</h2>{pages.map((v,i)=><button disabled={busy} key={v} aria-pressed={tab===i} onClick={()=>{warn('');page(i)}}>{v}</button>)}
      <button disabled={busy} aria-label="Đóng" onClick={close}>✕</button></header>
    {error&&<p role="alert">{error}</p>}
    {busy&&<p role="status">Đang xử lý trên máy chủ…</p>}
    {unknown&&<p role="alert">Chưa rõ kết quả ghi. Kiểm tra danh mục trước khi tạo lại. <button disabled={busy} onClick={()=>{page(0);refresh()}}>Đọc lại lớp</button></p>}
    {tab===0&&<div className="ovg-raster-columns">
      <div>
        <div className="ovg-gcp-row"><strong>Raster dự án · {items.length}</strong><button disabled={busy} onClick={refresh}>Làm mới</button></div>
        {items.map(v=><button className="ovg-raster-entry" key={v.id} aria-pressed={row===v} onClick={()=>{select(v.id);set(undefined)}}>
          {v.name} {shown(v)&&'· Đang hiện'}<small>{v.width} × {v.height} · EPSG:{v.epsg}</small>
        </button>)}
        {!busy&&!items.length&&<p>Chưa có lớp raster. Chọn Tạo raster để thêm ảnh hoặc tính chỉ số.</p>}
      </div>
      <div>{row&&style&&<>
        <h2>{row.name}</h2>
        <small>{methods[row.method as Method]??row.method} · {row.width} × {row.height} · EPSG:{row.epsg}</small>
        <small>{row.bands} băng nguồn · {row.output_bands??1} băng kết quả · Ô {row.pixel_size?.join(' × ')??'—'}</small>
        <small>Phạm vi WGS 84 · {row.bounds.map(v=>v.toFixed(5)).join(', ')}</small>
        {(row.channels??[row.stats]).map((s,i)=><small key={i}>Băng {i+1} · {s.min} – {s.max} · Trung bình {s.mean.toPrecision(5)} · NoData {s.nodata}</small>)}
        <label>Độ đục · {style.opacity}%<input type="range" min={1} max={100} value={style.opacity} onChange={e=>set({...style,opacity:+e.target.value})}/></label>
        {canStretch(row)&&<><label>Bảng màu<select value={style.palette} onChange={e=>set({...style,palette:e.target.value as Paint['palette']})}>
          <option value="native">Gốc</option><option value="gray">Thang xám</option><option value="elevation">Địa hình</option><option value="vegetation">Thực vật</option>
        </select></label>
        {style.palette!=='native'&&<><small>Hiển thị theo ô ảnh 8 bit. Thống kê lấy từ raster gốc.</small>
          <div className="ovg-gcp-row">{(['low','high'] as const).map(k=><label key={k}>{k==='low'?'Min':'Max'}
            <input type="number" step="any" value={style[k]} onChange={e=>set({...style,[k]:Number(e.target.value)})}/></label>)}</div></>}</>}
        <div className="ovg-create-actions">
          {shown(row)&&<button onClick={()=>{m.paintRaster(m.rasters.filter(v=>v.item.id!==row.id));close()}}>Ẩn lớp</button>}
          <button disabled={busy||style.palette!=='native'&&style.low>=style.high} onClick={()=>display(row,style,!shown(row))}>{shown(row)?'Áp dụng':'Hiện trên bản đồ'}</button>
        </div>
      </>}</div>
    </div>}
    {tab===1&&<form onSubmit={compute}>
      <fieldset disabled={!write||busy||unknown}>
        <label>Phép tính<select value={method} name="method" onChange={e=>{change(e.target.value as Method);pair('')}}>
          {Object.entries(methods).map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>
        <label>Tên lớp kết quả<input name="name" maxLength={160} required/></label>
        <label>Nguồn A<select value={source} name="source_id" onChange={e=>pick(e.target.value)}><option value="">GeoTIFF mới</option>{option}</select></label>
        {!source&&<label>{file?.name??'Chọn GeoTIFF dưới 8 MiB'}<input type="file" accept=".tif,.tiff" onChange={e=>upload(e.target.files?.[0])}/></label>}
        <NumberField name="band_a" label={method==='rgb'?'Đỏ · Băng A':'Băng A'} v={1} min={1} max={16}/>
        {dual(method)&&<>
          <label>Nguồn B<select name="second_id" value={second} onChange={e=>pair(e.target.value)}>
            <option value="">{method==='cut_fill'?'Cao độ thiết kế':method==='mosaic'?'Chọn lớp…':'Cùng ảnh A'}</option>{option}</select></label>
          {(method!=='cut_fill'||second)&&<NumberField key={second} name="band_b" label={method==='rgb'?'Lục · Băng B':'Băng B'} v={second?1:2} min={1} max={16}/>}
        </>}
        {method==='rgb'&&<><label>Nguồn C<select name="third_id"><option value="">Cùng ảnh A</option>{option}</select></label>
          <NumberField name="band_c" label="Lam · Băng C" v={3} min={1} max={16}/></>}
        <Fields key={method} method={method} other={!!second}/>
      </fieldset>
      <div className="ovg-create-actions"><small>{!write?'Lưu bản đồ và kiểm tra quyền sửa.':method==='clip'?'Cắt theo một vùng đã chọn.':'Tạo lớp mới trong dự án. Dữ liệu nguồn được giữ nguyên.'}</small>
        <button type="submit" disabled={!write||busy||unknown}>Tạo lớp raster</button></div>
    </form>}
    <div hidden={tab!==2}><ControlPoints run={run} busy={busy} close={close} useFile={f=>{upload(f);pick('');change('band');pair('');page(1)}}/></div>
  </dialog>;
}
