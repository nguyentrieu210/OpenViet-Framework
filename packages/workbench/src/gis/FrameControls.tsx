import {useEffect,useMemo,useRef,useState} from 'react';
import {useGis} from './projectModel';
import {GisError,type GisFeature} from './api';
import type {LayerState} from './useProject';
import {fitShapes,readShape,unproject} from './mapGeometry';
import {metadata,native,type Raster} from './raster';
import {RasterSurface} from './RasterSurface';
import {instant} from './timeSeries';

export function Clock({speed,rate,at}:{speed:number;rate:(v:number)=>void;at:number}){
  const [zone,show]=useState('UTC');
  const local=Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <div className="ovg-review-tools">
    <select aria-label="Tốc độ phát" value={speed} onChange={e=>rate(+e.target.value)}>
      {[.25,.5,1,2,4].map(v=><option key={v} value={v}>{v}×</option>)}</select>
    <select aria-label="Múi hiển thị" value={zone} onChange={e=>show(e.target.value)}>
      {[...new Set(['UTC','Asia/Ho_Chi_Minh',local,'Europe/Paris','America/New_York'])].map(v=><option key={v}>{v}</option>)}</select>
    <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString('vi-VN',{timeZone:zone,hourCycle:'h23'})}</time>
  </div>;
}

export function FrameExport({row,all,frames,at,pause}:{row:LayerState;all:GisFeature[];frames:number[];at:(index:number)=>GisFeature[];pause:()=>void}){
  const m=useGis(),pending=useRef<AbortController|null>(null);
  const [progress,note]=useState(''),[busy,spin]=useState(false);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function run(){
    pause();spin(true);note('Đang tạo…');
    const c=new AbortController();pending.current=c;
    try{
      const [{confirmPins,initial,lens},{picture},{download},{zipSync,strToU8}]=await Promise.all([
        import('./printPlan'),import('./printRender'),import('./printDownload'),import('fflate')]);
      const layer={meta:row.meta,color:row.color,features:all};
      await confirmPins(m.gis,m.scope,[layer],c.signal);
      const view=fitShapes(all.map(f=>readShape(f.geometry)!),{width:1024,height:580});
      const sheet=initial(lens({...view,center:unproject(view.center),bearing:0,pitch:0}));
      const files:Record<string,Uint8Array>={};
      let bytes=0;
      for(const [k,ms] of frames.entries()){
        c.signal.throwIfAborted();
        const stamp=new Date(ms).toISOString();
        const svg=picture(sheet.document,[{...layer,features:at(k)}],{title:row.meta.name+' · '+stamp,index:k,total:frames.length,crs:3857});
        const data=strToU8(svg);
        bytes+=data.length;
        if(bytes>32*1024*1024)throw Error('Giảm số khung hoặc đối tượng. Giới hạn 32 MiB.');
        files[stamp.replaceAll(':','-')+'.svg']=data;
        if(k%4===0){note((k+1)+'/'+frames.length);await new Promise(r=>setTimeout(r,0))}
      }
      const archive=new Blob([new Uint8Array(zipSync(files,{level:0}))],{type:'application/zip'});
      await confirmPins(m.gis,m.scope,[layer],c.signal);
      c.signal.throwIfAborted();download(archive,'khung-UTC.zip');note(frames.length+' khung');
    }catch(e){if(!c.signal.aborted){if(e instanceof GisError&&e.status===401)m.expire();note(e instanceof Error?e.message:'Lỗi xuất khung.')}}
    finally{if(!c.signal.aborted)spin(false)}
  }
  return <div className="ovg-review-tools"><button disabled={!row.meta.canExport||frames.length>100||busy}
    onClick={()=>void run()}>Xuất khung SVG</button>
    {busy&&<button onClick={()=>{pending.current?.abort();spin(false);note('')}}>Hủy</button>}
    <small>{!row.meta.canExport?'Cần quyền xuất':frames.length>100?'Tối đa 100 khung':progress}</small></div>;
}

export function RasterPlayback(){
  const m=useGis();
  const [rasters,list]=useState<Raster[]>([]),[error,fail]=useState(''),[dates,mark]=useState<Record<string,string>>({});
  const [speed,rate]=useState(1),[playing,play]=useState(false),[index,seek]=useState(0);
  useEffect(()=>{
    const c=new AbortController();
    m.gis.rasters(m.scope,c.signal).then(r=>{if(!c.signal.aborted)list(r.map(metadata))}).catch(e=>{
      if(!c.signal.aborted){if(e instanceof GisError&&e.status===401)m.expire();fail('Không đọc được danh sách ảnh.')}
    });
    return ()=>c.abort();
  },[m.scope.projectId,m.scope.organizationId]);
  const steps=useMemo(()=>rasters.flatMap(item=>{
    const value=dates[item.id];
    if(!value)return [];
    const time=instant(value+(value.length===16?':00Z':'Z'));
    return time===null?[]:[{item,time}];
  }).sort((a,b)=>a.time-b.time),[dates,rasters]);
  const base=steps[0]?.item;
  const invalid=steps.length>32||steps.some(({item:r,time},j)=>time===steps[j-1]?.time||
    r.method!==base.method||r.epsg!==base.epsg||(r.output_bands??1)!==(base.output_bands??1));
  const size={width:640,height:420};
  const view=useMemo(()=>fitShapes(steps.map(({item:{bounds:[w,s,e,n]}})=>({points:[[w,s],[e,n]],lines:[],polygons:[]})),size),[steps]);
  const current=steps[index];
  useEffect(()=>{
    if(!playing)return;
    if(index>=steps.length-1){play(false);return}
    const timer=setTimeout(()=>seek(index+1),800/speed);
    return ()=>clearTimeout(timer);
  },[speed,index,steps,playing]);
  return <>
    <details open={!current}><summary>Thời điểm quan sát · UTC ({steps.length}/32)</summary>
      {rasters.map(r=><label key={r.id}>{r.name}<input type="datetime-local" value={dates[r.id]??''}
        onChange={e=>{mark({...dates,[r.id]:e.target.value});seek(0);play(false)}}/></label>)}
    </details>
    {error?<p role="alert">{error}</p>:invalid?<p role="alert">Chọn tối đa 32 ảnh cùng hệ tọa độ, phép tính và số kênh, với thời điểm khác nhau.</p>:current?
      <><Clock speed={speed} rate={rate} at={current.time}/>
        <div className="ovg-review-tools">
          <button disabled={steps.length<2} onClick={()=>{if(index===steps.length-1)seek(0);play(!playing)}}>{playing?'Tạm dừng':'Phát'}</button>
          <input aria-label="Khung raster" type="range" min={0} max={steps.length-1} value={index} onChange={e=>{play(false);seek(+e.target.value)}}/>
          {index+1}/{steps.length} · {current.item.name}
        </div>
        <svg viewBox="0 0 640 420" aria-label="Ảnh theo thời gian" style={{width:'100%',flex:'none',background:'var(--surface-page)'}}>
          <RasterSurface key={current.item.id} size={size} view={view} surface={{item:current.item,paint:native(current.item)}}/>
        </svg></>:<p>Chọn ngày giờ cho từng ảnh cần phát.</p>}
  </>;
}
