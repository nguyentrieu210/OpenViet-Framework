import {capacity} from './capacity';
import {dash,marker,hatch} from './symbolGeometry';
import {registerSymbol} from './symbolSprite';
import {Map as MapLibre,setWorkerUrl,setWorkerCount,type GeoJSONSource,type LayerSpecification} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import {unproject,type MapView,type MapSize,type XY} from './mapGeometry';
import type {GisMapLayer,GisSelection} from './GisMap';
import type {GisGeometry} from './api';

setWorkerUrl(workerUrl);
setWorkerCount(Math.max(1,Math.min(capacity().workers,Math.floor((navigator.hardwareConcurrency||2)/2))));

type Item={ref:GisSelection;geometry:GisGeometry|null;color:string;style?:GisMapLayer['style']};
type Batch={key:string;items:Item[]};
type Rendered={id:string;rows:Item[];layers:string[]};
const resolution0=2*Math.PI*6378137/512;
const camera=(view:MapView,bearing:number,pitch:number)=>({
  center:unproject(view.center),zoom:Math.log2(resolution0/view.resolution),bearing,pitch
});

function batches(items:Item[]){
  const groups:Batch[]=[];
  // Preserve the workbench paint order, including mixed-geometry project sources.
  const seen=new Map<string,number>();
  for(const f of items){
    let last=groups.at(-1);
    if(!last||last.items[0].ref.layerId!==f.ref.layerId){
      const id=f.ref.layerId,n=seen.get(id)??0;
      seen.set(id,n+1);
      last={key:JSON.stringify([id,n,f.style?.glyph,f.style?.density,f.style?.density?.mode==='heat'?f.style.opacity:null]),items:[]};
      groups.push(last);
    }
    last.items.push(f);
  }
  return groups;
}
function data(rows:Item[]){
  return {type:'FeatureCollection' as const,features:rows.map((r,i)=>({
    type:'Feature' as const,id:i,properties:{weight:r.style?.heatWeight??1,tint:r.color,outline:r.style?.outline??'#ffffff',width:r.style?.width??2,radius:r.style?.radius??5,opacity:r.style?.opacity??1},geometry:r.geometry!
  }))};
}
function paint(source:string,item:Item,map:MapLibre):LayerSpecification[]{
  const kind=item.geometry?.type??'',glyph=item.style?.glyph??'';
  const mode=item.style?.density;
  if(mode?.mode==='heat')return [{id:source+'-heat',source,type:'heatmap',
    paint:{'heatmap-radius':mode.radius,'heatmap-intensity':mode.intensity,
      'heatmap-weight':['get','weight'],'heatmap-opacity':item.style?.opacity??1,
      'heatmap-color':['interpolate',['linear'],['heatmap-density'],0,'rgba(0,78,180,0)',
        .15,'#2976d9',.4,'#1ddcca',.65,'#fae149',.82,'#ff8732',1,'#d51345']}}];
  const point=kind.endsWith('Point')&&marker(glyph);
  const fill=kind.endsWith('Polygon')&&hatch(glyph);
  const pattern=kind.endsWith('LineString')?dash(glyph):undefined;
  const image='ov-glyph-'+(point?'point-':'area-')+glyph;
  if(point||fill)registerSymbol(map,image,glyph,!!point);
  const opacity:['get',string]=['get','opacity'],radius:['get',string]=['get','radius'],width:['get',string]=['get','width'];
  const outline:['get',string]=['get','outline'];
  const times=(v:typeof opacity,n:number):['*',typeof opacity,number]=>['*',v,n];
  const plus=(v:typeof width,n:number):['+',typeof width,number]=>['+',v,n];
  const color:['get',string]=['get','tint'];
  const layers:LayerSpecification[]=[
    {id:source+'-area',type:'fill',source,filter:['==','$type','Polygon'],
      paint:{'fill-color':color,'fill-opacity':times(opacity,glyph==='none'?0:.16),'fill-antialias':true}},
    {id:source+'-outline',type:'line',source,filter:['==','$type','Polygon'],
      layout:{'line-join':'round'},paint:{'line-color':outline,'line-width':plus(width,2),'line-opacity':times(opacity,.78)}},
    {id:source+'-border',type:'line',source,filter:['==','$type','Polygon'],
      layout:{'line-join':'round'},paint:{'line-color':color,'line-width':width,'line-opacity':opacity}},
    ...[true,false].map(casing=>({
      id:source+(casing?'-edge':'-line'),type:'line' as const,source,
      filter:['==','$type','LineString'] as ['==','$type','LineString'],
      layout:{'line-join':'round' as const,'line-cap':'round' as const},
      paint:{...(pattern?{'line-dasharray':pattern}:{}),'line-color':casing?outline:color,'line-width':plus(width,casing?2.5:0),'line-opacity':times(opacity,casing?.85:1)}
    })),
    {id:source+'-halo',type:'circle',source,filter:['==','$type','Point'],
      paint:{'circle-color':color,'circle-radius':times(radius,2),'circle-opacity':times(opacity,.13)}},
    {id:source+'-point',type:'circle',source,filter:['==','$type','Point'],
      paint:{'circle-color':color,'circle-radius':radius,'circle-opacity':opacity,
        'circle-stroke-width':1,'circle-stroke-color':outline,'circle-stroke-opacity':opacity}}
  ];
  if(fill)layers.splice(1,0,{id:source+'-hatch',type:'fill',source,filter:['==','$type','Polygon'],
    paint:{'fill-pattern':image,'fill-opacity':times(opacity,.65)}});
  if(point)layers.splice(-1,1,{id:source+'-symbol',type:'symbol',source,filter:['==','$type','Point'],
    layout:{'icon-image':image,'icon-allow-overlap':true,'icon-ignore-placement':true,'icon-size':times(radius,1/16)},
    paint:{'icon-color':color,'icon-halo-color':outline,'icon-halo-width':1,'icon-opacity':opacity}});
  return layers;
}

export function mountSurface(host:HTMLDivElement,fail:()=>void,ready:()=>void){
  let disposed=false,loaded=false,serial=0;
  const rendered=new Map<string,Rendered>();
  let rows:Item[]=[];
  let order:string[]=[];
  const map=new MapLibre({
    container:host,interactive:false,attributionControl:false,trackResize:false,renderWorldCopies:false,
    style:{version:8,sources:{},layers:[],transition:{duration:0,delay:0}},
    minZoom:-2,maxZoom:24,fadeDuration:0,transformConstrain:(center,zoom)=>({center,zoom}),
    canvasContextAttributes:{antialias:true,alpha:true}
  });
  let reduced=false;
  const gl=map.getCanvas().getContext('webgl2');
  const info=gl?.getExtension('WEBGL_debug_renderer_info');
  const software=!!gl&&!!info&&/swiftshader|llvmpipe|softpipe|software rasterizer/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
  const report=()=>{if(!disposed)fail()};
  map.on('error',report);
  map.on('webglcontextlost',report);
  function sync(){
    if(disposed||!loaded)return;
    const groups=batches(rows);
    const keys=new Set(groups.map(g=>g.key));
    for(const [key,slot] of rendered){
      if(keys.has(key))continue;
      slot.layers.forEach(id=>map.removeLayer(id));
      map.removeSource(slot.id);
      rendered.delete(key);
    }
    const next:string[]=[];
    let changed=false;
    for(const {items,key} of groups){
      const current=rendered.get(key);
      const id=current?.id??'ovg-'+(++serial);
      // Attribute data stays in the workbench. Only computed paint, geometry and a local numeric ID go to the worker.
      const geo=()=>data(items) as Parameters<GeoJSONSource['setData']>[0] & {type:'FeatureCollection'};
      if(!current){
        map.addSource(id,{type:'geojson',data:geo(),maxzoom:22,tolerance:0.375,buffer:96});
      }else if(current.rows.length!==items.length||items.some((item,i)=>{
        const prior=current.rows[i];
        return item.style?.heatWeight!==prior.style?.heatWeight||item.geometry!==prior.geometry||item.color!==prior.color||item.style?.outline!==prior.style?.outline||
          item.style?.radius!==prior.style?.radius||item.style?.width!==prior.style?.width||item.style?.opacity!==prior.style?.opacity;
      })){
        const source=map.getSource<GeoJSONSource>(id);
        if(!source)throw Error('Missing map source');
        const changes:NonNullable<Parameters<GeoJSONSource['updateData']>[0]['update']>=[];
        const stable=items.length===current.rows.length&&items.every((item,i)=>{
          const prior=current.rows[i];
          if(item.ref.featureId!==prior.ref.featureId||!item.geometry||item.color!==prior.color||
            item.style?.heatWeight!==prior.style?.heatWeight||item.style?.outline!==prior.style?.outline||
            item.style?.radius!==prior.style?.radius||item.style?.width!==prior.style?.width||item.style?.opacity!==prior.style?.opacity)return false;
          if(item.geometry!==prior.geometry)changes.push({id:i,newGeometry:item.geometry as NonNullable<typeof changes[number]['newGeometry']>});
          return changes.length<=Math.max(1,items.length/4);
        });
        if(stable&&changes.length&&source.loaded()){
          void source.updateData({update:changes}).catch(()=>{
            const active=rendered.get(key);
            if(active?.id===id&&map.getSource(id)===source)void source.setData(data(active.rows) as ReturnType<typeof geo>).catch(report);
          });
        }else void source.setData(geo()).catch(report);
      }
      const specs=paint(id,items[0],map);
      if(!current){
        specs.forEach(layer=>map.addLayer(layer));
        changed=true;
      }
      const ids=specs.map(l=>l.id);
      rendered.set(key,{id,rows:items,layers:ids});
      next.push(...ids);
    }
    if(changed||next.some((id,i)=>id!==order[i]))for(const id of next)map.moveLayer(id);
    order=next;
  }
  map.on('load',()=>{
    if(disposed)return;
    loaded=true;
    try{sync()}catch{report()}
  });
  map.on('idle',()=>{if(!disposed&&loaded)ready()});
  return {
    camera(view:MapView,size:MapSize,bearing:number,pitch:number,moving:boolean){
      if(!size.width||!size.height)return;
      // Only the vector framebuffer uses a lower pixel budget while dragging.
      // Keep the CSS viewport, hit testing, imagery, text and document geometry exact.
      const area=size.width*size.height;
      const ratio=software&&area>900000?Math.max(.48,Math.sqrt(350000/area)):Math.max(.65,Math.sqrt(550000/area));
      if(moving&&ratio<window.devicePixelRatio){
        if(Math.abs(map.getPixelRatio()-ratio)>.001)map.setPixelRatio(ratio);
        reduced=true;
      }else if(reduced){map.setPixelRatio(window.devicePixelRatio);reduced=false}
      const canvas=map.getCanvas();
      if(canvas.clientWidth!==Math.round(size.width)||canvas.clientHeight!==Math.round(size.height))map.resize();
      map.jumpTo(camera(view,bearing,pitch));
    },
    draw(items:Item[]){rows=items;sync()},
    hit([x,y]:XY):GisSelection|null{
      const hits=map.queryRenderedFeatures([[x-3,y-3],[x+3,y+3]]);
      for(const hit of hits){
        for(const entry of rendered.values()){
          if(entry.id===hit.source&&typeof hit.id==='number'){
            const ref=entry.rows[hit.id]?.ref;
            if(ref)return ref;
          }
        }
      }
      return null;
    },
    dispose(){disposed=true;map.remove();rendered.clear()}
  };
}
