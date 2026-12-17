import {useEffect,useRef,useState,type FormEvent} from 'react';
import {GisError,type GisFeature,type GisLayer,type RasterReport,type RasterReportMethod} from './api';
import {useGis} from './projectModel';
import {ControlPoints} from './ControlPoints';
import {catalog} from './displayCrs';
import ProjectImport from './ProjectImport';
import {reportFile} from './projectTransfer';
import {canStretch,dual,fromVector,methods,metadata,native,rasterForm,vectorLimit,type Paint,type Raster,type Method} from './raster';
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
const projected=catalog.filter(c=>c.code!==4326);
function VectorFields({method,layers}:{method:Method;layers:GisLayer[]}){
  const usable=layers.filter(l=>l.readable&&(method!=='interpolate'||/point/i.test(l.geometryType)));
  const [id,choose]=useState(usable[0]?.id??'');
  const layer=usable.find(l=>l.id===id);
  return <>
    <label>Lớp vector · WGS 84<select name="vector_id" required value={id} onChange={e=>choose(e.target.value)}>
      {!usable.length&&<option value="">Chưa có lớp phù hợp</option>}
      {usable.map(l=><option key={l.id} value={l.id}>{l.name} · {l.geometryType}</option>)}</select></label>
    <label>{method==='interpolate'?'Trường cao độ z':'Trường giá trị'}<select name="field" key={id}>
      {method==='rasterize'&&<option value="">Giá trị 1</option>}
      {layer?.fields.map(f=><option key={f.id} value={f.id}>{f.name} · {f.type}</option>)}</select></label>
    {method==='interpolate'?<label>Thuật toán<select name="algorithm"><option value="idw">IDW</option><option value="tin">TIN</option></select></label>:
      <label><span><input type="checkbox" name="all_touched"/> Ghi mọi ô chạm hình</span></label>}
    <NumberField name="pixel_size" label="Cỡ điểm ảnh (m)" min={.01} max={100000} v={10}/>
    <label>Hệ tọa độ phẳng<select name="epsg">{projected.map(c=><option key={c.code} value={c.code}>EPSG:{c.code} · {c.name}</option>)}</select></label>
  </>;
}
const reportNames:Record<RasterReportMethod,string>={profile:'Mặt cắt',streams:'Dòng chảy',polygonize:'Đa giác hóa'};
function Preview({features}:{features:{geometry:{type:string;coordinates:unknown}}[]}){
  const lines=features.flatMap(f=>f.geometry.type==='LineString'?[f.geometry.coordinates as number[][]]:
    f.geometry.type==='Polygon'?f.geometry.coordinates as number[][][]:(f.geometry.coordinates as number[][][][]).flat());
  const box=lines.flat().reduce((b,[x,y])=>[Math.min(b[0],x),Math.min(b[1],y),Math.max(b[2],x),Math.max(b[3],y)],[Infinity,Infinity,-Infinity,-Infinity]);
  if(!lines.length)return <p>Không có đối tượng.</p>;
  const k=300/Math.max(box[2]-box[0],box[3]-box[1],1e-9);
  return <svg viewBox={'0 0 '+Math.max(1,(box[2]-box[0])*k)+' '+Math.max(1,(box[3]-box[1])*k)} role="img" aria-label="Xem trước kết quả">
    {lines.map((l,i)=><polyline key={i} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke"
      points={l.map(([x,y])=>((x-box[0])*k).toFixed(1)+','+((box[3]-y)*k).toFixed(1)).join(' ')}/>)}
  </svg>;
}
function Reports({row,busy,run}:{row:Raster;busy:boolean;run:(task:(signal:AbortSignal)=>Promise<void>)=>void}){
  const m=useGis();
  const [kind,choose]=useState<RasterReportMethod>('profile'),[result,show]=useState<RasterReport>(),[saving,save]=useState<File>();
  const write=m.doc.allowed&&!m.doc.dirty&&!m.busy;
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const v=new FormData(e.currentTarget),n=(k:string)=>Number(v.get(k));
    run(async signal=>{
      let line=m.feature?.geometry;
      if(kind==='profile'){
        if(!m.layer||!m.feature||m.selection.length>1||line?.type!=='LineString')throw Error('Chọn một đường trên bản đồ để lấy mặt cắt.');
        if(m.layer.meta.windowSource)line=(await m.gis.original(m.scope,m.layer.meta,m.feature.id,signal)).geometry;
      }
      const params=kind==='profile'?{line:line!.coordinates,step_m:n('step')}:kind==='streams'?{min_area_m2:n('area')}:undefined;
      const report=await m.gis.rasterReport(m.scope,kind,row.id,n('band'),params,signal);
      if(!signal.aborted)show(report);
    });
  }
  return <><form onSubmit={submit} aria-label="Báo cáo raster">
    <fieldset disabled={busy}>
      <label>Báo cáo<select value={kind} onChange={e=>{choose(e.target.value as RasterReportMethod);show(undefined)}}>
        {Object.entries(reportNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <NumberField name="band" label="Băng" v={1} min={1} max={row.output_bands??1}/>
      {kind==='profile'&&<NumberField name="step" label="Bước mẫu (m)" min={.001} max={100000} v={row.pixel_size?.[0]??10}/>}
      {kind==='streams'&&<NumberField name="area" label="Diện tích lưu vực tối thiểu (m²)" min={0} v={10000}/>}
      <button type="submit">Lập báo cáo</button>
    </fieldset>
    {kind==='profile'&&<small>Đường mặt cắt là đường đang chọn trên bản đồ.</small>}
    {result?.method==='profile'&&<details open><summary>{result.samples.length} mẫu · khoảng cách và cao độ</summary>
      <table aria-label="Mặt cắt"><thead><tr><th scope="col">Khoảng cách (m)</th><th scope="col">Cao độ (m)</th></tr></thead>
        <tbody>{result.samples.slice(0,1000).map((s,i)=><tr key={i}><td>{s.distance.toFixed(2)}</td><td>{s.elevation?.toFixed(2)??'NoData'}</td></tr>)}</tbody></table>
      {result.samples.length>1000&&<small>Hiện 1000 mẫu đầu.</small>}</details>}
    {result&&result.method!=='profile'&&<>
      <small>{result.geojson.features.length} {result.method==='streams'?'đoạn dòng chảy':'đa giác'} · WGS 84</small>
      <Preview features={result.geojson.features}/>
      <button type="button" disabled={!write||busy||!result.geojson.features.length}
        onClick={()=>save(reportFile(result.geojson,row.name+' '+reportNames[result.method]))}>Lưu thành lớp mới</button>
    </>}
  </form>
  {saving&&<ProjectImport title={row.name} file={saving} close={()=>save(undefined)}/>}</>;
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
      let vector:{features:GisFeature[];crs:number[]}|undefined;
      if(fromVector(method)){
        const layer=m.layers.find(r=>r.meta.id===values.get('vector_id'))?.meta;
        if(!layer)throw Error('Chọn lớp vector của dự án.');
        vector={features:[],crs:projected.map(c=>c.code)};
        let after:string|null=null;
        do{
          const page=await m.gis.features(m.scope,layer,after??undefined,signal);
          vector.features.push(...page.features);after=page.next;
        }while(after&&vector.features.length<=vectorLimit[method as keyof typeof vectorLimit]);
      }
      const data=rasterForm(values,file,clip,items,vector);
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
        <Reports key={row.id} row={row} busy={busy} run={run}/>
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
        {fromVector(method)?<VectorFields key={method} method={method} layers={m.layers.map(r=>r.meta)}/>:<>
        <label>Nguồn A<select value={source} name="source_id" onChange={e=>pick(e.target.value)}><option value="">GeoTIFF mới</option>{option}</select></label>
        {!source&&<label>{file?.name??'Chọn GeoTIFF dưới 8 MiB'}<input type="file" accept=".tif,.tiff" onChange={e=>upload(e.target.files?.[0])}/></label>}
        <NumberField name="band_a" label={method==='rgb'?'Đỏ · Băng A':'Băng A'} v={1} min={1} max={16}/></>}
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
