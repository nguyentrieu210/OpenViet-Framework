import {useEffect,useMemo,useRef,useState,type MouseEvent} from 'react';
import type {Cloud} from './cloudLoad';
import {exchange,inversion} from './displayCrs';
import {asprs,classCounts,frame,lineOfSight,measure,pick,profile,profileCsv,span,visibleMask,
  type Filter,type Row,type Sight,type XYZ} from './pointCloud';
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
type Overlay={picks:XYZ[];closed:boolean;sight?:Sight};
const sightColor={visible:'#3fd26b',blocked:'#3fd26b',unknown:'#9aa4ad'};
// Draws the cloud and returns screen positions and depth toward the viewer, in device pixels, for picking.
function render(canvas:HTMLCanvasElement,cloud:Cloud,[yaw,pitch,zoom]:number[],mask:Uint8Array,mode:Mode,overlay:Overlay){
  const {points,faces,classes}=cloud;
  const ctx=canvas.getContext('2d');
  if(!ctx)return;
  const w=canvas.width=Math.max(1,Math.round(canvas.clientWidth*devicePixelRatio));
  const h=canvas.height=Math.max(1,Math.round(canvas.clientHeight*devicePixelRatio));
  const {min,max}=extent(points);
  const c=min.map((a,i)=>(a+max[i])/2);
  const scale=zoom*.84*Math.min(w,h)/(Math.hypot(...max.map((a,i)=>a-min[i]))||1);
  const cos=Math.cos(yaw),sin=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const screen=(x:number,y:number,z:number)=>{
    const u=(x-c[0])*sin+(y-c[1])*cos;
    return [w/2+scale*((x-c[0])*cos-(y-c[1])*sin),h/2-scale*(u*cp+(z-c[2])*sp),(z-c[2])*cp-u*sp];
  };
  const xy=new Float32Array(points.length/3*2),depth=new Float32Array(points.length/3);
  const bands=Array.from({length:24},(_,i)=>'hsl('+(208-174*i/23)+' 86% 62%)');
  const size=Math.max(1.6,devicePixelRatio*(points.length>90000?1.2:2.2));
  for(let i=0,k=0;i<points.length;i+=3,k++){
    [xy[2*k],xy[2*k+1],depth[k]]=screen(points[i],points[i+1],points[i+2]);
    if(!mask[k])continue;
    ctx.fillStyle=mode==='class'&&classes?asprs(classes[k])[1]:bands[Math.round(23*(points[i+2]-min[2])/(max[2]-min[2]||1))];
    ctx.fillRect(xy[2*k],xy[2*k+1],size,size);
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
  const s=overlay.picks.map(p=>screen(...p));
  ctx.lineWidth=2*devicePixelRatio;
  const line=(from:number[],to:number[],color:string)=>{ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(from[0],from[1]);ctx.lineTo(to[0],to[1]);ctx.stroke()};
  const sight=overlay.sight;
  if(sight&&s.length>=2){
    const f=sight.fraction??1,mid=[s[0][0]+(s[1][0]-s[0][0])*f,s[0][1]+(s[1][1]-s[0][1])*f];
    line(s[0],mid,sightColor[sight.state]);
    if(sight.state==='blocked')line(mid,s[1],'#ff5146');
  }else for(let i=1;i<s.length+(overlay.closed&&s.length>2?1:0);i++)line(s[i-1],s[i%s.length],'#ffffffcc');
  ctx.fillStyle='#fff';
  for(const p of s)ctx.fillRect(p[0]-3*devicePixelRatio,p[1]-3*devicePixelRatio,6*devicePixelRatio,6*devicePixelRatio);
  return {xy,depth};
}
const fixed=(n:number)=>n.toFixed(3);
function Section({rows,length}:{rows:Row[];length:number}){
  let lo=Infinity,hi=-Infinity;
  for(const r of rows){lo=Math.min(lo,r.height);hi=Math.max(hi,r.height)}
  // At most about 4000 dots; the CSV keeps every row.
  const every=Math.ceil(rows.length/4000),dz=hi-lo||1;
  return <svg className="ovg-cloud-profile" viewBox="0 0 400 120" role="img" aria-label={'Mặt cắt '+rows.length+' điểm'}>
    {rows.filter((_,i)=>i%every===0).map((r,i)=><circle key={i} cx={4+392*r.station/length} cy={116-112*(r.height-lo)/dz} r="1.6" fill={asprs(r.classification)[1]}/>)}
  </svg>;
}
export default function CloudScene(){
  const [files,set]=useState<File[]>([]),[limit,lod]=useState(25000),[region,bounds]=useState('');
  const [job,run]=useState<{files:File[];region:string;limit:number}>(),[busy,wait]=useState(false);
  const [cloud,load]=useState<Cloud>(),[error,warn]=useState('');
  const canvas=useRef<HTMLCanvasElement>(null),[angle,turn]=useState([0,.62,1]);
  const [mode,paint]=useState<Mode>('height'),[filter,refine]=useState<Filter>({hidden:[]});
  const [ranges,type]=useState(['','','','']);
  const [picking,arm]=useState(false),[closed,close]=useState(false),[picks,mark]=useState<XYZ[]>([]);
  const [width,widen]=useState('2'),[corridor,cut]=useState<number>(),[sighting,look]=useState(false);
  const screen=useRef<{xy:Float32Array;depth:Float32Array}|undefined>(undefined),down=useRef([0,0]);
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
  const pair=picks.length>=2?[picks[0],picks[1]] as const:undefined;
  const sight=useMemo(()=>{
    if(!sighting||!cloud||!view||!pair)return;
    try{return lineOfSight(cloud,view.mask,pair[0],pair[1],cloud.epsg)}catch(e){return (e as Error).message}
  },[sighting,cloud,view,pair?.[0],pair?.[1]]);
  const section=useMemo(()=>{
    if(!cloud||!view||!pair||!corridor)return;
    try{return profile(cloud,view.mask,pair[0],pair[1],corridor,cloud.epsg)}catch(e){return (e as Error).message}
  },[cloud,view,pair?.[0],pair?.[1],corridor]);
  useEffect(()=>{
    const el=canvas.current;
    if(!cloud||!el||!view)return;
    let frame=0;
    const overlay={picks,closed,sight:typeof sight==='object'?sight:undefined};
    const draw=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{screen.current=render(el,cloud,angle,view.mask,mode,overlay)})};
    const resize=new ResizeObserver(draw);
    resize.observe(el);draw();
    return ()=>{resize.disconnect();cancelAnimationFrame(frame)};
  },[cloud,angle,view,mode,picks,closed,sight]);
  const range=cloud&&extent(cloud.points);
  const legend=useMemo(()=>cloud?.classes&&classCounts(cloud.classes),[cloud]);
  const result=useMemo(()=>{
    if(picks.length<(closed?3:2))return;
    try{return measure(picks,cloud?.epsg,closed)}catch(e){return (e as Error).message}
  },[picks,closed,cloud?.epsg]);
  const apply=()=>{
    try{
      refine({...filter,height:span(ranges[0],ranges[1],'Độ cao'),intensity:span(ranges[2],ranges[3],'Cường độ')});warn('');
    }catch(e){warn((e as Error).message)}
  };
  const bound=(i:number,label:string)=><input aria-label={label} inputMode="decimal" value={ranges[i]}
    onChange={e=>type(r=>r.map((v,j)=>j===i?e.target.value:v))}/>;
  const choose=(e:MouseEvent<HTMLCanvasElement>)=>{
    const p=screen.current,r=e.currentTarget.getBoundingClientRect();
    if(!picking||!cloud||!view||!p||Math.hypot(e.clientX-down.current[0],e.clientY-down.current[1])>4)return;
    const i=pick(p.xy,p.depth,view.mask,(e.clientX-r.left)*devicePixelRatio,(e.clientY-r.top)*devicePixelRatio,6*devicePixelRatio);
    if(i<0){warn('Không trúng điểm nào trong 6 px.');return}
    warn('');mark(m=>[...m,[cloud.points[3*i],cloud.points[3*i+1],cloud.points[3*i+2]]]);
  };
  const draw=()=>{
    const n=Number(width.replace(',','.'));
    if(!(n>=.1&&n<=1000)){warn('Bề rộng hành lang 0,1–1000 m.');return}
    warn('');cut(n);
  };
  const save=async()=>{
    if(typeof section!=='object'||!cloud)return;
    const crs=exchange.find(c=>c.code===cloud.epsg);
    const lonlat=crs&&await inversion(crs);
    const url=URL.createObjectURL(new Blob([profileCsv(section.rows,lonlat)],{type:'text/csv'})),a=document.createElement('a');
    a.href=url;a.download='mat-cat.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const reset=()=>{mark([]);cut(undefined);look(false)};
  const unit=frame(cloud?.epsg)==='source'?' đơn vị nguồn':' m';
  return <>
    <strong>Đám mây điểm và lưới</strong>
    <input type="file" multiple aria-label="Mở dữ liệu 3D" accept=".las,.laz,.nc,.glb,.obj,.json" onChange={e=>{
      const files=Array.from(e.target.files??[]);e.target.value='';
      if(files.length){set(files);bounds('');reset();run({files,region:'',limit})}
    }}/>
    <small>LAS, LAZ, COPC, NetCDF tĩnh, GLB hoặc OBJ (10 MiB, 100 000 tam giác) · 64 MiB · 2 triệu điểm. EPT và 3D Tiles cần chọn cả JSON và ô gốc. Đọc trong trình duyệt.</small>
    <div className="ovg-space-actions"><label>Giới hạn điểm<select aria-label="Giới hạn điểm" value={limit} onChange={e=>lod(+e.target.value)}>
      {[5000,25000,100000].map(n=><option key={n}>{n}</option>)}</select></label>
      <button onClick={()=>turn([0,.62,1])}>Đặt lại góc</button></div>
    <div className="ovg-space-actions">
      <input aria-label="Vùng dữ liệu 3D" value={region} placeholder="xmin ymin xmax ymax" onChange={e=>bounds(e.target.value)}/>
      <button disabled={!files.length} onClick={()=>window.dispatchEvent(new CustomEvent('ov:open-3d',{detail:files}))}>Mở trong OpenViệt 3D</button>
      <button disabled={!files.length} onClick={()=>run({files,region,limit})}>Lọc vùng</button>
      {busy&&<button onClick={()=>{run(undefined);wait(false)}}>Hủy đọc</button>}
    </div>
    {busy&&<small role="status">Đang giải mã…</small>}{error&&<p role="alert">{error}</p>}
    {cloud&&range&&view&&<>
      <strong role="status">{cloud.kind} · {view.shown} hiển thị · {cloud.inside} trong vùng / {cloud.count}</strong>
      <div className="ovg-space-actions"><label>Tô màu<select aria-label="Tô màu điểm" value={mode} onChange={e=>paint(e.target.value as Mode)}>
        <option value="height">Độ cao</option>{cloud.classes&&<option value="class">Lớp ASPRS</option>}</select></label>
        <label><input type="checkbox" checked={picking} onChange={e=>arm(e.target.checked)}/>Chọn điểm</label>
        <label><input type="checkbox" checked={closed} onChange={e=>close(e.target.checked)}/>Đa giác</label>
        <button disabled={!picks.length} onClick={reset}>Xóa điểm</button></div>
      <canvas ref={canvas} className={'ovg-cloud-canvas'+(picking?' picking':'')} aria-label="Xem điểm theo độ cao"
        onPointerDown={e=>{down.current=[e.clientX,e.clientY];e.currentTarget.setPointerCapture(e.pointerId)}}
        onPointerMove={e=>{if(e.buttons===1&&e.currentTarget.hasPointerCapture(e.pointerId))
          turn(([a,b,z])=>[a+e.movementX*.01,Math.max(-1.57,Math.min(1.57,b+e.movementY*.01)),z])}}
        onClick={choose}
        onWheel={e=>turn(([a,b,z])=>[a,b,Math.max(.2,Math.min(15,z*Math.exp(-e.deltaY*.001)))])}/>
      <small>Kéo để xoay · cuộn để phóng · tọa độ gốc của mẫu{cloud.epsg?' · EPSG:'+cloud.epsg:''}</small>
      <small>{range.min.map((n,i)=>'XYZ'[i]+' '+n.toFixed(2)+' – '+range.max[i].toFixed(2)).join(' · ')}</small>
      {picks.length>0&&<output className="ovg-cloud-result" aria-label="Kết quả đo">{picks.length} điểm đã chọn
        {typeof result==='string'?' · '+result:result&&<>
          {result.legs.length===1?<> · SD {fixed(result.sd)}{unit} · HD {fixed(result.hd)}{unit} · ΔH {fixed(result.dh)}{unit}</>:
            <> · Dài 3D {fixed(result.sd)}{unit} · ngang {fixed(result.hd)}{unit} · ΔH {fixed(result.dh)}{unit}</>}
          {result.area!==undefined&&<> · Diện tích ngang {fixed(result.area)}{unit}²</>}</>}
      </output>}
      <div className="ovg-space-actions">
        <label>Bề rộng hành lang (m)<input aria-label="Bề rộng hành lang" inputMode="decimal" value={width} onChange={e=>widen(e.target.value)}/></label>
        <button disabled={!pair} onClick={draw}>Mặt cắt</button>
        <button disabled={!pair} onClick={()=>look(true)}>Tầm nhìn</button>
      </div>
      {typeof section==='string'&&<small>{section}</small>}
      {typeof section==='object'&&<div className="ovg-cloud-section">
        <Section rows={section.rows} length={section.length}/>
        <small>{section.rows.length} điểm trong hành lang {corridor}{unit} · dài {fixed(section.length)}{unit}
          {!exchange.some(c=>c.code===cloud.epsg)&&' · Không rõ hệ tọa độ: CSV để trống kinh độ, vĩ độ.'}</small>
        <button onClick={save}>Tải CSV mặt cắt</button>
      </div>}
      {sight&&<output className="ovg-cloud-result" aria-label="Kết quả tầm nhìn">{typeof sight==='string'?sight:
        sight.state==='visible'?'Thấy được':sight.state==='blocked'?'Bị chắn tại lý trình '+fixed(sight.station!)+unit+', độ cao '+fixed(sight.height!):
        'Chưa xác định: '+sight.unknown+'/'+(sight.samples-1)+' mẫu không có điểm'}</output>}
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
