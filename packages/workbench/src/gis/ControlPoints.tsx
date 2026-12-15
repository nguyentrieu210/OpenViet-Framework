import {useState} from 'react';
import {useGis} from './projectModel';
import {GisError,type GisGeometry,type GisLayer,type ShapeOperation} from './api';
import {Compare} from './GeometryReview';
import {sha,inspect,checkedSolution,fit,warp,parsePoints,type Fit} from './controlPoints';
import {limit} from './raster';

type Plan={before:GisGeometry[];after:GisGeometry[];ops:ShapeOperation[];layer:GisLayer;id:string};
type Outcome={rms:number;residuals:number[];file?:File;plan?:Plan};
type Props={run:(task:(signal:AbortSignal)=>Promise<void>)=>void;busy:boolean;useFile:(f:File)=>void;close:()=>void};
export function ControlPoints({run,busy,useFile,close}:Props){
  const m=useGis();
  const [vector,mode]=useState(false),[method,model]=useState<Fit>('affine');
  const [raw,write]=useState(''),[image,setImage]=useState<ReturnType<typeof inspect>&{file:File}>();
  const [result,show]=useState<Outcome>(),[pending,retain]=useState(false);
  const layer=m.layer?.meta;
  const chosen=m.selection.length?m.selection:m.selected?[m.selected]:[];
  const editable=!!layer?.canGeometry&&layer.nativeCrs===4326&&m.doc.allowed&&!m.doc.dirty&&!m.busy&&
    !m.prefs.get(layer.id)?.locked&&chosen.length>0&&chosen.length<=16&&chosen.every(v=>v.layerId===layer.id);
  function preview(file?:File){
    setImage(undefined);show(undefined);write('');
    if(!file)return;
    run(async signal=>{
      if(!file.size||file.size>limit||!/[.]tiff?$/i.test(file.name))throw Error('Chọn TIFF dưới 8 MiB.');
      const data=new FormData();data.set('file',file,'input.tif');data.set('mode','inspect');
      const hash=await sha(file);
      const raw=await m.gis.computeRaster(m.scope,'georeference',data,signal);
      if(!signal.aborted)setImage({...inspect(raw,hash),file});
    });
  }
  function solve(){
    show(undefined);
    run(async signal=>{
      if(vector){
        if(!layer||!editable)return;
        const fitted=fit(parsePoints(raw));
        const before:GisGeometry[]=[],after:GisGeometry[]=[],ops:ShapeOperation[]=[];
        for(const {featureId} of chosen){
          const f=layer.windowSource?await m.gis.original(layer,layer,featureId,signal):m.layer?.features.find(v=>v.id===featureId);
          if(!f?.geometry||f.geometry.type!==layer.geometryType)throw Error('Cần nạp hình gốc của đối tượng.');
          const geometry=warp(f.geometry,fitted.apply);
          before.push(f.geometry);after.push(geometry);ops.push({kind:'update',geometry,id:featureId});
        }
        show({rms:fitted.rms,residuals:fitted.residuals,plan:{before,after,ops,layer,id:crypto.randomUUID()}});
      }else if(image){
        const points=parsePoints(raw,method,[image.width,image.height]);
        const data=new FormData();
        data.set('mode','solve');data.set('file',image.file,'input.tif');data.set('model',method);
        data.set('warp','nearest');data.set('source_sha256',image.hash);data.set('epsg','4326');data.set('points',JSON.stringify(points));
        const solution=await checkedSolution(await m.gis.computeRaster(m.scope,'georeference',data,signal),image.hash,points,method);
        if(!signal.aborted)show(solution);
      }
    });
  }
  function save(plan:Plan){
    const {layer:l,ops,id}=plan;
    if(!pending&&(!editable||!window.confirm('Ghi hình mới cho '+ops.length+' đối tượng trong '+l.name+'?')))return;
    run(async signal=>{
      if(pending){
        if(!await m.gis.geometryReceipt(l,ops,id,signal))throw Error('Chưa thấy giao dịch. Kiểm tra lịch sử trước khi thực hiện lại.');
      }else{
        const live=await m.gis.resolveSource(l,l.id,signal);
        if(!live.canGeometry||live.contentRevision!==l.contentRevision||live.schemaRevision!==l.schemaRevision||
          live.sourceId!==l.sourceId||live.nativeCrs!==4326||layer?.id!==l.id)throw Error('Nguồn đã đổi. Hãy xem lại trước khi ghi.');
        retain(true);
        try{await m.gis.saveGeometryPlan(live,ops,id,'Nắn tọa độ theo điểm khống chế',signal)}
        catch(e){if(e instanceof GisError&&e.status>=400&&e.status<500&&e.status!==408)retain(false);throw e}
      }
      if(!signal.aborted){m.refresh();close()}
    });
  }
  return <div className="ovg-raster-columns">
    <div>
      <fieldset disabled={busy||pending}>
        <label>Đối tượng nắn<select value={vector?'vector':'image'} onChange={e=>{mode(e.target.value==='vector');show(undefined);write('')}}>
          <option value="image">Ảnh TIFF</option><option value="vector">Vector đã chọn</option>
        </select></label>
        {vector?<p>{editable?chosen.length+' đối tượng · '+layer?.name:'Chọn 1–16 đối tượng trong một lớp WGS 84 có quyền sửa.'}</p>:<>
          <label>Đọc ảnh trên máy chủ<input type="file" accept=".tif,.tiff" onChange={e=>preview(e.target.files?.[0])}/></label>
          <label>Phép nắn<select value={method} onChange={e=>{model(e.target.value as Fit);show(undefined)}}>
            <option value="affine">Affine</option><option value="poly2">Đa thức bậc 2</option>
            <option value="poly3">Đa thức bậc 3</option><option value="tps">Spline tấm mỏng</option>
          </select></label>
        </>}
        <label>{vector?'X Y nguồn':'Cột hàng ảnh'} → kinh độ vĩ độ WGS 84
          <textarea aria-label="Điểm khống chế" rows={7} spellCheck={false} placeholder="0 0 106.10 10.20" value={raw}
            onChange={e=>{write(e.target.value);show(undefined)}}/></label>
        <small>Mỗi dòng một điểm, phân tách bằng khoảng trắng. Dùng dấu chấm thập phân.</small>
        <button disabled={vector?!editable:!image} onClick={solve}>Tính sai số</button>
      </fieldset>
    </div>
    <div>
      {!vector&&image&&<><small>{image.width} × {image.height} · {image.bands} băng. Bấm ảnh để chèn tọa độ nguồn.</small>
        <img alt="Ảnh khống chế" src={'data:image/png;base64,'+image.png} onClick={e=>{
          if(busy)return;
          const b=e.currentTarget.getBoundingClientRect();
          const x=(e.clientX-b.left)*image.width/b.width,y=(e.clientY-b.top)*image.height/b.height;
          write(raw.trim()+(raw.trim()?'\n':'')+x.toFixed(3)+' '+y.toFixed(3)+' ');show(undefined);
        }}/></>}
      {result&&<>
        <strong>RMS · {result.rms.toPrecision(5)} {vector?'độ':'px'}</strong>
        <small>Kiểm tra thêm bằng điểm độc lập trước khi lưu.</small>
        {result.plan&&<Compare before={result.plan.before} after={result.plan.after}/>}
        {result.residuals.map((v,i)=><div className="ovg-gcp-row" key={i}>Điểm {i+1} · {v.toPrecision(5)}
          <button disabled={pending||busy} onClick={()=>{
            if(window.confirm('Loại điểm '+(i+1)+' và tính lại sai số?')){
              write(raw.split(/\r?\n/).filter(s=>s.trim()).filter((_,k)=>k!==i).join('\n'));show(undefined);
            }
          }}>Loại</button></div>)}
        {result.plan&&<button disabled={busy||!pending&&!editable} onClick={()=>save(result.plan!)}>{pending?'Đối soát lần ghi':'Ghi hình đã nắn'}</button>}
        {result.file&&<button disabled={busy||result.file.size>limit} onClick={()=>useFile(result.file!)}>Dùng ảnh đã nắn làm nguồn</button>}
        {result.file&&result.file.size>limit&&<small>Ảnh đã nắn vượt giới hạn tải của gateway.</small>}
      </>}
    </div>
  </div>;
}
