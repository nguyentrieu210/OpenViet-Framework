import {useLayoutEffect, useMemo, useRef, useState, type PointerEvent} from 'react';
import {IconCompass, IconMinus, IconPause, IconPlayArrow, IconPlus} from '@arco-design/web-react/icon';
import {geoArea, geoCentroid, geoDistance, geoGraticule10, geoOrthographic, geoPath, type GeoPermissibleObjects} from 'd3-geo';
import {feature} from 'topojson-client';
import world from 'world-atlas/land-110m.json';
import {targetKey,type GisSelection} from '@openviet-framework/workbench/gis/map';
import type {GlobeProps as Props,GlobeLayer} from '@openviet-framework/workbench/gis/map';
import './globe.css';

type XY = [number,number];

type Camera = {center:XY; zoom:number};
type Item = {
  key:string; target:GisSelection; shape:GeoPermissibleObjects; center:XY; layer:GlobeLayer;
  point:boolean; line:boolean; label:string; atZoom?:ReturnType<NonNullable<GlobeLayer['labelPlan']>>; color:string;
};
const land = feature(world as unknown as Parameters<typeof feature>[0], 'land');
const graticule = geoGraticule10();
const cities: [string,XY][] = [
  ['Hà Nội',[105.848,21.035]],['TP. Hồ Chí Minh',[106.703,10.762]],['Đà Nẵng',[108.25,16.06]],
  ['Cần Thơ',[105.77,10.05]],['Vinh',[105.68,18.7]],['Nha Trang',[109.17,12.25]],
];
const clamp = (n:number,min:number,max:number) => Math.max(min,Math.min(max,n));
const longitude = (n:number) => ((n+180)%360+360)%360-180;
const same = (item:Item, s:GisSelection|null) => item.target.layerId===s?.layerId && item.target.featureId===s.featureId;

// D3 uses clockwise exterior rings on the sphere, while GeoJSON inputs may
// use the opposite convention. Never mutate the file or its edit history.
function orient(rings:XY[][]) {
  return rings.map((ring,i) => {
    const reversed = geoArea({type:'Polygon',coordinates:[ring]}) > Math.PI*2;
    return reversed !== (i>0) ? ring.slice().reverse() : ring;
  });
}

function scene(layers:GlobeLayer[]) {
  const items:Item[] = [];
  for (const layer of layers.slice().reverse()) {
    if (!layer.visible) continue;
    for (const f of layer.features) {
      const g = f.geometry;
      if (!g) continue;
      const shape = (g.type==='Polygon' ? {...g,coordinates:orient(g.coordinates as XY[][])} :
        g.type==='MultiPolygon' ? {...g,coordinates:(g.coordinates as XY[][][]).map(orient)} : g) as GeoPermissibleObjects;
      const props=f.properties??{},tint=layer.colorFor?.(props)??layer.color,paint=layer.paintFor?.(props,tint);
      const label = layer.textFor?layer.textFor(props):layer.style?.label && f.properties && Object.hasOwn(f.properties,layer.style.label) ? f.properties[layer.style.label] : null;
      const target={layerId:layer.id,featureId:f.id};
      const base=label==null || typeof label==='object'?'':String(label).slice(0,96);
      items.push({shape,key:targetKey(target),layer:paint?{...layer,style:{...layer.style,...paint}}:layer,color:paint?.color??tint,center:geoCentroid(shape),target,
        point:g.type.endsWith('Point'),line:g.type.endsWith('LineString'),
        label:base,atZoom:layer.labelPlan?.(f.id,props,base)});
    }
  }
  return items;
}

function viewport(canvas:HTMLCanvasElement,{center,zoom}:Camera) {
  const cx=canvas.clientWidth/2,cy=canvas.clientHeight/2,r=Math.min(cx,cy)*.85*zoom;
  const projection=geoOrthographic().translate([cx,cy]).rotate([-center[0],-center[1]]).scale(r).precision(.45);
  return {cx,cy,r,projection};
}

// Project only the candidate geometry. No paint, backing-store resize or CSS/device pixel conversion.
function hitTest(canvas:HTMLCanvasElement,camera:Camera,items:Item[],[x,y]:XY) {
  const ctx=canvas.getContext('2d');
  const {cx,cy,r,projection}=viewport(canvas,camera);
  if(!ctx||!r||Math.hypot(x-cx,y-cy)>r)return null;
  const path=geoPath(projection,ctx);
  ctx.save();
  try {
    ctx.resetTransform();
    ctx.lineJoin=ctx.lineCap='round';
    for(let i=items.length-1;i>=0;i--){
      const {layer,shape,point,line,target}=items[i];
      if(layer.selectable===false)continue;
      ctx.beginPath();
      path.pointRadius(Math.max(6,(layer.style?.radius??5)+1))(shape);
      if(!line&&ctx.isPointInPath(x,y,'evenodd'))return target;
      ctx.lineWidth=Math.max(10,layer.style?.width??2);
      if(!point&&ctx.isPointInStroke(x,y))return target;
    }
    return null;
  } finally {
    ctx.beginPath();
    ctx.restore();
  }
}

function paint(canvas:HTMLCanvasElement, camera:Camera, items:Item[], selected:GisSelection|null, grid:boolean, marked?:ReadonlySet<string>) {
  const ctx = canvas.getContext('2d');
  const w=canvas.clientWidth, h=canvas.clientHeight;
  if (!ctx || !w || !h) return null;
  const ratio=Math.min(devicePixelRatio || 1,2);
  const width=Math.round(w*ratio), height=Math.round(h*ratio);
  if (canvas.width!==width || canvas.height!==height) {
    canvas.width=width;
    canvas.height=height;
  }
  const {center,zoom}=camera;
  canvas.dataset.lon=center[0].toFixed(4);
  canvas.dataset.lat=center[1].toFixed(4);
  canvas.dataset.zoom=zoom.toFixed(3);
  const {cx,cy,r,projection}=viewport(canvas,camera);
  const path=geoPath(projection,ctx);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.clearRect(0,0,w,h);
  ctx.lineJoin='round';
  ctx.lineCap='round';
  const disc=()=>{ ctx.beginPath(); ctx.arc(cx,cy,r,0,Math.PI*2); };
  ctx.save();
  const halo=ctx.createRadialGradient(cx,cy,r,cx,cy,r+Math.min(64,r*.19));
  halo.addColorStop(0,'rgba(55,180,255,.57)');
  halo.addColorStop(.15,'rgba(47,144,248,.24)');
  halo.addColorStop(1,'rgba(35,124,246,0)');
  ctx.fillStyle=halo;
  ctx.fillRect(0,0,w,h);
  disc();
  ctx.clip();
  const ocean=ctx.createRadialGradient(cx-r*.36,cy-r*.44,0,cx,cy,r*1.1);
  ocean.addColorStop(0,'#2c91b1');
  ocean.addColorStop(.6,'#145883');
  ocean.addColorStop(1,'#082f5e');
  ctx.fillStyle=ocean;
  ctx.fillRect(0,0,w,h);
  const terrain=ctx.createLinearGradient(cx,cy-r,cx,cy+r);
  terrain.addColorStop(0,'#dde9df');
  terrain.addColorStop(.23,'#a4b99f');
  terrain.addColorStop(.38,'#c2b384');
  terrain.addColorStop(.52,'#6fb48e');
  terrain.addColorStop(.7,'#c8ae80');
  terrain.addColorStop(1,'#bbd6d6');
  ctx.beginPath();
  path(land);
  ctx.fillStyle=terrain;
  ctx.fill();
  ctx.strokeStyle='rgba(178,246,242,.72)';
  ctx.lineWidth=.85;
  ctx.stroke();
  if (grid) {
    ctx.beginPath();
    path(graticule);
    ctx.strokeStyle='rgba(216,243,255,.23)';
    ctx.lineWidth=.65;
    ctx.stroke();
  }
  const shade=ctx.createRadialGradient(cx-r*.43,cy-r*.41,0,cx-r*.43,cy-r*.41,r*1.62);
  shade.addColorStop(0,'rgba(217,254,255,.16)');
  shade.addColorStop(.42,'rgba(7,26,47,.03)');
  shade.addColorStop(.73,'rgba(4,13,40,.52)');
  shade.addColorStop(1,'rgba(3,10,35,.88)');
  ctx.fillStyle=shade;
  ctx.fillRect(0,0,w,h);
  const rim=ctx.createRadialGradient(cx,cy,r*.84,cx,cy,r);
  rim.addColorStop(0,'rgba(67,173,249,0)');
  rim.addColorStop(.86,'rgba(87,189,255,.16)');
  rim.addColorStop(1,'rgba(150,228,255,.58)');
  ctx.fillStyle=rim;
  ctx.fillRect(0,0,w,h);

  const focus=items.find(item=>same(item,selected));
  function draw(item:Item, highlight:boolean) {
    if (!ctx) return;
    const {layer,line,point}=item;
    const size=layer.style?.width ?? 2;
    const radius=layer.style?.radius ?? 5;
    ctx.beginPath();
    path.pointRadius(radius)(item.shape);
    ctx.globalAlpha=highlight ? 1 : layer.style?.opacity ?? 1;
    if (!line) {
      ctx.fillStyle=item.color;
      if (!point) ctx.globalAlpha*=.34;
      ctx.fill('evenodd');
      ctx.globalAlpha=highlight ? 1 : layer.style?.opacity ?? 1;
    }
    ctx.lineWidth=highlight ? size+5 : size+1.8;
    ctx.strokeStyle=highlight ? '#ffbf47' : layer.style?.outline??'rgba(248,253,255,.84)';
    ctx.stroke();
    ctx.strokeStyle=item.color;
    ctx.lineWidth=size;
    ctx.stroke();
    ctx.globalAlpha=1;
  }
  for (const item of items) draw(item,item===focus||!!marked?.has(item.key));
  ctx.restore();
  disc();
  ctx.lineWidth=1.1;
  ctx.strokeStyle='rgba(154,228,255,.65)';
  ctx.stroke();

  // Reserve space for selected labels before other features and city names.
  const boxes:[number,number,number,number][]=[];
  ctx.textBaseline='middle';
  const level=clamp(Math.log2(2*Math.PI*r/512),0,24);
  function annotate(point:XY,base:string,item?:Item,left=false) {
    if (!ctx || !point.every(Number.isFinite) || geoDistance(center,point)>1.46 || boxes.length>=100) return;
    const labels=item?.layer.style?.labels;
    if(item&&labels?.labelSelectedOnly&&item!==focus&&!marked?.has(item.key))return;
    const custom=item?.atZoom?.(level);
    const text=item?.atZoom?custom?.text:base;
    const position=custom?.position??point;
    if(!text||geoDistance(center,position)>1.46)return;
    const projected=projection(position);
    if (!projected) return;
    const [x,y]=projected,px=custom?.size??labels?.labelSize??12;
    ctx.font='600 '+px+'px "Segoe UI", sans-serif';
    const len=ctx.measureText(text).width;
    const mid=custom?.position?x:x+(left?-1:1)*(10+len/2);
    const angle=(custom?.rotation??0)*Math.PI/180;
    const cos=Math.abs(Math.cos(angle)),sin=Math.abs(Math.sin(angle));
    const dx=(len*cos+px*sin)/2+2,dy=(px*cos+len*sin)/2+2;
    if (mid-dx<3 || mid+dx>w-3 || y-dy<2 || y+dy>h-2 ||
      boxes.some(([a,b,c,d])=>Math.abs(c-y)<d+dy+2 && Math.abs(mid-a)<b+dx+2)) return;
    boxes.push([mid,dx,y,dy]);
    ctx.save();
    const ink=custom?.color??labels?.labelColor;
    if (!item) {
      ctx.beginPath(); ctx.arc(x,y,2.5,0,Math.PI*2);
      ctx.strokeStyle='#123549'; ctx.lineWidth=2; ctx.stroke();
      ctx.fillStyle='#fff9d5'; ctx.fill();
    }else if(custom?.position&&custom.callout){
      const origin=projection(point);
      if(origin){
        ctx.beginPath();ctx.moveTo(...origin);ctx.lineTo(x,y);
        ctx.lineWidth=1;ctx.strokeStyle=ink??'#142638';ctx.stroke();
      }
    }
    ctx.translate(mid,y);ctx.rotate(angle);
    if(labels?.labelBackground){
      ctx.fillStyle='rgba(255,255,255,.93)';ctx.fillRect(-len/2-2,-px/2-2,len+4,px+4);
    }
    const rgb=ink?parseInt(ink.slice(1),16):0xffffff;
    const dark=(rgb>>16)*.3+((rgb>>8)&255)*.59+(rgb&255)*.11<146;
    ctx.lineWidth=3;
    ctx.strokeStyle=dark?'rgba(255,255,255,.9)':'rgba(0,20,36,.85)';
    ctx.strokeText(text,-len/2,0);
    ctx.fillStyle=ink??(item?'#fff':'#fff9de');
    ctx.fillText(text,-len/2,0);
    ctx.restore();
  }
  if (focus) annotate(focus.center,focus.label,focus);
  for (const item of items) if (item!==focus&&(item.label||item.atZoom)) annotate(item.center,item.label,item);
  cities.forEach(([name,point],i)=>{if (i<3 || zoom>=2) annotate(point,name,undefined,i===0 || i===3 || i===4);});
}

export default function GlobeView({active,layers,selected,choose,grid,focusKey,center,pick,marked,toggleGrid,resume}:Props) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const camera=useRef<Camera>({center:[...(resume?.current?.center??center)],zoom:resume?.current?.zoom??1});
  const drag=useRef<{pointer:number; x:number; y:number; start:XY; moved:boolean}|null>(null);
  const frame=useRef<()=>void>(()=>{});
  const lastFocus=useRef(focusKey);
  const items=useMemo(()=>scene(layers),[layers]);
  const [spinning,spin]=useState(resume?.current?.spinning??true);
  useLayoutEffect(()=>()=>{
    if(resume)resume.current={...camera.current,center:[...camera.current.center],spinning};
  },[resume,spinning]);

  function lookAt(position:XY, zoom=camera.current.zoom) {
    spin(false);
    camera.current={center:[longitude(position[0]),clamp(position[1],-90,90)],zoom:clamp(zoom,.55,10)};
    frame.current();
  }
  function zoomBy(factor:number) { lookAt(camera.current.center,camera.current.zoom*factor); }
  function home() { lookAt([107,16],1); }

  useLayoutEffect(()=>{
    if (!active || lastFocus.current===focusKey) return;
    lastFocus.current=focusKey;
    const item=items.find(f=>same(f,selected));
    if (item?.center.every(Number.isFinite)) lookAt(item.center,Math.max(camera.current.zoom,2.25));
  },[active,focusKey,items,selected]);

  useLayoutEffect(()=>{
    const node=canvas.current;
    if (!active || !node) return;
    let raf=0, last=0;
    function tick(time:number) {
      raf=0;
      if (!node || document.hidden || !node.clientWidth || !node.clientHeight) return;
      if (spinning && last && time-last<30) { schedule(); return; }
      if (spinning && last && !drag.current) {
        const view=camera.current;
        view.center[0]=longitude(view.center[0]+Math.min(80,time-last)*.0025/view.zoom);
      }
      last=time;
      paint(node,camera.current,items,selected,grid,marked);
      if (spinning) schedule();
    }
    function schedule() { if (!raf && !document.hidden) raf=requestAnimationFrame(tick); }
    function refresh() {
      cancelAnimationFrame(raf);
      last=raf=0;
      schedule();
    }
    function wheel(event:WheelEvent) {
      event.preventDefault();
      zoomBy(Math.exp(-clamp(event.deltaY*(event.deltaMode===1?16:1),-150,150)*.0018));
    }
    frame.current=schedule;
    const size=new ResizeObserver(refresh);
    size.observe(node);
    document.addEventListener('visibilitychange',refresh);
    node.addEventListener('wheel',wheel,{passive:false});
    schedule();
    return ()=>{
      frame.current=()=>{};
      cancelAnimationFrame(raf);
      size.disconnect();
      document.removeEventListener('visibilitychange',refresh);
      node.removeEventListener('wheel',wheel);
    };
  },[active,spinning,items,selected,grid,marked]);

  function down(e:PointerEvent<HTMLCanvasElement>) {
    if (!active || e.button!==0 || !e.isPrimary) return;
    spin(false);
    e.currentTarget.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,start:camera.current.center,moved:false};
  }
  function move(e:PointerEvent<HTMLCanvasElement>) {
    const d=drag.current;
    if (!d || d.pointer!==e.pointerId) return;
    const dx=e.clientX-d.x,dy=e.clientY-d.y;
    if (!d.moved && Math.hypot(dx,dy)<3) return;
    d.moved=true;
    const node=e.currentTarget;
    const speed=180/Math.PI/(.425*Math.min(node.clientWidth,node.clientHeight)*camera.current.zoom);
    lookAt([d.start[0]-dx*speed,d.start[1]+dy*speed]);
  }
  function up(e:PointerEvent<HTMLCanvasElement>) {
    const d=drag.current;
    if (!d || d.pointer!==e.pointerId) return;
    drag.current=null;
    if (d.moved || e.type!=='pointerup') return;
    const box=e.currentTarget.getBoundingClientRect();
    if(!active||!box.width||!box.height)return;
    const node=e.currentTarget;
    const hit=hitTest(node,camera.current,items,[(e.clientX-box.left)*node.clientWidth/box.width,
      (e.clientY-box.top)*node.clientHeight/box.height]);
    const mode=e.altKey?'remove':e.shiftKey||e.ctrlKey||e.metaKey?'add':'replace';
    if(pick){
      if(hit||mode==='replace')pick(hit?[hit]:[],mode);
    }else choose(hit);
  }
  return <div className="ov-globe" data-spinning={active && spinning}>
    <canvas ref={canvas} data-testid="gis-globe-canvas" tabIndex={0}
      aria-label="Địa cầu. Dùng phím mũi tên để quay, cộng trừ để thu phóng, phím cách để dừng hoặc tiếp tục, Home về Việt Nam."
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
      onKeyDown={e=>{
        const [lon,lat]=camera.current.center;
        const step=(e.shiftKey?20:5)/camera.current.zoom;
        switch (e.key) {
          case 'ArrowLeft': lookAt([lon-step,lat]); break;
          case 'ArrowRight': lookAt([lon+step,lat]); break;
          case 'ArrowDown': lookAt([lon,lat-step]); break;
          case 'ArrowUp': lookAt([lon,lat+step]); break;
          case '+': case '=': zoomBy(1.25); break;
          case '-': zoomBy(.8); break;
          case 'Home': home(); break;
          case ' ': if (!e.repeat) spin(!spinning); break;
          case 'Escape': choose(null); break;
          default: return;
        }
        e.preventDefault();
        e.stopPropagation();
      }}/>
    <div role="group" aria-label="Điều khiển địa cầu" className="ov-globe-tools">
      <button type="button" onClick={()=>spin(!spinning)}>{spinning ? <IconPause/> : <IconPlayArrow/>}{spinning?'Dừng xoay':'Tiếp tục xoay'}</button>
      {toggleGrid&&<button type="button" aria-label="Lưới địa cầu" aria-pressed={grid} onClick={toggleGrid}>Lưới</button>}
      <button type="button" onClick={home}><IconCompass/>Về Việt Nam</button>
      <button type="button" onClick={()=>zoomBy(1.25)} title="Phóng to địa cầu" aria-label="Phóng to địa cầu"><IconPlus/></button>
      <button type="button" onClick={()=>zoomBy(.8)} title="Thu nhỏ địa cầu" aria-label="Thu nhỏ địa cầu"><IconMinus/></button>
    </div>
  </div>;
}
