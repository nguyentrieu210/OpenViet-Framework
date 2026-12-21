import {reserve} from '../perf';
import {Studio} from './Studio';
import {OverlayPanel} from './OverlayPanel';
import {useEffect,useRef,useState,type ReactNode,type FormEvent} from 'react';
import {useGis} from './projectModel';
import {exchange} from './displayCrs';
import {fullLayer,options,type AnalysisResult,type Request} from './analysis';
import {distanceText,areaText} from './mapMeasure';

const modes=['Vùng chọn','VN-2000','Raster / DEM','Toàn lớp','Chồng lớp','Biên tập và tệp'];
const zones=exchange.filter(c=>c.vn);
export function Analysis({children}:{children:ReactNode}){
  const [mode,setMode]=useState(0);
  const m=useGis();
  return <>
    <div style={{display:'flex',gap:6,flexWrap:'wrap',padding:'12px 16px 0'}}>
      {modes.map((label,i)=><button type="button" key={label} aria-pressed={mode===i} onClick={()=>setMode(i)}>{label}</button>)}
    </div>
    <small style={{padding:"0 16px"}}>Tính bằng trình duyệt trên thiết bị này. Tệp mở từ máy không tải lên máy chủ.</small>
    {mode===5?<Studio key={m.reviewKey} scope={m.reviewKey}/>:mode===0?children:mode===4?<OverlayPanel/>:<Panel mode={mode} key={JSON.stringify([mode,m.scope.organizationId,m.scope.projectId,
      mode===3&&m.layers.map(l=>[l.meta.id,l.meta.readable,l.meta.processable,l.meta.contentRevision,l.meta.schemaRevision])])}/>}
  </>;
}
function Panel({mode}:{mode:number}){
  const m=useGis();
  const layers=m.layers.filter(l=>l.meta.readable&&l.meta.processable);
  const [op,setOp]=useState(0),[code,setCode]=useState(5899),[inverse,reverse]=useState(false);
  const zone=zones.find(z=>z.code===code)!;
  const [result,setResult]=useState<AnalysisResult>();
  const [progress,report]=useState(''),[error,warn]=useState('');
  const ref=useRef<AbortController|null>(null),canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>()=>ref.current?.abort(),[]);
  useEffect(()=>{
    const img=result?.preview;
    if(img&&canvas.current)canvas.current.getContext('2d')?.putImageData(img,0,0);
  },[result]);
  function reset(){setResult(undefined);warn('')}
  function cancel(){ref.current?.abort();ref.current=null;report('');warn('Đã hủy.')}
  function download(){
    if(!result?.image)return;
    const a=document.createElement('a');
    a.href=URL.createObjectURL(result.image);
    a.download=['band','ndvi','ndwi','difference','slope','aspect','hillshade'][op]+'.tif';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function run(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(ref.current)return;
    const values=new FormData(event.currentTarget),number=(key:string)=>Number(values.get(key));
    const c=new AbortController(),signal=c.signal;
    ref.current=c;reset();report('Đang chuẩn bị…');
    const lease=reserve('gis-analysis',1,1,mode===2);
    let worker:Worker|undefined;
    try{
      const w=new Worker(new URL('./analysis.worker.ts',import.meta.url),{type:'module'});
      worker=w;
      const compute=(input:Request)=>new Promise<AnalysisResult>((resolve,reject)=>{
        signal.throwIfAborted();
        const abort=()=>fail(Error('Đã hủy.'));
        const timer=setTimeout(()=>fail(Error('Quá thời gian xử lý một lượt. Hãy chia nhỏ dữ liệu.')),mode===2?180000:30000);
        function clear(){clearTimeout(timer);signal.removeEventListener('abort',abort)}
        function fail(e:Error){clear();reject(e)}
        signal.addEventListener('abort',abort,{once:true});
        w.onerror=w.onmessageerror=()=>fail(Error('Không chạy được WASM. Có thể dùng công cụ PostGIS.'));
        w.onmessage=({data})=>{
          if(data.progress){report(data.progress);return}
          clear();
          if(data.error)reject(Error(data.error));else resolve(data.result);
        };
        w.postMessage({...input,gpu:lease.gpu});
      });
      let output:AnalysisResult;
      if(mode===1)output=await compute({mode:'vn',x:number('x'),y:number('y'),central:zone.meridian??0,tm3:!!zone.tm3,inverse});
      else if(mode===2)output=await compute({mode:'grid',op,file:values.get('file') as File,a:number('a'),b:number('b'),metres:values.has('metres')});
      else{
        const layer=layers.find(l=>l.meta.id===values.get('layer'))?.meta;
        if(!layer||!m.doc.allowed)throw Error('Không đủ quyền xử lý lớp.');
        const s=await fullLayer(m.gis,m.scope,layer,signal,compute,n=>report('Đã đọc '+n+' / '+(layer.featureCount??'…')+' bản ghi'));
        output={message:(s.valid+s.empty+s.invalid)+' bản ghi · '+s.valid+' hợp lệ · '+s.empty+' rỗng · '+s.invalid+
          ' lỗi · '+s.vertices+' đỉnh · Tổng chiều dài và chu vi ≈ '+distanceText(s.metres)+' · Tổng diện tích ≈ '+areaText(s.area)};
      }
      if(!signal.aborted)setResult(output);
    }catch(e){if(!signal.aborted)warn(e instanceof Error?e.message:'Không tính được dữ liệu.')}
    finally{lease.release();worker?.terminate();if(ref.current===c){ref.current=null;report('')}}
  }
  const geographic=!inverse||!zone.meridian;
  return <section aria-label={modes[mode]} style={{display:'grid',gap:12}}>
    <form onSubmit={run} onChange={reset} style={{padding:0,display:'grid',gap:12}}>
      <fieldset disabled={!!progress} style={{display:'grid',gap:10,border:0,padding:0,minWidth:0}}>
        {mode===1?<><label>Hệ VN-2000<select name="crs" value={code} onChange={e=>setCode(+e.target.value)}>
          {zones.map(z=><option key={z.code} value={z.code}>EPSG:{z.code} · {z.name}</option>)}</select></label>
          <label>Chiều chuyển<select value={+inverse} onChange={e=>reverse(!!+e.target.value)}>
            <option value="0">WGS84 → VN-2000</option><option value="1">VN-2000 → WGS84</option></select></label>
          <div key={code+'-'+inverse} style={{display:'flex',gap:12}}>
            <label>{geographic?'Kinh độ (°)':'Đông (m)'}<input required type="number" name="x" step="any"/></label>
            <label>{geographic?'Vĩ độ (°)':'Bắc (m)'}<input required type="number" name="y" step="any"/></label>
          </div><small>Chuyển 2D theo tham số dự án. Kiểm tra bằng mốc địa phương trước khi sử dụng cho địa chính.</small></>:
        mode===2?<><label>GeoTIFF trên thiết bị<input name="file" type="file" accept=".tif,.tiff" required/></label>
          <label>Phép tính<select name="gridOp" value={op} onChange={e=>setOp(+e.target.value)}>
            {options.map((v,i)=><option key={v} value={i}>{v}</option>)}</select></label>
          <label>Băng A<input type="number" name="a" min="1" required defaultValue={1}/></label>
          {op>0&&op<4&&<label>Băng B<input type="number" name="b" min="1" required defaultValue={2}/></label>}
          {op>=4&&<label><input type="checkbox" required name="metres"/> Tôi xác nhận giá trị cao độ gốc tính bằng mét</label>}
          <small>GeoTIFF hướng Bắc ≤ {((navigator as Navigator & {deviceMemory?:number}).deviceMemory??4)>=8?'512 MiB, 16 triệu ô':'256 MiB, 8 triệu ô'}. Dùng giá trị băng gốc. {op>=4?'DEM cần lưới chiếu mét. Bỏ biên và ô thiếu lân cận.':op===1||op===2?'Chọn A và B theo thứ tự trên để tính (A − B) / (A + B).':''}</small></>:
        <><label>Lớp nguồn<select name="layer" required defaultValue={m.layer?.meta.id}>
          {layers.map(({meta:l})=><option key={l.id} value={l.id}>{l.name} · {l.featureCount??'?'} bản ghi</option>)}</select></label>
          <small>Đọc toàn lớp theo trang 500 bản ghi, kể cả ngoài khung nhìn. Cộng từng hình hợp lệ trên mặt cầu, kể cả phần chồng lấn. Hình rỗng và hình lỗi được đếm riêng. Tối đa 20.000 đỉnh mỗi hình.</small></>}
      </fieldset>
      {progress?<button type="button" onClick={cancel}>Hủy xử lý</button>:<button type="submit" disabled={mode===3&&(!m.doc.allowed||!layers.length)}>Tính trên máy</button>}
    </form>
    {error&&<div role="alert">{error}</div>}
    <output role="status">{progress||result?.message}</output>
    {result?.preview&&<><canvas ref={canvas} style={{maxWidth:'100%',background:'#eee'}} width={result.preview.width} height={result.preview.height}/>
      <button onClick={download}>Tải GeoTIFF kết quả</button></>}
  </section>;
}
