import {useState} from 'react';
import {fromScreen, isPosition, project, mapPlane, unproject, type MapView, type MapSize, type XY} from './mapGeometry';

function Numeric({name,value,apply,unit}:{name:string;value:number;apply:(n:number)=>void;unit?:string}){
  const [entry,setEntry]=useState<string>();
  return <label className="ovg-number" title={name}>
    <input aria-label={name} inputMode="decimal" value={entry??String(value)}
      onFocus={e=>e.currentTarget.select()} onChange={e=>setEntry(e.currentTarget.value)}
      onKeyDown={e=>{
        e.stopPropagation();
        if(e.key==='Enter')e.currentTarget.blur();
        if(e.key==='Escape'){setEntry(undefined);e.currentTarget.value=String(value);e.currentTarget.blur()}
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){
          e.preventDefault();
          const dir=e.key==='ArrowUp'?1:-1;
          setEntry(undefined);
          apply(unit?value+dir*(e.shiftKey?15:1):value*(dir>0?.5:2));
        }
      }}
      onBlur={e=>{
        const raw=e.currentTarget.value.trim().replace(',','.');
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
export function MapReadout({view,size,pointer,bearing,pitch=0,rotate,snapping,setSnapping,change}:{
  view:MapView;size:MapSize;pointer:XY;bearing:number;pitch?:number;rotate:(v:number)=>void;
  snapping:boolean;setSnapping:(v:boolean)=>void;change:(v:MapView)=>void;
}){
  const [format,setFormat]=useState('degrees');
  const [mode,setMode]=useState('cursor');
  const center=unproject(view.center);
  const scale=Math.cos(center[1]*Math.PI/180)*view.resolution*96/.0254;
  const show=(p:XY)=>{
    if(!isPosition(p))return '—';
    if(format==='mercator')return project(p).map(n=>n.toFixed(1)).join(', ');
    if(format==='dms')return dms(p[0])+(p[0]<0?'W':'E')+' '+dms(p[1])+(p[1]<0?'S':'N');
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
  return <>
    <button type="button" className="ovg-magnet" aria-label="Bắt dính" aria-pressed={snapping} onClick={()=>setSnapping(!snapping)}
      title="Bắt dính đỉnh và cạnh khi vẽ, sửa hoặc đo (S)">
      <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M3 3h4v8a3 3 0 006 0V3h4v8a7 7 0 01-14 0ZM3 7h4m6 0h4" stroke="currentColor" strokeWidth="1.7" fill="none"/></svg>
      Bắt dính
    </button>
    <select aria-label="Hiển thị tọa độ" value={mode} onChange={e=>setMode(e.target.value)}>
      <option value="cursor">Con trỏ</option><option value="center">Tâm</option><option value="extent">Phạm vi</option>
    </select>
    <span className="ovg-map-position" title={text}>{text}</span>
    <select aria-label="Hệ tọa độ hiển thị" value={format} onChange={e=>setFormat(e.target.value)}>
      <option value="degrees">WGS 84</option><option value="dms">Độ phút giây</option><option value="mercator">EPSG:3857</option>
    </select>
    <span title="Tỷ lệ gần đúng tại tâm · 96 dpi">1 ∶</span>
    <Numeric name="Mẫu số tỷ lệ" value={Math.max(1,Math.round(scale))} apply={n=>{
      if(n>0)change({...view,resolution:Math.min(500000,Math.max(.005,view.resolution*n/scale))});
    }}/>
    <span title="Kéo chuột phải · Phím [ và ]">Xoay</span>
    <Numeric name="Góc xoay bản đồ" unit="°" value={bearing} apply={rotate}/>
  </>;
}
