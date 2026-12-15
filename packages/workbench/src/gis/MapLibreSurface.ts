import {Map as MapLibre,setWorkerUrl,setWorkerCount,type GeoJSONSource,type LayerSpecification} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import {unproject,type MapView,type MapSize,type XY} from './mapGeometry';
import type {GisMapLayer,GisSelection} from './GisMap';
import type {GisGeometry} from './api';

setWorkerUrl(workerUrl);
setWorkerCount(Math.max(1,Math.min(4,Math.floor((navigator.hardwareConcurrency||2)/2))));

type Item={ref:GisSelection;geometry:GisGeometry|null;color:string;style?:GisMapLayer['style']};
type Batch={key:string;items:Item[]};
type Rendered={id:string;rows:Item[];paint:string;layers:string[]};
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
      last={key:JSON.stringify([id,n]),items:[]};
      groups.push(last);
    }
    last.items.push(f);
  }
  return groups;
}
function data(rows:Item[]){
  return {type:'FeatureCollection' as const,features:rows.map((r,i)=>({
    type:'Feature' as const,id:i,properties:{tint:r.color},geometry:r.geometry!
  }))};
}
function paint(source:string,row:Item):LayerSpecification[]{
  const {opacity=1,width=2,radius=5}=row.style??{};
  const color:['get',string]=['get','tint'];
  return [
    {id:source+'-area',type:'fill',source,filter:['==','$type','Polygon'],
      paint:{'fill-color':color,'fill-opacity':opacity*.16,'fill-antialias':true}},
    {id:source+'-outline',type:'line',source,filter:['==','$type','Polygon'],
      layout:{'line-join':'round'},paint:{'line-color':'#ffffff','line-width':width+2,'line-opacity':opacity*.78}},
    {id:source+'-border',type:'line',source,filter:['==','$type','Polygon'],
      layout:{'line-join':'round'},paint:{'line-color':color,'line-width':width,'line-opacity':opacity}},
    ...[true,false].map(casing=>({
      id:source+(casing?'-edge':'-line'),type:'line' as const,source,
      filter:['==','$type','LineString'] as ['==','$type','LineString'],
      layout:{'line-join':'round' as const,'line-cap':'round' as const},
      paint:{'line-color':casing?'#ffffff':color,'line-width':width+(casing?2.5:0),'line-opacity':opacity*(casing?.85:1)}
    })),
    {id:source+'-halo',type:'circle',source,filter:['==','$type','Point'],
      paint:{'circle-color':color,'circle-radius':radius*2,'circle-opacity':opacity*.13}},
    {id:source+'-point',type:'circle',source,filter:['==','$type','Point'],
      paint:{'circle-color':color,'circle-radius':radius,'circle-opacity':opacity,
        'circle-stroke-width':1,'circle-stroke-color':'#ffffff','circle-stroke-opacity':opacity}}
  ];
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
      const row=items[0];
      const signature=JSON.stringify([row.style?.opacity,row.style?.width,row.style?.radius]);
      // Attribute data stays in the workbench. Only computed tint, geometry and a local numeric ID go to the worker.
      const geo=()=>data(items) as Parameters<GeoJSONSource['setData']>[0] & {type:'FeatureCollection'};
      if(!current){
        map.addSource(id,{type:'geojson',data:geo(),maxzoom:22,tolerance:0.375,buffer:96});
      }else if(current.rows.length!==items.length||items.some((item,i)=>item.geometry!==current.rows[i].geometry||item.color!==current.rows[i].color)){
        const source=map.getSource<GeoJSONSource>(id);
        if(!source)throw Error('Missing map source');
        void source.setData(geo()).catch(report);
      }
      const specs=paint(id,row);
      if(!current||current.paint!==signature){
        current?.layers.forEach(layer=>map.removeLayer(layer));
        specs.forEach(layer=>map.addLayer(layer));
        changed=true;
      }
      const ids=specs.map(l=>l.id);
      rendered.set(key,{id,rows:items,paint:signature,layers:ids});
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
      const ratio=Math.max(.65,Math.sqrt(550000/(size.width*size.height)));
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
