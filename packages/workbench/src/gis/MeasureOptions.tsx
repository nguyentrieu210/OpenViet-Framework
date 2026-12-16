import {createContext,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {catalog} from './displayCrs';
import {sphere,surveyMethod,unavailable,unitFormat,type Method,type Units} from './mapMeasure';

export type Measuring=Method & ReturnType<typeof unitFormat>;
export const original:Measuring={...sphere,...unitFormat('auto')};
type Control={metric:Measuring;mode:string;unit:Units;project:number;choose?:(mode:string,unit:Units)=>void};
const Context=createContext<Control>({metric:original,mode:'sphere',unit:'auto',project:4326});
export function MeasureProvider({scope,project,children}:{scope:string;project:number;children:ReactNode}){
  const [pref,set]=useState({scope,mode:'sphere',unit:'auto' as Units});
  const {mode,unit}=pref.scope===scope?pref:{mode:'sphere',unit:'auto' as const};
  const [result,receive]=useState<{id:string;method:Method}>();
  useEffect(()=>{
    if(mode==='sphere')return;
    let live=true;
    surveyMethod(mode).then(method=>{if(live)receive({id:mode,method})},()=>{
      if(live)receive({id:mode,method:{name:'Lỗi đo',description:'Không tải được phép đo',path:()=>unavailable('Không tải được phép đo. Chọn lại phương pháp.')}});
    });
    return ()=>{live=false};
  },[mode]);
  const metric=useMemo<Measuring>(()=>{
    const method:Method=mode==='sphere'?sphere:result?.id===mode?result.method:
      {name:'Đang tải…',description:'Đang tải phép đo',path:()=>unavailable('Đang tải phép đo…')};
    return {...method,...unitFormat(unit)};
  },[mode,result,unit]);
  return <Context.Provider value={{mode,unit,project,metric,choose:(mode,unit)=>set({scope,mode,unit})}}>{children}</Context.Provider>;
}
export const useMetric=()=>useContext(Context).metric;
export function MeasureOptions(){
  const {mode,unit,project,metric,choose}=useContext(Context);
  const root=useRef<HTMLDivElement>(null);
  const [open,show]=useState(false);
  useEffect(()=>{
    if(!open)return;
    const close=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))show(false)};
    const doc=root.current!.ownerDocument;
    doc.addEventListener('pointerdown',close,true);
    return ()=>doc.removeEventListener('pointerdown',close,true);
  },[open]);
  if(!choose)return null;
  return <div className="ovg-measure-mode" ref={root} onKeyDown={event=>{
    if(event.key==='Escape'&&open){event.stopPropagation();show(false);root.current?.querySelector('button')?.focus()}
  }}>
    <button type="button" aria-label="Thiết lập phép đo" title={metric.description} aria-expanded={open}
      onClick={()=>show(!open)}>{metric.name} ▾</button>
    {open&&<div role="group" aria-label="Tùy chọn đo">
      <label>Phương pháp<select value={mode} onChange={e=>choose(e.target.value,unit)}>
        <option value="sphere">Mặt cầu · 6 371 008,8 m</option>
        <option value="wgs84">Ellipsoid WGS 84</option>
        <optgroup label="Đo phẳng theo mét">{catalog.filter(c=>c.code!==4326)
          .sort((a,b)=>Number(b.code===project)-Number(a.code===project))
          .map(c=><option key={c.code} value={c.code}>{c.code===project?'Dự án · ':''}EPSG:{c.code} · {c.name}</option>)}</optgroup>
      </select></label>
      <label>Đơn vị<select value={unit} onChange={e=>choose(mode,e.target.value as Units)}>
        <option value="auto">Tự động</option><option value="metric">m · m²</option>
        <option value="ha">m · ha</option><option value="km">km · km²</option>
      </select></label>
      <small>{metric.description}</small>
      <small>Chỉ đổi số đo hiển thị. Khóa dựng hình vẫn dùng mặt cầu.</small>
    </div>}
  </div>;
}
