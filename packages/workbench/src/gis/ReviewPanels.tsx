import {Suspense,useCallback,useContext,useEffect,useMemo,useRef,useState} from 'react';
import type {IDockviewPanelProps} from 'dockview-react';
import {useWorkbench} from '../WorkbenchContext';
import {SpatialTools} from '../SpatialTools';
import {GisError,type GisFeature} from './api';
import {GisMap,type GisMapLayer} from './GisMap';
import {isPosition,readShape,type XY} from './mapGeometry';
import {useGis} from './projectModel';
import type {LayerState} from './useProject';
import type {Camera} from './useMapDocument';
import {completeSeries,eligible,maxRows,timeline,type Period} from './timeSeries';
import './review.css';

function budget(layers:GisMapLayer[]){
  let vertices=0,count=0;
  if(layers.length>100)return 'Chỉ so sánh tối đa 100 lớp.';
  for(const layer of layers){
    count+=layer.features.length;
    if(count>maxRows)return 'Chỉ hỗ trợ tối đa 5.000 đối tượng.';
    for(const item of layer.features){
      const shape=readShape(item.geometry);
      if(!shape)return 'Hình học không hỗ trợ trong lớp '+layer.name+'.';
      vertices+=shape.points.length;
      for(const line of shape.lines)vertices+=line.length;
      for(const polygon of shape.polygons)for(const ring of polygon)vertices+=ring.length;
      if(vertices>200000)return 'Quá 200.000 đỉnh. Hãy giảm phạm vi hiển thị.';
    }
  }
  return '';
}

type Options={order:string[];hidden:string[];follow:boolean;camera?:Camera};
function preferences(key:string|undefined,ids:string[]):Options{
  const fallback={order:ids,hidden:[],follow:false};
  if(!key)return fallback;
  try{
    const data=JSON.parse(localStorage.getItem(key)??'null');
    if(!data)return fallback;
    const clean=(value:unknown)=>Array.isArray(value)?[...new Set(value.filter((id):id is string=>ids.includes(id)))]:[];
    const c=data.camera;
    const camera=c&&isPosition(c.center)&&Number.isFinite(c.resolution)&&c.resolution>=.005&&c.resolution<=500000
      &&Number.isFinite(c.pitch)&&c.pitch>=0&&c.pitch<=60&&Number.isFinite(c.bearing)&&Math.abs(c.bearing)<=360
      ?{center:[c.center[0],c.center[1]] as XY,resolution:c.resolution,pitch:c.pitch,bearing:c.bearing}:undefined;
    return {order:[...new Set([...clean(data.order),...ids])],hidden:clean(data.hidden),follow:data.follow===true,camera};
  }catch{return fallback}
}

type SurfaceProps={layers:GisMapLayer[];series?:GisFeature[];scope:string};
function ReviewMap({layers,series,scope}:SurfaceProps){
  const {doc,reviewKey}=useGis();
  const key=reviewKey&&reviewKey+':'+scope;
  const Background=useContext(SpatialTools)?.cartography?.background;
  const ids=layers.map(l=>l.id);
  const [prefs,set]=useState(()=>preferences(key,ids));
  const [camera,change]=useState(prefs.camera??(series?undefined:doc.live.current??undefined));
  const live=useRef(camera);
  const capture=useCallback((center:XY,resolution:number,bearing:number,pitch:number)=>{
    live.current={center,resolution,bearing,pitch};
  },[]);
  const {follow,hidden}=prefs;
  useEffect(()=>{
    if(follow)return doc.subscribe(change);
  },[follow,doc.subscribe]);
  useEffect(()=>{
    const save=()=>{
      if(key)try{localStorage.setItem(key,JSON.stringify({...prefs,camera:live.current}))}catch{/* Session only. */}
    };
    window.addEventListener('pagehide',save);
    return ()=>{window.removeEventListener('pagehide',save);save()};
  },[key,prefs]);
  const ordered=useMemo(()=>{
    const byId=new Map(layers.map(l=>[l.id,l]));
    const order=[...new Set([...prefs.order,...byId.keys()])];
    return order.flatMap(id=>byId.get(id)??[]);
  },[layers,prefs.order]);
  const visible=useMemo(()=>ordered.filter(l=>!hidden.includes(l.id)),[ordered,hidden]);
  function move(index:number,step:number){
    const order=ordered.map(l=>l.id);
    [order[index],order[index+step]]=[order[index+step],order[index]];
    set({...prefs,order});
  }
  return <div className="ovg-review-map">
    <div className="ovg-review-tools">
      <label><input type="checkbox" checked={follow} onChange={e=>set({...prefs,follow:e.target.checked})}/>Theo bản đồ chính</label>
      <button onClick={()=>{if(doc.live.current)change({...doc.live.current})}}>Lấy góc nhìn chính</button>
      {!series&&<output>{visible.length} lớp · {visible.reduce((n,l)=>n+l.features.length,0)} đối tượng</output>}
    </div>
    {!series&&<details><summary>Thứ tự lớp</summary>
      {ordered.map((l,i)=><div key={l.id} className="ovg-review-tools">
        <label><input type="checkbox" checked={!hidden.includes(l.id)}
          onChange={e=>set({...prefs,hidden:e.target.checked?hidden.filter(id=>id!==l.id):[...hidden,l.id]})}/>{l.name}</label>
        <button disabled={!i} aria-label={'Đưa lên '+l.name} onClick={()=>move(i,-1)}>↑</button>
        <button disabled={i===ordered.length-1} aria-label={'Đưa xuống '+l.name} onClick={()=>move(i,1)}>↓</button>
      </div>)}
      <button onClick={()=>set({...prefs,hidden:[],order:ids})}>Theo thứ tự bản đồ chính</button>
    </details>}
    <GisMap review={series?'temporal':'compare'} topLayerFirst layers={visible} fitSource={series}
      tool="pan" onSelect={()=>{}} restoreCamera={camera} onCenter={capture}
      grid={{visible:false,change:()=>{}}} background={!Background?undefined:(view,size,bearing)=>
        <Suspense fallback={null}><Background source="local" view={view} size={size} bearing={bearing} failed={()=>{}}/></Suspense>}/>
  </div>;
}

function useVisible({api}:IDockviewPanelProps){
  const {workspaceActive}=useWorkbench();
  const [shown,set]=useState(api.isVisible&&!document.hidden);
  useEffect(()=>{
    const sync=()=>set(api.isVisible&&!document.hidden);
    const sub=api.onDidVisibilityChange(sync);
    document.addEventListener('visibilitychange',sync);
    sync();
    return ()=>{sub.dispose();document.removeEventListener('visibilitychange',sync)};
  },[api]);
  return workspaceActive&&shown;
}
export function ComparePanel(props:IDockviewPanelProps){
  const m=useGis();
  const active=useVisible(props);
  const error=useMemo(()=>budget(m.mapLayers),[m.mapLayers]);
  if(!active||m.loading)return null;
  return <section className="ovg-review-panel">
    {(m.limitMap||m.layers.some(r=>r.visible&&(r.error||r.pending||r.next)))&&<p>Chỉ so sánh phần đang hiển thị trên bản đồ chính.</p>}
    {error?<p role="alert">{error}</p>:!m.mapLayers.length?<p>Bật ít nhất một lớp để so sánh.</p>:
      <ReviewMap scope="compare" layers={m.mapLayers}/>}
  </section>;
}

export function TemporalPanel(props:IDockviewPanelProps){
  const m=useGis(),active=useVisible(props);
  const choices=m.layers.filter(l=>eligible(l.meta));
  const [choice,choose]=useState(()=>m.layer?.meta.id??'');
  const row=choices.find(l=>l.meta.id===choice)??choices[0];
  if(!active||m.loading)return null;
  return <section className="ovg-review-panel">
    {!row?<p>Chọn dự án có lớp chứa thuộc tính kiểu Thời điểm.</p>:<>
      <label>Lớp thời gian<select value={row.meta.id} onChange={e=>choose(e.target.value)}>
        {choices.map(({meta})=><option key={meta.id} value={meta.id}>{meta.name}</option>)}
      </select></label>
      <LoadSeries key={[row.meta.id,row.meta.sourceId,row.meta.contentRevision,row.meta.schemaRevision].join(':')} row={row}/>
    </>}
  </section>;
}
function LoadSeries({row}:{row:LayerState}){
  const {gis,scope,expire}=useGis();
  const [rows,loaded]=useState<GisFeature[]>();
  const [problem,fail]=useState('');
  const [attempt,retry]=useState(0);
  const meta=row.meta;
  useEffect(()=>{
    const controller=new AbortController();
    const signal=controller.signal;
    fail('');loaded(undefined);
    completeSeries(gis,scope,meta,signal).then(data=>{
      if(signal.aborted)return;
      const error=budget([{id:meta.id,name:meta.name,features:data}]);
      if(error)fail(error);else loaded(data);
    }).catch(e=>{
      if(signal.aborted)return;
      if(e instanceof GisError&&e.status===401){expire();return}
      fail(e instanceof Error?e.message:'Không đọc được lớp.');
    });
    return ()=>controller.abort();
  },[gis,meta,attempt]);
  if(problem)return <p role="alert">{problem} <button onClick={()=>retry(attempt+1)}>Thử lại</button></p>;
  return rows?<Playback rows={rows} row={row}/>:<p role="status">Đang kiểm tra dữ liệu toàn lớp…</p>;
}

const iso=(ms:number)=>new Date(ms).toISOString().replace('.000Z','Z');
function Playback({rows,row}:{rows:GisFeature[];row:LayerState}){
  const fields=row.meta.fields.filter(f=>f.type==='timestamp');
  const [field,pick]=useState(fields[0].id);
  const [period,configure]=useState<Period>();
  const [index,seek]=useState(0);
  const [playing,play]=useState(false);
  const result=useMemo(()=>{
    try{return {plan:timeline(rows,field,period)}}
    catch(e){return {problem:e instanceof Error?e.message:'Khoảng xem không hợp lệ.'}}
  },[rows,field,period]);
  const plan=result.plan;
  const count=plan?.frames.length??0;
  const last=count-1;
  const shown=useMemo(()=>plan?.at(index)??[],[plan,index]);
  useEffect(()=>{
    if(!playing)return;
    if(index>=last){play(false);return}
    const timer=window.setTimeout(()=>seek(index+1),800);
    return ()=>window.clearTimeout(timer);
  },[playing,index,last]);
  const go=(i:number)=>{play(false);seek(i)};
  function custom(){
    if(period){configure(undefined);return}
    const days=timeline(rows,field).frames;
    const from=days[0]??Math.floor(Date.now()/86400000)*86400000;
    configure({from:iso(from),until:iso((days.at(-1)??from)+86400000),minutes:1440,endField:''});
  }
  const at=plan?.frames[index];
  const layers=useMemo(()=>[{id:row.meta.id,name:row.meta.name,features:shown,color:row.color,style:row.ref?.style}],[row,shown]);
  return <>
    <div className="ovg-review-tools">
      <label>Thời điểm<select value={field} onChange={e=>{go(0);pick(e.target.value);configure(undefined)}}>
        {fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <button aria-pressed={!!period} onClick={()=>{go(0);custom()}}>Khoảng tùy chọn</button>
    </div>
    {period&&<div className="ovg-period">
      <label>Từ<input value={period.from} onChange={e=>{go(0);configure({...period,from:e.target.value})}}/></label>
      <label>Đến (loại trừ)<input value={period.until} onChange={e=>{go(0);configure({...period,until:e.target.value})}}/></label>
      <label>Bước (phút)<input type="number" min="1" max="527040" value={period.minutes||''}
        onChange={e=>{go(0);configure({...period,minutes:Number(e.target.value)})}}/></label>
      <label>Trường kết thúc<select value={period.endField} onChange={e=>{go(0);configure({...period,endField:e.target.value})}}>
        <option value="">Sự kiện tức thời</option>
        {fields.filter(f=>f.id!==field).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
      </select></label>
    </div>}
    {result.problem?<p role="alert">{result.problem}</p>:!count?<p>Không có thời điểm hợp lệ trong {rows.length} đối tượng.</p>:<>
      <div className="ovg-review-tools">
        <button disabled={!index} onClick={()=>go(index-1)} aria-label="Khung trước">◀</button>
        <button disabled={count<2} onClick={()=>{if(index===last)seek(0);play(!playing)}}>{playing?'Tạm dừng':'Phát'}</button>
        <button disabled={index===last} onClick={()=>go(index+1)} aria-label="Khung sau">▶</button>
        <input type="range" aria-label="Khung thời gian" min="0" max={last} value={index} onChange={e=>go(+e.target.value)}/>
        {index+1}/{count}
      </div>
      <output>{at!==undefined&&(period?iso(at)+' – '+iso(Math.min(at+period.minutes*60000,Date.parse(period.until))):iso(at).slice(0,10)+' UTC')} · {shown.length}/{rows.length} đối tượng
        {!!plan?.invalid&&' · '+plan.invalid+' mốc không hợp lệ'}</output>
      <ReviewMap series={rows} scope={'temporal:'+row.meta.id} layers={layers}/>
    </>}
  </>;
}
