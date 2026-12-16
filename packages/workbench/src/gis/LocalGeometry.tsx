import {Analysis} from "./AnalysisPanel";
import {useEffect,useState} from 'react';
import type {GisLayer} from './api';
import {packPath} from './packPath';
import {useGis} from './projectModel';
import {readShape,type Shape} from './mapGeometry';
import {areaText,distanceText} from './mapMeasure';

const actions = {
  measure:'Đo chiều dài và diện tích', validate:'Kiểm tra hình học', project:'Tọa độ điểm EPSG:3857',
  buffer:'Tạo vùng đệm', clip:'Cắt theo vùng', intersection:'Lấy phần giao', union:'Hợp vùng',
};
type Action = keyof typeof actions;
const errors:Record<string,string> = {
  limit:'Vượt giới hạn dữ liệu.', input:'Cần hình học 2D hợp lệ.', invalid:'Hình học không hợp lệ.',
  point:'Chọn một điểm.', polygon:'Chọn hai vùng, hoặc đường rồi vùng để cắt.',
  distance:'Bán kính phải lớn hơn 0 và không quá 5.000 m.', extent:'Vượt phạm vi tính cục bộ.',
  timeout:'Quá 10 giây.', runtime:'Không chạy được WebAssembly trên trình duyệt này.',
};
type Result = {metres:number;squareMetres:number;invalid:number;mercator?:number[];
  type?:string;coordinates?:unknown[];error?:string};

function compute(items:Shape[],op:Action,distance:number,signal:AbortSignal):Promise<Result>{
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./localGeometry.worker.ts',import.meta.url),{type:'module'});
    const timer=setTimeout(()=>reject('timeout'),10000);
    signal.addEventListener('abort',()=>{
      clearTimeout(timer);
      worker.terminate();
      reject('cancel');
    },{once:true});
    worker.onerror=()=>reject('runtime');
    worker.onmessageerror=()=>reject('runtime');
    worker.onmessage=({data})=>data.error?reject(data.error):resolve(data);
    if(op==='measure'&&items.length===1&&items[0].lines.length===1){
      const packet=packPath(items[0].lines[0]);
      worker.postMessage(packet,[packet]);
    }else worker.postMessage({items,op,distance});
  });
}

export function LocalGeometry(){return <Analysis><SelectedGeometry/></Analysis>}
function SelectedGeometry(){
  const m=useGis();
  const selection=m.selection.length?m.selection:m.selected?[m.selected]:[];
  const selected=selection.length>100?[]:selection.map(p=>{
    const layer=m.layers.find(l=>l.meta.id===p.layerId&&l.meta.readable&&l.meta.processable);
    const geometry=layer?.features.find(f=>f.id===p.featureId)?.geometry;
    return {layer:layer?.meta,name:layer?.meta.name+' · '+p.featureId,geometry,revision:layer?.meta.contentRevision};
  });
  if(!selection.length||selected.length!==selection.length||selected.some(f=>!f.geometry)||!m.doc.allowed)
    return <section>Chọn từ 1 đến 100 đối tượng đã tải trên các lớp được phép xử lý rồi mở lại công cụ.</section>;
  return <Calculator key={JSON.stringify([m.scope.projectId,selection,selected.map(f=>[f.revision,f.layer?.schemaRevision,f.layer?.canExport,f.layer?.sourceId])])}
    entries={selected}/>;
}

function Calculator({entries}:{entries:{layer?:GisLayer;name:string;geometry:Parameters<typeof readShape>[0]|undefined}[]}){
  const m=useGis();
  const [op,choose]=useState<Action>('measure');
  const [distance,setDistance]=useState('100');
  const [active,setActive]=useState<AbortController>();
  const [message,show]=useState('');
  const [output,save]=useState<Result>();
  const [reverse,flip]=useState(false);
  useEffect(()=>()=>active?.abort(),[active]);
  async function download(){
    if(!output)return;
    const c=new AbortController();
    setActive(c);
    try{
      for(const {layer} of entries){
        if(!layer?.canExport)throw Error();
        const live=await m.gis.resolveSource(m.scope,layer.id,c.signal);
        c.signal.throwIfAborted();
        if(!live.readable||!live.canExport||live.sourceId!==layer.sourceId||
           live.contentRevision!==layer.contentRevision||live.schemaRevision!==layer.schemaRevision)throw Error();
      }
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([JSON.stringify(output)],{type:'application/geo+json'}));
      link.download=op+'.geojson';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch{if(!c.signal.aborted)show('Không xác minh được quyền hoặc phiên bản nguồn. Hãy tải lại lớp.')}
    finally{setActive(undefined)}
  }
  function reset(){show('');save(undefined)}
  const pair=['clip','union','intersection'].includes(op);
  const order=reverse&&pair?[...entries].reverse():entries;
  const any=op==='measure'||op==='validate';
  async function run(){
    reset();
    const controller=new AbortController();
    setActive(controller);
    try{
      let vertices=0;
      const items=order.map(entry=>{
        const shape=readShape(entry.geometry??null);
        if(!shape)throw 'input';
        for(const path of [shape.points,...shape.lines,...shape.polygons.flat()]){
          vertices+=path.length;
          if(vertices>(any?20000:5000))throw 'limit';
          if(path.some(p=>p.length!==2))throw 'input';
        }
        return shape;
      });
      const mid=Math.ceil(items.length/2);
      const chunks=any&&items.length>1&&navigator.hardwareConcurrency>1?[items.slice(0,mid),items.slice(mid)]:[items];
      const results=await Promise.all(chunks.map(chunk=>compute(chunk,op,Number(distance),controller.signal)));
      if(controller.signal.aborted)return;
      const first=results[0];
      if(op==='measure'){
        const length=results.reduce((a,b)=>a+b.metres,0),area=results.reduce((a,b)=>a+b.squareMetres,0);
        show('Tổng chiều dài và chu vi ≈ '+distanceText(length)+' · Tổng diện tích ≈ '+areaText(area));
      }else if(op==='validate')show('Hình không hợp lệ · '+results.reduce((a,b)=>a+b.invalid,0)+' / '+items.length);
      else if(first.mercator)show('EPSG:3857 · X '+first.mercator[0].toFixed(3)+' m · Y '+first.mercator[1].toFixed(3)+' m');
      else if(first.coordinates?.length){
        show('Kết quả · '+first.coordinates.length+' phần · WGS84');
        save(first);
      }else show('Kết quả rỗng.');
    }catch(e){
      if(!controller.signal.aborted)show((errors[String(e)]??errors.runtime)+' Có thể dùng PostGIS cho toàn lớp.');
    }finally{controller.abort();setActive(undefined)}
  }
  return <section aria-label="Tính trên máy" style={{display:'grid',gap:12}}>
    <strong>{entries.length} đối tượng đã chọn · Không ghi vào dự án</strong>
    <label>Phép tính <select disabled={!!active} value={op} onChange={e=>{reset();choose(e.target.value as Action)}}>
      {Object.entries(actions).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    {pair&&entries.length===2&&<div>{order[0].name} → {order[1].name} <button disabled={!!active} onClick={()=>{reset();flip(!reverse)}}>Đảo thứ tự</button></div>}
    {op==='buffer'&&<label>Bán kính (m) <input type="number" min="0" max="5000" disabled={!!active}
      value={distance} onChange={e=>{reset();setDistance(e.target.value)}}/></label>}
    <small>{any?'Tối đa 20.000 đỉnh. Số đo mặt cầu là ước tính, cộng riêng từng hình.':
      op==='project'?'Chọn một điểm WGS84.':op==='buffer'?'Một hình trong 0,1° mỗi chiều, vĩ độ ±60°. Vùng đệm xấp xỉ, tối đa 5.000 m và 5.000 đỉnh đầu vào.':
      'Hai hình trong 1° mỗi chiều, tối đa 5.000 đỉnh. Cắt đường hoặc vùng theo vùng thứ hai. Giao và hợp chỉ nhận vùng.'}</small>
    <div className="ovg-create-actions">
      {output&&!active&&entries.every(e=>e.layer?.canExport)&&<button onClick={download}>Tải GeoJSON chỉ gồm hình học</button>}
      {active?<button onClick={()=>{active.abort();show('Đã hủy.')}}>Hủy tính</button>:
        <button disabled={!any&&entries.length!==(pair?2:1)} onClick={run}>Tính trên máy</button>}
    </div>
    <output role="status">{active?'Đang tính…':message}</output>
  </section>;
}
