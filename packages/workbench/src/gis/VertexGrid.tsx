import {useEffect,useMemo,useRef,useState} from 'react';
import {IconClose,IconLocation} from '@arco-design/web-react/icon';
import {type GisGeometry} from './api';
import {isPosition,type DrawKind,type XY} from './mapGeometry';
import {useMetric} from './MeasureOptions';
import {moveXY,neighbours,pathsOf,type VertexPath} from './vertexPaths';
import './vertexGrid.css';

const step=32;
const formatted=(n:number)=>String(n);
function exact(text:string){
  const value=text.trim().replace(',','.');
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)?Number(value):NaN;
}
type Action=(i:number,p:XY,insert:boolean)=>void;
type GridProps={path:VertexPath;active:number;select:(n:number)=>void;locate?:(p:XY)=>void;
  apply?:Action;drop?:(n:number)=>void;insert?:boolean;blocked?:string};

function Position({index,p,apply,insert,drop}:{
  index:number;p:XY;apply:Action;insert?:boolean;drop?:(n:number)=>void;
}){
  const [x,setX]=useState(formatted(p[0])),[y,setY]=useState(formatted(p[1]));
  const [error,warn]=useState('');
  const target:XY=[exact(x),exact(y)];
  const valid=isPosition(target),changed=target[0]!==p[0]||target[1]!==p[1];
  const save=(add:boolean)=>{
    if(!valid||!changed)return;
    try{apply(index,target,add);warn('')}catch(e){warn((e as Error).message)}
  };
  return <div className="ovg-v-position" onKeyDown={event=>{
    if(event.key==='Enter'&&event.target instanceof HTMLInputElement&&!event.nativeEvent.isComposing){
      event.preventDefault();event.stopPropagation();save(false);
    }
  }}>
    <label>X · Kinh độ<input inputMode="decimal" maxLength={48} value={x} onChange={e=>{setX(e.target.value);warn('')}}/></label>
    <label>Y · Vĩ độ<input inputMode="decimal" maxLength={48} value={y} onChange={e=>{setY(e.target.value);warn('')}}/></label>
    {(!valid||error)&&<small role="alert">{valid?error:'Kinh độ từ −180 đến 180°, vĩ độ từ −85,05112878 đến 85,05112878°.'}</small>}
    <div>
      {drop&&<button type="button" onClick={()=>drop(index)}>Xóa đỉnh {index+1}</button>}
      {insert&&<button type="button" disabled={!valid||!changed} onClick={()=>save(true)}>Chèn sau</button>}
      <button type="button" className="ovg-v-primary" disabled={!valid||!changed} onClick={()=>save(false)}>Đổi tọa độ</button>
    </div>
  </div>;
}

function Grid({path,active,select,locate,apply,drop,insert,blocked}:GridProps){
  const {points,closed}=path;
  const count=points.length-Number(closed&&!path.openRing);
  const current=active>=0&&active<count?active:0;
  const start=Math.floor(current/step)*step;
  const area=useRef<HTMLDivElement>(null);
  const metric=useMetric(),p=points[current];
  const {previous,next}=neighbours(path,current);
  const distance=(to:XY)=>{
    const value=metric.path([p,to],false);
    return Number.isFinite(value.metres)?metric.distance(value.metres):'—';
  };
  useEffect(()=>{
    const box=area.current,child=box?.querySelector<HTMLElement>('[aria-pressed=true]');
    if(box&&child){
      const dy=child.getBoundingClientRect().top-box.getBoundingClientRect().top;
      if(dy<0||dy+child.offsetHeight>box.clientHeight)box.scrollTop+=dy-(box.clientHeight-child.offsetHeight)/2;
    }
  },[current,count]);
  if(!p||count<=0)return <p>Chưa có đỉnh.</p>;
  return <>
    <div className="ovg-v-nav">
      <label>Đỉnh <input type="number" aria-label="Số thứ tự đỉnh" min={1} max={count} key={current}
        defaultValue={current+1} onKeyDown={e=>{
          if(e.key==='Enter'){e.stopPropagation();e.preventDefault();e.currentTarget.blur()}
        }} onBlur={e=>{
          const n=e.target.valueAsNumber;
          if(Number.isInteger(n)&&n>=1&&n<=count)select(n-1);
          else e.target.value=String(current+1);
        }}/></label> / {count}
      <button type="button" aria-label="Đỉnh trước" disabled={!current} onClick={()=>select(current-1)}>‹</button>
      <button type="button" aria-label="Đỉnh tiếp" disabled={current+1===count} onClick={()=>select(current+1)}>›</button>
      {locate&&<button type="button" aria-label="Đến đỉnh" title="Đến đỉnh" onClick={()=>locate(p)}><IconLocation/></button>}
    </div>
    <div className="ovg-v-head"><span>#</span><span>X · Kinh độ</span><span>Y · Vĩ độ</span></div>
    <div ref={area} className="ovg-v-list">
      {points.slice(start,Math.min(count,start+step)).map((v,n)=>
        <button key={start+n} type="button" aria-label={'Đỉnh '+(start+n+1)} aria-pressed={start+n===current}
          onClick={()=>select(start+n)} title={v.join(' · ')}>
          <span>{start+n+1}</span><span>{formatted(v[0])}</span><span>{formatted(v[1])}</span>
        </button>)}
    </div>
    {(previous||next)&&<div className="ovg-v-lengths" title={metric.description}>
      {previous&&<span>Cạnh trước {distance(previous)}</span>}{next&&<span>Cạnh sau {distance(next)}</span>}
    </div>}
    {p.length>2&&<small>Thành phần bổ sung · {p.slice(2).join(' · ')}</small>}
    {blocked?<small>{blocked}</small>:apply&&<Position key={current+':'+p.join('/')} index={current} p={p} apply={apply} insert={insert} drop={drop}/>}
  </>;
}

export function DraftVertices({kind,vertices,close,...props}:Omit<GridProps,'path'>&{kind:DrawKind;vertices:XY[];close:()=>void}){
  return <aside className="ovg-vertices ovg-v-map" aria-label="Bảng đỉnh bản nháp"
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close()}}}>
    <div className="ovg-v-title"><strong>Bảng đỉnh · WGS 84</strong>
      <button type="button" aria-label="Đóng bảng đỉnh" onClick={close}><IconClose/></button></div>
    <Grid path={{points:vertices,part:0,ring:0,isolated:kind==='Point',closed:kind==='Polygon'&&vertices.length>2,openRing:true}} {...props}/>
  </aside>;
}

export function GeometryVertices({geometry,locate,move}:{
  geometry:GisGeometry;locate?:(p:XY)=>void;move?:(g:GisGeometry)=>void;
}){
  const [expanded,toggle]=useState(false),[index,pick]=useState(0),[active,select]=useState(0);
  const paths=useMemo(()=>expanded?pathsOf(geometry):[],[geometry,expanded]);
  const path=paths[index]??paths[0];
  const editable=useMemo(()=>!!move&&paths.every(row=>row.points.every(p=>p.length===2)),[!!move,paths]);
  return <details className="ovg-tech ovg-v-saved" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>Tọa độ WGS 84</summary>
    {expanded&&(path?<div className="ovg-vertices">
      {paths.length>1&&<select aria-label="Phần và vòng" value={paths.indexOf(path)} onChange={e=>{pick(Number(e.target.value));select(0)}}>
        {paths.map((s,i)=><option key={i} value={i}>Phần {s.part+1}{s.closed?(s.ring?' · Vòng trong '+s.ring:' · Vòng ngoài'):''}</option>)}
      </select>}
      <Grid key={index} path={path} active={active} select={select} locate={locate}
        apply={editable?(i,p)=>move!(moveXY(geometry,paths.indexOf(path),i,p)):undefined}/>
    </div>:<small>Không đọc được tọa độ trong phạm vi bản đồ.</small>)}
  </details>;
}
