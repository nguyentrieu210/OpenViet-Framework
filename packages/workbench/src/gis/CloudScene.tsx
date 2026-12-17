import {useEffect,useMemo,useRef,useState} from 'react';
import type {Cloud} from './cloudLoad';
import {asprs,classCounts,span,visibleMask,type Filter} from './pointCloud';
import './cloudScene.css';
function extent(points:Float64Array){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<points.length;i++){
    const a=i%3;
    min[a]=Math.min(min[a],points[i]);max[a]=Math.max(max[a],points[i]);
  }
  return {min,max};
}
type Mode='height'|'class';
function render(canvas:HTMLCanvasElement,cloud:Cloud,yaw:number,pitch:number,zoom:number,mask:Uint8Array,mode:Mode){
  const {points,faces,classes}=cloud;
  const ctx=canvas.getContext('2d');
  if(!ctx)return;
  const w=canvas.width=Math.max(1,Math.round(canvas.clientWidth*devicePixelRatio));
  const h=canvas.height=Math.max(1,Math.round(canvas.clientHeight*devicePixelRatio));
  const {min,max}=extent(points);
  const c=min.map((a,i)=>(a+max[i])/2);
  const scale=zoom*.84*Math.min(w,h)/(Math.hypot(...max.map((a,i)=>a-min[i]))||1);
  const cos=Math.cos(yaw),sin=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const xy=new Float32Array(points.length/3*2);
  const bands=Array.from({length:24},(_,i)=>'hsl('+(208-174*i/23)+' 86% 62%)');
  const size=Math.max(1.6,devicePixelRatio*(points.length>90000?1.2:2.2));
  for(let i=0,k=0;i<points.length;i+=3,k+=2){
    const x=points[i]-c[0],y=points[i+1]-c[1],z=points[i+2]-c[2];
    xy[k]=w/2+scale*(x*cos-y*sin);
    xy[k+1]=h/2-scale*((x*sin+y*cos)*cp+z*sp);
    if(!mask[k/2])continue;
    ctx.fillStyle=mode==='class'&&classes?asprs(classes[k/2])[1]:bands[Math.round(23*(points[i+2]-min[2])/(max[2]-min[2]||1))];
    ctx.fillRect(xy[k],xy[k+1],size,size);
  }
  if(faces){
    ctx.strokeStyle='#d2ebfa60';ctx.beginPath();
    for(let i=0;i<faces.length;i+=3){
      if(!mask[faces[i]]||!mask[faces[i+1]]||!mask[faces[i+2]])continue;
      const [a,b,d]=[2*faces[i],2*faces[i+1],2*faces[i+2]];
      ctx.moveTo(xy[a],xy[a+1]);ctx.lineTo(xy[b],xy[b+1]);ctx.lineTo(xy[d],xy[d+1]);ctx.closePath();
    }
    ctx.stroke();
  }
}
export default function CloudScene(){
  const [files,set]=useState<File[]>([]),[limit,lod]=useState(25000),[region,bounds]=useState('');
  const [job,run]=useState<{files:File[];region:string;limit:number}>(),[busy,wait]=useState(false);
  const [cloud,load]=useState<Cloud>(),[error,warn]=useState('');
  const canvas=useRef<HTMLCanvasElement>(null),[angle,turn]=useState([0,.62,1]);
  const [mode,paint]=useState<Mode>('height'),[filter,refine]=useState<Filter>({hidden:[]});
  const [ranges,type]=useState(['','','','']);
  useEffect(()=>{
    if(!job)return;
    load(undefined);warn('');wait(true);
    const w=new Worker(new URL('./cloudLoad.worker.ts',import.meta.url),{type:'module'});
    const stop=()=>{w.terminate();clearTimeout(timer)};
    const fail=(s:string)=>{stop();wait(false);warn(s)};
    const timer=setTimeout(()=>fail('Quá thời gian đọc nguồn.'),30000);
    w.onerror=e=>{e.preventDefault();fail('Không mở được bộ đọc 3D.')};
    w.onmessage=e=>{
      if(e.data.error){fail(e.data.error);return}
      stop();load(e.data.cloud);wait(false);turn([0,.62,1]);
    };
    w.postMessage(job);
    return stop;
  },[job]);
  // Filters apply at draw time, so every new frame (region, point limit) keeps them without rereading the source.
  const view=useMemo(()=>cloud&&visibleMask(cloud,filter),[cloud,filter]);
  useEffect(()=>{
    const el=canvas.current;
    if(!cloud||!el||!view)return;
    let frame=0;
    const draw=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>render(el,cloud,angle[0],angle[1],angle[2],view.mask,mode))};
    const resize=new ResizeObserver(draw);
    resize.observe(el);draw();
    return ()=>{resize.disconnect();cancelAnimationFrame(frame)};
  },[cloud,angle,view,mode]);
  const range=cloud&&extent(cloud.points);
  const legend=useMemo(()=>cloud?.classes&&classCounts(cloud.classes),[cloud]);
  const apply=()=>{
    try{
      refine({...filter,height:span(ranges[0],ranges[1],'Độ cao'),intensity:span(ranges[2],ranges[3],'Cường độ')});warn('');
    }catch(e){warn((e as Error).message)}
  };
  const bound=(i:number,label:string)=><input aria-label={label} inputMode="decimal" value={ranges[i]}
    onChange={e=>type(r=>r.map((v,j)=>j===i?e.target.value:v))}/>;
  return <>
    <strong>Đám mây điểm và lưới</strong>
    <input type="file" multiple aria-label="Mở dữ liệu 3D" accept=".las,.laz,.nc,.glb,.json" onChange={e=>{
      const files=Array.from(e.target.files??[]);e.target.value='';
      if(files.length){set(files);bounds('');run({files,region:'',limit})}
    }}/>
    <small>LAS, LAZ, COPC, NetCDF tĩnh hoặc GLB · 64 MiB · 2 triệu điểm. EPT và 3D Tiles cần chọn cả JSON và ô gốc. Đọc trong trình duyệt.</small>
    <div className="ovg-space-actions"><label>Giới hạn điểm<select aria-label="Giới hạn điểm" value={limit} onChange={e=>lod(+e.target.value)}>
      {[5000,25000,100000].map(n=><option key={n}>{n}</option>)}</select></label>
      <button onClick={()=>turn([0,.62,1])}>Đặt lại góc</button></div>
    <div className="ovg-space-actions">
      <input aria-label="Vùng dữ liệu 3D" value={region} placeholder="xmin ymin xmax ymax" onChange={e=>bounds(e.target.value)}/>
      <button disabled={!files.length} onClick={()=>run({files,region,limit})}>Lọc vùng</button>
      {busy&&<button onClick={()=>{run(undefined);wait(false)}}>Hủy đọc</button>}
    </div>
    {busy&&<small role="status">Đang giải mã…</small>}{error&&<p role="alert">{error}</p>}
    {cloud&&range&&view&&<>
      <strong role="status">{cloud.kind} · {view.shown} hiển thị · {cloud.inside} trong vùng / {cloud.count}</strong>
      <div className="ovg-space-actions"><label>Tô màu<select aria-label="Tô màu điểm" value={mode} onChange={e=>paint(e.target.value as Mode)}>
        <option value="height">Độ cao</option>{cloud.classes&&<option value="class">Lớp ASPRS</option>}</select></label></div>
      <canvas ref={canvas} className="ovg-cloud-canvas" aria-label="Xem điểm theo độ cao"
        onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={e=>{if(e.buttons===1&&e.currentTarget.hasPointerCapture(e.pointerId))
          turn(([a,b,z])=>[a+e.movementX*.01,Math.max(-1.57,Math.min(1.57,b+e.movementY*.01)),z])}}
        onWheel={e=>turn(([a,b,z])=>[a,b,Math.max(.2,Math.min(15,z*Math.exp(-e.deltaY*.001)))])}/>
      <small>Kéo để xoay · cuộn để phóng · tọa độ gốc của mẫu{cloud.epsg?' · EPSG:'+cloud.epsg:''}</small>
      <small>{range.min.map((n,i)=>'XYZ'[i]+' '+n.toFixed(2)+' – '+range.max[i].toFixed(2)).join(' · ')}</small>
      {legend&&<fieldset className="ovg-cloud-legend"><legend>Lớp ASPRS trong mẫu</legend>
        {legend.map(([code,count])=>{const [name,color]=asprs(code);return <label key={code}>
          <input type="checkbox" checked={!filter.hidden.includes(code)} onChange={e=>refine({...filter,
            hidden:e.target.checked?filter.hidden.filter(c=>c!==code):[...filter.hidden,code]})}/>
          <i style={{background:color}}/>{code} · {name} · {count}</label>})}
      </fieldset>}
      <div className="ovg-space-actions ovg-cloud-filter">
        <span>Độ cao</span>{bound(0,'Độ cao nhỏ nhất')}{bound(1,'Độ cao lớn nhất')}
        {cloud.intensity&&<><span>Cường độ</span>{bound(2,'Cường độ nhỏ nhất')}{bound(3,'Cường độ lớn nhất')}</>}
        <button onClick={apply}>Áp dụng lọc</button>
      </div>
      <small>Chỉ xem trước. Lọc sau giải mã, giữ độ cao theo nguồn. {cloud.faces?cloud.faces.length/3+' tam giác':'Hiển thị điểm.'}</small>
    </>}
  </>;
}
