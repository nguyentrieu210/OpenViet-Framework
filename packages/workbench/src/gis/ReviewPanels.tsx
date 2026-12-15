import {Suspense,useCallback,useContext,useEffect,useMemo,useRef,useState} from 'react';
import type {IDockviewPanelProps} from 'dockview-react';
import {useWorkbench} from '../WorkbenchContext';
import {SpatialTools} from '../SpatialTools';
import {GisError,type GisFeature} from './api';
import {GisMap,type GisMapLayer} from './GisMap';
import {isPosition,readShape,type XY} from './mapGeometry';
import {mapViewLayer,useGis} from './projectModel';
import {axes,followCamera,groupVisibility,inOrder,restoreTheme,shift,snapshot,type Axis} from './mapThemes';
import type {LayerState} from './useProject';
import type {Camera} from './useMapDocument';
import {completeSeries,eligible,maxRows,timeline,type Period} from './timeSeries';
import {Clock,FrameExport,RasterPlayback} from './FrameControls';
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

type Options={order:string[];hidden:string[];parts:Axis[];camera?:Camera;theme:string};
function preferences(key:string|undefined,ids:string[],initial:string[]):Options{
  const fallback={order:ids,hidden:initial,parts:[],theme:''};
  if(!key)return fallback;
  try{
    const data=JSON.parse(localStorage.getItem(key)??'null');
    if(!data)return fallback;
    const clean=(value:unknown)=>Array.isArray(value)?[...new Set(value.filter((id):id is string=>ids.includes(id)))]:[];
    const c=data.camera;
    const camera=c&&isPosition(c.center)&&Number.isFinite(c.resolution)&&c.resolution>=.005&&c.resolution<=500000
      &&Number.isFinite(c.pitch)&&c.pitch>=0&&c.pitch<=60&&Number.isFinite(c.bearing)&&Math.abs(c.bearing)<=360
      ?{center:[c.center[0],c.center[1]] as XY,resolution:c.resolution,pitch:c.pitch,bearing:c.bearing}:undefined;
    const parts=axes.filter(part=>Array.isArray(data.parts)?data.parts.includes(part):data.follow===true);
    const order=clean(data.order),hidden=clean(data.hidden);
    return {order:[...new Set([...order,...ids])],hidden:hidden.concat(initial.filter(id=>!order.includes(id)&&!hidden.includes(id))),
      parts,camera,theme:typeof data.theme==='string'?data.theme:''};
  }catch{return fallback}
}

const axisTitles={center:'Tâm',resolution:'Tỷ lệ',bearing:'Xoay',pitch:'Nghiêng'};
type SurfaceProps={layers:GisMapLayer[];series?:GisFeature[];scope:string};
function ReviewMap({layers,series,scope}:SurfaceProps){
  const m=useGis(),{doc,reviewKey,themes}=m;
  const key=reviewKey&&reviewKey+':'+scope;
  const Background=useContext(SpatialTools)?.cartography?.background;
  const ids=series?layers.map(l=>l.id):themes.ordered.map(r=>r.meta.id);
  const initial=series?[]:themes.ordered.filter(r=>!r.visible).map(r=>r.meta.id);
  const [prefs,set]=useState(()=>{
    const saved=preferences(key,ids,initial);
    if(saved.theme){
      const theme=themes.themes.find(t=>t.name===saved.theme);
      if(!theme||restoreTheme(themes.ordered,theme).skipped)
        return {...saved,theme:'',order:ids,hidden:initial};
    }
    return saved;
  });
  const [camera,change]=useState(prefs.camera);
  const live=useRef(camera);
  const capture=useCallback((center:XY,resolution:number,bearing:number,pitch:number)=>{
    live.current={center,resolution,bearing,pitch};
  },[]);
  const {parts,hidden}=prefs;
  const [warning,report]=useState('');
  const [view,preview]=useState(()=>series?undefined:
    themes.themes.find(t=>t.name===prefs.theme)??snapshot('',themes.ordered));
  useEffect(()=>{
    if(parts.length)return doc.subscribe(main=>change(followCamera(live.current,main,parts)));
  },[parts,doc.subscribe]);
  useEffect(()=>{
    const save=()=>{
      if(key)try{localStorage.setItem(key,JSON.stringify({...prefs,camera:live.current}))}catch{/* Session only. */}
    };
    window.addEventListener('pagehide',save);
    return ()=>{window.removeEventListener('pagehide',save);save()};
  },[key,prefs]);
  const restored=useMemo(()=>view?restoreTheme(themes.ordered,view):undefined,[themes.ordered,view]);
  const ordered=useMemo(()=>{
    if(!restored)return layers;
    return inOrder(restored.rows,prefs.order,r=>r.meta.id).map(row=>
      mapViewLayer(row,m.limitMap&&!m.busy&&row.meta.id===m.layer?.meta.id&&m.filter.trim()?m.rows:row.features,false));
  },[layers,restored,prefs.order,m.limitMap,m.busy,m.layer,m.filter,m.rows]);
  const enabled=useMemo(()=>groupVisibility(themes.ordered,new Set(ordered.map(l=>l.id).filter(id=>!hidden.includes(id)))),
    [themes.ordered,ordered,hidden]);
  const visible=useMemo(()=>series?layers:ordered.filter(l=>enabled.has(l.id)).map(l=>({...l,visible:true})),[enabled,series,layers,ordered]);
  const error=useMemo(()=>series?'':budget(visible),[series,visible]);
  const active=series?[]:themes.ordered.filter(r=>enabled.has(r.meta.id));
  const missing=active.find(r=>r.error);
  const wanted=active.find(r=>r.next===undefined&&!r.pending&&!r.error);
  const waiting=active.some(r=>r.pending);
  const loading=useRef<string|undefined>(undefined);
  useEffect(()=>{
    if(!wanted){loading.current=undefined;return}
    if(error||waiting||loading.current===wanted.meta.id)return;
    loading.current=wanted.meta.id;
    m.more(wanted);
  },[wanted,error,waiting,m.more]);
  function applyTheme(name:string){
    if(!name){preview(snapshot('',themes.ordered));set({...prefs,theme:'',order:ids,hidden:initial});report('');return}
    const theme=themes.themes.find(t=>t.name===name);
    if(!theme)return;
    const next=restoreTheme(themes.ordered,theme);
    if(next.skipped){report('Quyền hoặc cấu trúc lớp đã thay đổi. Chưa áp dụng.');return}
    report('');preview(theme);
    set({...prefs,theme:name,order:theme.pins.map(p=>p.id),hidden:next.rows.filter(r=>!r.visible).map(r=>r.meta.id)});
  }
  function toggleLayer(id:string,on:boolean){
    const next=new Set(enabled);
    if(on)next.add(id);else next.delete(id);
    const shown=groupVisibility(themes.ordered,next,id);
    set({...prefs,hidden:ids.filter(id=>!shown.has(id))});
  }
  function move(index:number,step:number){
    set({...prefs,order:shift(ordered.map(l=>l.id),index,step)});
  }
  return <div className="ovg-review-map">
    <div className="ovg-review-tools">
      <label><input type="checkbox" checked={parts.length===4}
        ref={node=>{if(node)node.indeterminate=parts.length>0&&parts.length<4}}
        onChange={e=>set({...prefs,parts:e.target.checked?[...axes]:[]})}/>Theo bản đồ chính</label>
      <button onClick={()=>{if(doc.live.current)change({...doc.live.current})}}>Lấy góc nhìn chính</button>
      {!series&&<output>{visible.length} lớp · {visible.reduce((n,l)=>n+l.features.length,0)} đối tượng</output>}
    </div>
    <div className="ovg-sync-tools">
      {!series&&<select aria-label="Chủ đề khung so sánh" value={themes.themes.some(t=>t.name===prefs.theme)?prefs.theme:''} onChange={e=>applyTheme(e.target.value)}>
        <option value="">Bản sao khung chính</option>
        {themes.themes.map(t=><option key={t.name} value={t.name}>{t.name}</option>)}
      </select>}
      {axes.map(part=><label key={part}><input type="checkbox" aria-label={'Đồng bộ '+axisTitles[part]} checked={parts.includes(part)}
        onChange={e=>set({...prefs,parts:e.target.checked?[...parts,part]:parts.filter(v=>v!==part)})}/>{axisTitles[part]}</label>)}
    </div>
    {warning&&<p role="alert">{warning}</p>}
    {restored?.skipped?<p role="status">Đã bỏ qua lớp thay đổi nguồn hoặc quyền.</p>:null}
    {missing&&<p role="alert">{missing.meta.name} · {missing.error} <button onClick={()=>m.more(missing)}>Thử lại</button></p>}
    {waiting||wanted?<p>Đang tải lớp…</p>:active.some(r=>r.next)||m.limitMap&&!series?<p>Đang so sánh phần dữ liệu đã tải hoặc đã lọc.</p>:null}
    {!series&&<details><summary>Thứ tự lớp</summary>
      {ordered.map((l,i)=><div key={l.id} className="ovg-review-tools">
        <label><input type="checkbox" checked={enabled.has(l.id)}
          onChange={e=>toggleLayer(l.id,e.target.checked)}/>{l.name}</label>
        <button disabled={!i} aria-label={'Đưa lên '+l.name} onClick={()=>move(i,-1)}>↑</button>
        <button disabled={i===ordered.length-1} aria-label={'Đưa xuống '+l.name} onClick={()=>move(i,1)}>↓</button>
      </div>)}
      <button onClick={()=>set({...prefs,order:ids})}>Theo thứ tự bản đồ chính</button>
    </details>}
    {error?<p role="alert">{error}</p>:<GisMap review={series?'temporal':'compare'} topLayerFirst layers={visible} fitSource={series}
      tool="pan" onSelect={()=>{}} restoreCamera={camera} onCenter={capture}
      grid={{visible:false,change:()=>{}}} background={!Background?undefined:(view,size,bearing)=>
        <Suspense fallback={null}><Background source="local" view={view} size={size} bearing={bearing} failed={()=>{}}/></Suspense>}/>}
  </div>;
}

export function useVisible({api}:IDockviewPanelProps){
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
  if(!active||m.loading)return null;
  return <section className="ovg-review-panel">
    {m.themes.ordered.length>100?<p role="alert">Chỉ so sánh tối đa 100 lớp.</p>:!m.themes.ordered.length?<p>Chưa có lớp để so sánh.</p>:
      <ReviewMap scope="compare" layers={m.mapLayers}/>}
  </section>;
}

export function TemporalPanel(props:IDockviewPanelProps){
  const m=useGis(),active=useVisible(props);
  const [raster,switchTo]=useState(false);
  const choices=m.layers.filter(l=>eligible(l.meta));
  const [choice,choose]=useState(()=>m.layer?.meta.id??'');
  const row=choices.find(l=>l.meta.id===choice)??choices[0];
  if(!active||m.loading)return null;
  return <section className="ovg-review-panel">
    <div className="ovg-review-tools"><button aria-pressed={!raster} onClick={()=>switchTo(false)}>Vector</button>
      <button aria-pressed={raster} onClick={()=>switchTo(true)}>Chuỗi raster</button></div>
    {raster?<RasterPlayback key={m.scope.projectId}/>:!row?<p>Chọn dự án có lớp chứa thuộc tính kiểu Thời điểm.</p>:<>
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
  const [playing,play]=useState(false),[speed,rate]=useState(1);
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
    const timer=window.setTimeout(()=>seek(index+1),800/speed);
    return ()=>window.clearTimeout(timer);
  },[playing,index,last,speed]);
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
      {at!==undefined&&plan&&<>
        <Clock speed={speed} rate={rate} at={at}/>
        <FrameExport row={row} all={rows} frames={plan.frames} at={plan.at} pause={()=>play(false)}/>
      </>}
      <ReviewMap series={rows} scope={'temporal:'+row.meta.id} layers={layers}/>
    </>}
  </>;
}
