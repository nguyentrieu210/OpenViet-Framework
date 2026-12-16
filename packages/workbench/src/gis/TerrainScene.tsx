import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Map as MapLibre,NavigationControl,type GeoJSONSource} from 'maplibre-gl';
import './MapLibreSurface';
import {useGis} from './projectModel';
import type {Camera} from './useMapDocument';
import {terrainSource} from './terrainSource';
import {targetKey} from './mapSelection';
import {traces} from './cadFrame';
import {GisError} from './api';
import {metadata,type Raster} from './raster';

const world=2*Math.PI*6378137/512;
function pose(c:Camera){
  return {center:c.center,bearing:c.bearing,zoom:Math.max(0,Math.min(22,Math.log2(world/c.resolution))),pitch:c.pitch};
}
function build(m:ReturnType<typeof useGis>,height:string){
  const features=[];
  let left=100000,omitted=0;
  for(const layer of m.mapLayers.slice().reverse()){
    const row=m.layers.find(l=>l.meta.id===layer.id);
    if(!row||row.error||!row.meta.readable)continue;
    for(const f of layer.features){
      if(!f.geometry)continue;
      if(features.length>=5000||left<0){omitted++;continue}
      let parts;
      try{parts=traces(f.geometry)}catch{omitted++;continue}
      if((left-=parts.reduce((n,p)=>n+p.points.length,0))<0){omitted++;continue}
      const h=height&&layer.id===m.layer?.meta.id?Number(f.properties[height]):0;
      const id=targetKey({layerId:layer.id,featureId:f.id});
      const active=m.selected?.featureId===f.id&&m.selected?.layerId===layer.id;
      features.push({type:'Feature',geometry:f.geometry,properties:{
        id,tint:active?'#ff8a21':layer.colorFor?.(f.properties)??layer.color,
        h:Number.isFinite(h)&&h>0&&h<=2000?h:0
      }});
    }
  }
  return {data:{type:'FeatureCollection',features} as Parameters<GeoJSONSource['setData']>[0] & {type:'FeatureCollection'},omitted,count:features.length};
}
export default function TerrainScene(){
  const m=useGis(),host=useRef<HTMLDivElement>(null),map=useRef<MapLibre|null>(null);
  const original=useRef(m.doc.live.current),last=useRef(m),[linked,link]=useState(true),[height,extrude]=useState('');
  const [dem,select]=useState<Raster>(),[options,list]=useState<Raster[]>([]),[message,note]=useState('');
  const [pitch,tilt]=useState(45),[ready,mark]=useState(false),[scale,adjust]=useState(1);
  const load=useRef<AbortController|null>(null);
  last.current=m;
  const fields=m.layer?.meta.fields.filter(f=>m.layer?.features.some(row=>typeof row.properties[f.id]==='number'))??[];
  const key=fields.find(f=>height===m.layer?.meta.id+':'+f.id)?.id??'';
  const rows=useMemo(()=>build(m,key),[m.mapLayers,m.selected,m.layer?.meta.id,key,m.layers]);
  const scene=useRef(rows);scene.current=rows;
  const base=m.terrain.startsWith('google-')?m.terrain:'';
  const saved=useRef<Camera|undefined>(undefined);
  useEffect(()=>()=>load.current?.abort(),[]);
  async function rasters(){
    load.current?.abort();
    const c=new AbortController();load.current=c;note('');
    try{
      const items=(await m.gis.rasters(m.scope,c.signal)).map(metadata).filter(r=>
        r.method==='band'&&(r.output_bands??1)===1&&r.legend[0]>=-10000&&r.legend[1]<=20000);
      c.signal.throwIfAborted();
      list(items);select(undefined);
      if(!items.length)note('Chưa có raster đơn băng phù hợp trong dự án.');
    }catch(e){
      if(c.signal.aborted)return;
      if(e instanceof GisError&&e.status===401)m.expire();
      select(undefined);list([]);note('Không đọc được danh sách địa hình.');
    }
  }
  useLayoutEffect(()=>{
    if(!host.current)return;
    mark(false);note('');
    let disposed=false;
    const camera=saved.current??original.current??m.doc.live.current??{center:[107,16] as [number,number],resolution:500,bearing:0,pitch};
    let view:MapLibre;
    try{
      view=new MapLibre({container:host.current,style:{version:8,sources:{},layers:[
        {id:'ground',type:'background',paint:{'background-color':'#b8cdd8'}}
      ]},...pose(camera),pitch:saved.current?.pitch??(camera.pitch||45),minZoom:0,maxZoom:22,maxPitch:60,
        refreshExpiredTiles:false,renderWorldCopies:false,attributionControl:false,trackResize:false,fadeDuration:0});
    }catch{note('Không khởi tạo được WebGL. Bản đồ chính vẫn sử dụng được.');return}
    map.current=view;
    const surface=dem?terrainSource(m.gis,m.scope,dem,status=>{
      if(disposed)return;
      if(status===401)last.current.expire();
      if(status===403){select(undefined);list([])}
      note('Thiếu dữ liệu địa hình tại vùng này.');
    }):undefined;
    view.addControl(new NavigationControl({visualizePitch:true}),'top-right');
    const size=new ResizeObserver(()=>view.resize());size.observe(host.current);
    view.on('load',()=>{
      if(disposed)return;
      if(base){
        view.addSource('sat',{type:'raster',tileSize:256,maxzoom:20,
          tiles:['https://mt0.google.com/vt/lyrs='+(base==='google-hybrid'?'y':'s')+'&x={x}&y={y}&z={z}']});
        view.addLayer({id:'photo',source:'sat',type:'raster'});
      }
      if(dem&&surface){
        view.addSource('relief',{type:'raster-dem',tiles:[surface.url],encoding:'mapbox',bounds:dem.bounds,tileSize:256,maxzoom:dem.maxzoom});
        view.addLayer({id:'shade',source:'relief',type:'hillshade',paint:{'hillshade-exaggeration':.34}});
        view.setTerrain({source:'relief',exaggeration:scale});
      }
      view.addSource('items',{type:'geojson',data:scene.current.data});
      view.addLayer({id:'areas',source:'items',type:'fill',filter:['==','$type','Polygon'],
        paint:{'fill-color':['get','tint'],'fill-opacity':.43}});
      view.addLayer({id:'edges',source:'items',type:'line',filter:['!=','$type','Point'],
        paint:{'line-color':['get','tint'],'line-width':2}});
      view.addLayer({id:'solid',source:'items',type:'fill-extrusion',
        filter:['all',['==',['geometry-type'],'Polygon'],['>',['get','h'],0]],
        paint:{'fill-extrusion-height':['get','h'],'fill-extrusion-color':['get','tint'],'fill-extrusion-opacity':.92}});
      view.addLayer({id:'markers',source:'items',type:'circle',filter:['==','$type','Point'],
        paint:{'circle-radius':6,'circle-color':['get','tint'],'circle-stroke-width':1,'circle-stroke-color':'white'}});
      tilt(Math.round(view.getPitch()));mark(true);
    });
    view.on('error',e=>{if(!disposed)note(('sourceId' in e&&e.sourceId==='sat')?'Chưa tải đủ ảnh nền 3D.':'Không hiển thị được một phần cảnh 3D.')});
    view.on('moveend',()=>{
      const center=view.getCenter();
      saved.current={center:[center.lng,center.lat],bearing:view.getBearing(),resolution:world/2**view.getZoom(),pitch:view.getPitch()};
      tilt(Math.round(view.getPitch()));
    });
    view.on('click',e=>{
      if(!view.getLayer('markers')||last.current.busy)return;
      const hit=view.queryRenderedFeatures(e.point,{layers:['markers','solid','edges','areas']})[0];
      if(!hit)return;
      for(const layer of last.current.mapLayers){
        const feature=layer.features.find(row=>targetKey({layerId:layer.id,featureId:row.id})===hit.properties.id);
        if(!feature)continue;
        if(layer.selectable)last.current.pick([{layerId:layer.id,featureId:feature.id}],'replace');
        return;
      }
    });
    return ()=>{disposed=true;map.current=null;size.disconnect();view.remove();surface?.dispose()};
  },[base,dem]);
  useEffect(()=>{
    const view=map.current;
    if(!ready||!view)return;
    const source=view.getSource<GeoJSONSource>('items');
    if(source)void source.setData(rows.data).catch(()=>{if(map.current===view)note('Không đọc được hình học.')});
  },[rows,ready]);
  useEffect(()=>{
    const view=map.current;
    if(ready&&view&&dem&&view.getSource('relief'))view.setTerrain({source:'relief',exaggeration:scale});
  },[scale,ready,dem]);
  useEffect(()=>{
    if(!linked)return;
    return m.doc.subscribe(c=>{
      const view=map.current;
      if(!view||view.isMoving())return;
      const p=pose(c);
      view.jumpTo({...p,pitch:view.getPitch()});
    });
  },[linked,m.doc.subscribe]);
  const status=m.layers.some(l=>l.visible&&(l.next||l.error||l.pending))||rows.omitted>0;
  return <>
    <div className="ovg-space-actions">
      <label><input type="checkbox" checked={linked} onChange={e=>{
        link(e.target.checked);
        if(e.target.checked&&m.doc.live.current)map.current?.jumpTo({...pose(m.doc.live.current),pitch});
      }}/> Theo bản đồ</label>
      <button disabled={!ready||m.busy} onClick={()=>{
        const view=map.current!;
        const c=view.getCenter();
        m.doc.moveCamera({center:[c.lng,c.lat],resolution:world/2**view.getZoom(),bearing:view.getBearing(),pitch:view.getPitch()});
      }}>Áp góc sang 2D</button>
      <button disabled={!ready||m.busy||!original.current} onClick={()=>{
        const c=original.current!;
        map.current?.jumpTo(pose(c));m.doc.moveCamera({...c});
      }}>Góc ban đầu</button>
    </div>
    <div className="ovg-space-actions">
      <label>Nghiêng {pitch}° <input type="range" aria-label="Độ nghiêng 3D" min={0} max={60} value={pitch}
        onChange={e=>map.current?.setPitch(Number(e.target.value))}/></label>
      <button onClick={rasters}>Địa hình</button>
      {fields.length>0&&<select aria-label="Chiều cao khối" value={key?height:''} onChange={e=>extrude(e.target.value)}>
        <option value="">Chiều cao (m)</option>{fields.map(f=><option key={f.id} value={m.layer!.meta.id+':'+f.id}>{f.name}</option>)}
      </select>}
    </div>
    {options.length>0&&<div className="ovg-space-actions">
      <select aria-label="Băng cao độ mét" value={dem?.id??''} onChange={e=>{
        const item=options.find(r=>r.id===e.target.value);
        if(item&&!confirm('Xác nhận băng chứa cao độ theo mét? Điểm thiếu dữ liệu hiển thị ở 0 m.'))return;
        select(item);
      }}>
        <option value="">Mặt phẳng</option>{options.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      {dem&&<label>Đứng ×{scale}<input type="range" min={1} max={5} value={scale} onChange={e=>adjust(+e.target.value)}/></label>}
    </div>}
    <div className="ovg-relief" ref={host} data-ready={ready} aria-label="Khung cảnh 3D"/>
    {base&&<small>© Google · <a href="https://www.google.com/intl/vi/help/terms_maps/" target="_blank" rel="noreferrer">Điều khoản</a></small>}
    <small role="status">{message||rows.count+' đối tượng'+(status?' · chỉ phần đã tải':'')+' · Kéo chuột phải để xoay'}</small>
    {dem&&<small>Ước tính từ ảnh 8 bit · bước {((dem.legend[1]-dem.legend[0])/255).toFixed(2)} m · ô trống 0 m. Chỉ xem, không đo cao độ.</small>}
  </>;
}
