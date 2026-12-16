import {catalog,conversion,outside,type Crs} from './displayCrs';
import {CrsPicker} from './CrsPicker';
import {scaleAt} from './displayScale';
import {useState,useEffect,useLayoutEffect,useId,useRef} from 'react';
import {fromScreen, isPosition, project, mapPlane, unproject, type MapView, type MapSize, type XY} from './mapGeometry';

function Numeric({name,value,apply,unit,disabled}:{disabled?:boolean;name:string;value:number;apply:(n:number)=>void;unit?:string}){
  const [entry,setEntry]=useState<string>();
  return <label className="ovg-number" data-unit={unit} title={name}>
    <input disabled={disabled} aria-label={name} inputMode="decimal" value={entry??String(value)}
      onFocus={e=>e.currentTarget.select()} onChange={e=>setEntry(e.currentTarget.value)}
      onKeyDown={e=>{
        e.stopPropagation();
        if(e.key==='Enter')e.currentTarget.blur();
        if(e.key==='Escape'){setEntry(undefined);e.currentTarget.value=String(value);e.currentTarget.blur()}
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){
          e.preventDefault();
          const dir=e.key==='ArrowUp'?1:-1;
          setEntry(undefined);
          apply(unit==="%"?value+dir*(e.shiftKey?1:10):unit?value+dir*(e.shiftKey?15:1):value*(dir>0?.5:2));
        }
      }}
      onBlur={e=>{
        const value=e.currentTarget.value.trim().replace(',','.');
        const raw=unit==='%'?value.replace(/%$/,''):value;
        if(entry!==undefined && raw && Number.isFinite(Number(raw)))apply(Number(raw));
        setEntry(undefined);
      }}/>
    {unit}
  </label>
}
function dms(value:number){
  const seconds=Math.round(Math.abs(value)*3600);
  return Math.floor(seconds/3600)+'°'+Math.floor(seconds%3600/60)+'′'+seconds%60+'″';
}
type Display={
  denominator:number;magnitude:number;changeMagnifier:(percent:number)=>void;
  locked:boolean;toggleLock:()=>void;paused:boolean;toggleRender:()=>void;canPause:boolean;progress:string;
};
export function MapReadout({projectCrs,crsRequest,display,preference,view,size,pointer,bearing,pitch=0,rotate,snapping,setSnapping,ortho,setOrtho,change}:{
  projectCrs?:number;crsRequest?:{code:number};display?:Display;preference?:string;view:MapView;size:MapSize;pointer:XY;bearing:number;pitch?:number;rotate:(v:number)=>void;
  ortho?:boolean;setOrtho?:(v:boolean)=>void;
  snapping:boolean;setSnapping:(v:boolean)=>void;change:(v:MapView)=>void;
}){
  const position=useRef<HTMLInputElement>(null);
  const menuId=useId();
  const [compact,setCompact]=useState(false);
  useLayoutEffect(()=>{
    const bar=position.current?.closest('.ovg-map-status');
    if(!bar||!display){setCompact(false);return}
    const measure=()=>setCompact(bar.clientWidth<630);
    const observer=new ResizeObserver(measure);
    measure();
    observer.observe(bar);
    return ()=>observer.disconnect();
  },[!!display]);
  const [picking,setPicking]=useState(false);
  const [recent,save]=useState<number[]>(()=>{
    if(!preference)return [];
    try{
      const ids=JSON.parse(localStorage.getItem(preference)??'[]');
      return Array.isArray(ids)?ids.filter(id=>catalog.some(c=>c.code===id)).slice(0,5):[];
    }catch{return []}
  });
  const crs=catalog.find(c=>c.code===(recent[0]??projectCrs))??catalog[0];
  const [sexagesimal,toggle]=useState(false);
  const [convert,setConvert]=useState<{code:number;run?:Awaited<ReturnType<typeof conversion>>}>();
  const [entry,setEntry]=useState<string>();
  const decimal=crs.code===4326&&!sexagesimal;
  function select(c:Crs){
    const next=[c.code,...recent.filter(id=>id!==c.code)].slice(0,5);
    save(next);setPicking(false);
    if(preference)try{localStorage.setItem(preference,JSON.stringify(next))}catch{/* unavailable */}
  }
  useEffect(()=>{
    if(!crsRequest)return;
    const next=catalog.find(c=>c.code===crsRequest.code);
    if(next)select(next);
  },[crsRequest]);
  useEffect(()=>{
    if(crs.code===4326)return;
    let active=true;
    conversion(crs).then(run=>{if(active)setConvert({code:crs.code,run})},
      ()=>{if(active)setConvert({code:crs.code})});
    return ()=>{active=false};
  },[crs]);

  const [mode,setMode]=useState('cursor');
  const center=unproject(view.center);
  const scale=display?.denominator??scaleAt(view);
  const show=(p:XY)=>{
    if(!isPosition(p))return '—';
    if(crs.code!==4326){
      if(outside(crs,p))return 'Ngoài múi chiếu đã chọn';
      if(convert?.code!==crs.code)return 'Đang đổi hệ…';
      if(!convert.run)return 'Chưa tải được phép chiếu';
      return convert.run(p).map(n=>n.toFixed(2)).join(', ')+' m';
    }
    if(sexagesimal)return dms(p[0])+(p[0]<0?'W':'E')+' '+dms(p[1])+(p[1]<0?'S':'N');
    return p.map(n=>n.toFixed(6)).join(', ');
  };
  function extent(){
    const {width:w,height:h}=size;
    const plane=mapPlane(size,bearing,pitch);
    const pts=([[0,0],[w,0],[0,h],[w,h]] as XY[]).map(p=>fromScreen(plane.ground(p),view,size));
    const x=pts.map(p=>p[0]),y=pts.map(p=>p[1]);
    return show([Math.min(...x),Math.min(...y)])+' – '+show([Math.max(...x),Math.max(...y)]);
  }
  const text=mode==='extent'?extent():show(mode==='cursor'?pointer:center);
  const controls=<>
    <button type="button" className="ovg-magnet" aria-label="Bắt dính" aria-pressed={snapping} onClick={()=>setSnapping(!snapping)}
      title="Bắt dính đỉnh và cạnh khi vẽ, sửa hoặc đo (S)">
      <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M3 3h4v8a3 3 0 006 0V3h4v8a7 7 0 01-14 0ZM3 7h4m6 0h4" stroke="currentColor" strokeWidth="1.7" fill="none"/></svg>
      Bắt dính
    </button>
    {setOrtho&&<button type="button" className="ovg-magnet" style={{marginLeft:0}} aria-label="Khóa trục ORTHO"
      aria-pressed={!!ortho} onClick={()=>setOrtho(!ortho)} title="ORTHO · Khóa ngang hoặc dọc khi vẽ và đo. Ưu tiên bắt dính và khóa đã nhập.">
      <svg width="15" height="15" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 2v13h13M3 10h5v5" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
      ORTHO
    </button>}
    <select aria-label="Hiển thị tọa độ" value={mode} onChange={e=>setMode(e.target.value)}>
      <option value="cursor">Con trỏ</option><option value="center">Tâm</option><option value="extent">Phạm vi</option>
    </select>
  </>;
  const coordinate=(
    <input ref={position} className="ovg-map-position" aria-label="Giá trị tọa độ" title={text}
      readOnly={!decimal||mode==='extent'} value={entry??text} onChange={e=>setEntry(e.target.value)}
      onFocus={e=>{setEntry(text);e.currentTarget.select()}} onBlur={()=>setEntry(undefined)}
      onKeyDown={e=>{
        if(e.key==='Escape')e.currentTarget.blur();
        if(e.key!=='Enter'||e.currentTarget.readOnly)return;
        const raw=e.currentTarget.value.trim().split(/[,\s]+/);
        const p=raw.map(Number) as XY;
        if(raw.length===2&&raw.every(Boolean)&&isPosition(p))change({...view,center:project(p)});
        e.currentTarget.blur();
      }}/>
  );
  const options=<>
    {crs.code===4326&&<button type="button" aria-label="Độ phút giây" title="Đổi độ thập phân và độ phút giây"
      className="ovg-unit" aria-pressed={sexagesimal} onClick={()=>toggle(!sexagesimal)}>{sexagesimal?'DMS':'0.0°'}</button>}
    <button type="button" aria-label="Hệ tọa độ hiển thị" title={crs.name} className="ovg-unit"
      onClick={()=>setPicking(true)}>EPSG:{crs.code}</button>
    {display&&<>
      <button type="button" className="ovg-unit ovg-lock" aria-label="Khóa tỷ lệ" aria-pressed={display.locked}
        title={display.locked?'Mở khóa tỷ lệ':'Khóa tỷ lệ khi thu phóng'} onClick={display.toggleLock}>
        <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="4" y="9" width="12" height="9" rx="2"/><path d={display.locked?'M6 9V6a4 4 0 0 1 8 0v3':'M6 9V6a4 4 0 0 1 8 0'}/>
        </svg>{compact&&(display.locked?'Mở khóa tỷ lệ':'Khóa tỷ lệ')}
      </button>
      {compact&&<span>Phóng đại</span>}
      <Numeric unit="%" name="Phóng đại bản đồ" value={Number((display.magnitude*100).toFixed(1))} apply={display.changeMagnifier}/>
    </>}
    <span className="ovg-rotation-title" title="Kéo chuột phải · Phím [ và ]">Xoay</span>
    <Numeric name="Góc xoay bản đồ" unit="°" value={bearing} apply={rotate}/>
  </>;
  return <>
    {!compact&&controls}
    {coordinate}
    <span title="Tỷ lệ gần đúng tại tâm · 96 dpi">1 ∶</span>
    <Numeric disabled={display?.locked} name="Mẫu số tỷ lệ" value={Math.max(1,Math.round(scale))} apply={n=>{
      if(n>0)change({...view,resolution:Math.min(500000,Math.max(.005,view.resolution*n/scale))});
    }}/>
    {compact?<div className="ovg-readout-options" id={menuId} popover="auto">
      {controls}{options}
    </div>:options}
    {display&&<label className="ovg-render" title={display.paused?'Vẽ lại bản đồ':'Tạm dừng vẽ bản đồ'}>
      <input type="checkbox" checked={!display.paused} disabled={!display.canPause} onChange={display.toggleRender}/>Render
    </label>}
    {compact&&<button type="button" className="ovg-unit" aria-label="Tùy chọn bản đồ" title="Tùy chọn bản đồ"
      popoverTarget={menuId} onClick={event=>{
        const menu=document.getElementById(menuId);
        const rect=event.currentTarget.getBoundingClientRect();
        if(menu){
          menu.style.right=Math.max(4,window.innerWidth-rect.right)+'px';
          menu.style.bottom=window.innerHeight-rect.top+5+'px';
        }
      }}>•••</button>}
    {display?.progress&&!display.paused&&<span className="ovg-progress" role="status">{display.progress}</span>}
    {picking&&<CrsPicker current={crs} recent={recent} choose={select} close={()=>setPicking(false)}/>}
  </>;
}
