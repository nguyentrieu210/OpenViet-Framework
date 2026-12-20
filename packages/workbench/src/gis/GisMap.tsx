import {openRuntime,type DraftRuntime} from './runtime';
import {DraftVertices} from './VertexGrid';
import {edits} from './mapGeometry';
import {startFast} from './direct';
import {changePath,transformPath,finishLocal} from './mapGeometry';
import {groupPoints,weightOf,type Density} from './density';
import {hatch,marker,spacing} from './symbolGeometry';
import {Hatch} from './SymbolKey';
import {useId} from 'react';
import {displayScale,magnify} from './displayScale';
import {readResume,type Resume} from './cameraResume';
import {DesktopContext} from './desktopContext';
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {createPortal} from 'react-dom';
import {anchorFor,placeLabel,labelStyle,type LabelStyle} from './mapLabels';
import {Navigation} from './Navigation';
import {constrain,constrained,orthoPoint,edgeDirection,type Locks} from './sketchConstraints';
import {DigitizingForm,type InputHandle} from './DigitizingPanel';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { GisGeometry,WindowBounds,WindowFeature } from './api';
import {
  editableDraft, fitShapes, fromScreen, isPosition, niceStep, pan, project,
  readShape, scaleBar, toScreen, unproject, zoomAt, turn, heading, zoomWindow, mapPlane, clampPitch,
  type DrawKind, type MapSize, type MapView, type Shape, type XY,
} from './mapGeometry';
import {bearingText} from './mapMeasure';
import {MeasureOptions,useMetric} from './MeasureOptions';
import {layerTolerance,type SnapOptions} from './snapOptions';
import {buildSnapIndex,draftIndex} from './mapSnap';
import {identify,overlaps,rectangle,simpleRegion,targetKey,type Change} from './mapSelection';
import {useMapSurface} from './useMapSurface';
import {MapReadout} from './MapReadout';
import './gisMap.css';
import {LiveMeasurements,validSketch,geometryText} from './LiveMeasurements';

export type { GisGeometry } from './api';
export type GisEditMode = DrawKind | 'edit' | null;
export type GisSelection = { layerId: string; featureId: string };
export type GisMapLayer = {
  id: string;
  name: string;
  color?: string;
  tip?:string;
  paintFor?:(p:Record<string,unknown>,fallback:string)=>import('./styleRules').Paint|undefined;
  labelPlan?:import('./labelPlan').LabelPlan;
  textFor?:(p:Record<string,unknown>)=>string;
  colorFor?:(props:Record<string,unknown>)=>string;
  visible?: boolean;
  selectable?: boolean;
  bounds?:WindowBounds;
  preview?:WindowFeature[];
  style?: {density?:Density;heatWeight?:number;glyph?:string;outline?:string;opacity?:number; width?:number; radius?:number; label?:string; labels?:LabelStyle;minZoom?:number;maxZoom?:number};
  features: { id: string; properties?: Record<string, unknown>; geometry: GisGeometry | null }[];
};
export type MapTool = 'zoomBox' | 'rect' | 'poly' | 'identify' | 'select' | 'pan' | 'distance' | 'area';
export interface GisMapProps {
  trackFrame?:boolean;
  onCoverage?:React.Dispatch<React.SetStateAction<{zoom:number;ids?:Set<string>}|undefined>>;
  onViewport?:(view:MapView,size:MapSize,bearing:number,pitch:number,zoom:number,paused:boolean)=>(()=>void)|void;
  renderScope?:string;
  progress?:string;
  quickCapture?:boolean;
  preference?:string;
  ortho?:boolean;setOrtho?:(value:boolean)=>void;
  snapPolicy?:SnapOptions;
  onSnapping?:(enabled:boolean)=>void;
  configureSnap?:()=>void;
  review?:'compare'|'temporal'|'source';
  fitSource?:GisMapLayer['features'];
  navigation?:HTMLDivElement|null;
  frame?:{geometry:GisGeometry};
  digitizingHost?:HTMLDivElement|null;
  layers: GisMapLayer[];
  selected?: GisSelection | null;
  marked?:ReadonlySet<string>;
  onPick?:(hits:GisSelection[],mode:Change)=>void;
  fitSetKey?:number;
  onSelect: (target: GisSelection | null) => void;
  editMode?: GisEditMode;
  onCancel?: () => void;
  onApply?: (geometry: GisGeometry) => void;
  fitKey?: string | number;
  fitSelectionKey?: number;
  fitLayerKey?: number;
  activeLayerId?: string;
  tool?: MapTool;
  onToolChange?: (tool: MapTool) => void;
  grid?: {visible:boolean; change:(visible:boolean)=>void};
  imagery?:boolean;
  onCenter?: (position:XY,resolution:number,bearing:number,pitch:number)=>void;
  projectCrs?:number;
  crsRequest?:{code:number};
  resumeKey?:string;
  restoreCamera?: {center:XY;resolution:number;bearing:number;pitch?:number};
  background?: (view: MapView, size: MapSize, bearing:number) => React.ReactNode;
  topLayerFirst?: boolean;
  disabled?: boolean;
}

type Drag = {
  id: number;
  start: XY;
  gesture: 'pick' | 'turn' | 'box' | 'normal' | 'pan';
  bearing: number;
  pitch: number;
  view: MapView;
  target: GisSelection | null;
  index: number;
  moved: boolean;
  before: XY[];
  insert?: XY;
};

export const gisPalette = ['#1264c0', '#087e71', '#b56313', '#8154be', '#ca4360'];
const kindNames = { Point: 'Điểm', LineString: 'Đường', Polygon: 'Vùng' };
const equal = (a?: GisSelection | null, b?: GisSelection | null) =>
  a?.layerId === b?.layerId && a?.featureId === b?.featureId;

function pathData(path: XY[], project: (xy: XY) => XY) {
  return path.map((xy, i) => {
    const [x, y] = project(xy);
    return (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
  }).join('');
}

function MapGrid({ view, size }: { view: MapView; size: MapSize }) {
  const [west, north] = fromScreen([0, 0], view, size);
  const [east, south] = fromScreen([size.width, size.height], view, size);
  const dx = niceStep((east - west) * 162 / size.width);
  const dy = niceStep((north - south) * 144 / size.height);
  const grid = [];
  const format = (value: number, step: number) =>
    Number(value.toFixed(Math.max(0, -Math.floor(Math.log10(step))))).toString() + '°';
  for (let n = Math.ceil(Math.max(west, -180) / dx); n * dx <= Math.min(east, 180); n++) {
    const x = toScreen([n * dx, 0], view, size)[0];
    grid.push(<g key={'x' + n}><line x1={x} y1="0" x2={x} y2={size.height} />
      <text x={x + 5} y={15}>{format(n * dx, dx)}</text></g>);
  }
  for (let n = Math.ceil(Math.max(south, -85) / dy); n * dy <= Math.min(north, 85); n++) {
    const y = toScreen([0, n * dy], view, size)[1];
    grid.push(<g key={'y' + n}><line x1="0" y1={y} x2={size.width} y2={y} />
      {y > 36 && <text x={7} y={y - 5}>{format(n * dy, dy)}</text>}</g>);
  }
  return <g className="ovg-map-grid" aria-hidden>{grid}</g>;
}

function FeatureShape({ shape, color, active, project, style, selectionColor }: {
  selectionColor?:string;
  style?: GisMapLayer['style'];
  shape: Shape; color: string; active: boolean; project: (xy: XY) => XY;
}) {
  const width = (style?.width ?? 2) + (active ? 2 : 0);
  const radius = (style?.radius ?? 5) + (active ? 2 : 0);
  const id=useId(),glyph=style?.glyph,pointPath=marker(glyph),lineDash=spacing(glyph,width);
  const stroke = active ? selectionColor??'#e6670a' : color;
  return <>
    {shape.polygons.length>0&&glyph&&hatch(glyph)&&<Hatch id={id} glyph={glyph} tone={stroke}/>}
    {shape.polygons.map((rings, i) => {
      const d = rings.map(ring => pathData(ring, project) + 'Z').join('');
      return <g key={i}>
        <path d={d} stroke={style?.outline??"white"} fill="none" strokeOpacity=".78" strokeWidth={width+2}/>
        <path d={d} fillRule="evenodd" stroke={stroke} strokeWidth={width}
          fill={stroke} fillOpacity={active?.29:glyph==='none'?0:.16} />
        {hatch(glyph)&&<path d={d} fillRule="evenodd" fill={'url(#'+id+')'} fillOpacity=".65"/>}
      </g>;
    })}
    {shape.lines.map((line, i) => {
      const d = pathData(line, project);
      return <g key={i} fill="none">
        <path d={d} stroke="transparent" strokeWidth="14" />
        <path d={d} stroke={style?.outline??"white"} strokeOpacity={.85} strokeDasharray={lineDash} strokeWidth={width+2.5} />
        <path d={d} stroke={stroke} strokeDasharray={lineDash} strokeWidth={width} />
      </g>;
    })}
    {shape.points.map((point, i) => {
      const [cx, cy] = project(point);
      return <g key={i}>
        <circle cx={cx} cy={cy} r={radius*2} fill={stroke} fillOpacity={active ? .25 : .13} />
        {pointPath?<path d={pointPath} fill={stroke} fillRule="evenodd" stroke={style?.outline??"white"}
          strokeWidth={1} vectorEffect="non-scaling-stroke" transform={'translate('+cx+' '+cy+') scale('+radius/10+')'}/>:
          <circle cx={cx} cy={cy} r={radius} stroke={style?.outline??"white"} strokeWidth={2} fill={stroke} />}
      </g>;
    })}
  </>;
}

function positionOf(svg: SVGSVGElement, event: { clientX: number; clientY: number }): XY {
  const rect = svg.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}

function replacePoint(path: XY[], index: number, point: XY): XY[] {
  return changePath(path,index,2,point);
}

function CoordinateInput({ initial, drawing, replacing, onAccept, onClose }: {
  initial: XY;
  drawing: boolean;
  replacing: boolean;
  onAccept: (p: XY, draw: boolean) => void;
  onClose: () => void;
}) {
  const [lon, setLon] = useState(initial[0].toFixed(7));
  const [lat, setLat] = useState(initial[1].toFixed(7));
  const decimal = (text: string) => /^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$/.test(text.trim())
    ? Number(text.trim().replace(',', '.')) : NaN;
  const value: XY = [decimal(lon), decimal(lat)];
  const valid = isPosition(value);
  return <div className="ovg-map-locate" role="group" aria-label="Tọa độ WGS 84"
    onKeyDown={event => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        if (valid) onAccept(value, false);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
    <strong>WGS 84 · Độ thập phân</strong>
    <label>Kinh độ<input value={lon} inputMode="decimal" autoFocus onFocus={e => e.target.select()} onChange={e => setLon(e.target.value)} /></label>
    <label>Vĩ độ<input value={lat} inputMode="decimal" onFocus={e => e.target.select()} onChange={e => setLat(e.target.value)} /></label>
    {!valid && <span role="status">Kiểm tra kinh độ ±180° và vĩ độ ±85,0511°.</span>}
    <div>
      <button type="button" onClick={onClose}>Đóng</button>
      <button type="button" disabled={!valid} onClick={() => onAccept(value, false)}>Đến</button>
      {drawing && <button type="button" disabled={!valid} onClick={() => onAccept(value, true)}>{replacing ? 'Đổi đỉnh' : 'Dùng điểm'}</button>}
    </div>
  </div>;
}

// Never unmount the WebGL host or replace the last complete scene with a
// blank surface. The containing element is inert while this scene is held.
const PaintedScene=memo(function PaintedScene({children}:{paused:boolean;children:React.ReactNode}){
  return <>{children}</>;
},(_,next)=>next.paused);

export function GisMap({
  quickCapture,onViewport,onCoverage,trackFrame,projectCrs,crsRequest,resumeKey,renderScope,progress,preference,navigation,frame,digitizingHost, layers, selected, marked, onPick, fitSetKey, onSelect, editMode, onApply, onCancel, fitKey, fitSelectionKey, disabled, grid, topLayerFirst,
  ortho,setOrtho,snapPolicy,onSnapping,configureSnap,review, fitSource, tool, onToolChange, fitLayerKey, activeLayerId, background, onCenter, imagery, restoreCamera,
}: GisMapProps) {
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [size, setSize] = useState<MapSize>({ width: 640, height: 400 });
  const [manualView, setManualView] = useState<MapView | null>(null);
  const [factor,setFactor]=useState(1);
  const [locked,setLocked]=useState<number>();
  const [suspended,hold]=useState<string>();
  const canPause=renderScope!==undefined&&!editMode&&!disabled&&tool!=='distance'&&tool!=='area';
  const paused=canPause&&suspended===renderScope;
  useEffect(()=>{if(!paused&&suspended!==undefined)hold(undefined)},[paused,suspended]);
  const [pitch,setPitch]=useState(0);
  const [bearing,setBearing] = useState(0);
  const [box,setBox] = useState<{start:XY;end:XY} | null>(null);
  const [localSnap,setLocalSnap] = useState(false);
  const snapping=snapPolicy?.enabled??localSnap;
  const setSnapping=onSnapping??setLocalSnap;
  const [cursor, setCursor] = useState<XY | null>(null);
  const [quick,setQuick]=useState(true);
  const pointTool=quickCapture&&editMode==='Point';
  const metric=useMetric();
  const [accelerated,accelerate]=useState<boolean>();
  useEffect(()=>{let live=true;startFast().then(value=>{if(live)accelerate(value)});return()=>{live=false}},[]);
  const runtime=useRef<DraftRuntime|undefined>(undefined);
  const [vertices, setVertices] = useState<XY[]>([]);
  const [undo, setUndo] = useState<XY[][]>([]);
  const [redo,setRedo]=useState<XY[][]>([]);
  const controls=useRef<InputHandle>(null);
  const [locks,lock]=useState<Locks>({});
  const [lockWarning,warnLock]=useState('');
  const [vertexGrid,setVertexGrid]=useState(false);
  const [focusIndex, setFocusIndex] = useState(-1);
  const [moving, setMoving] = useState(false);
  const [finished,freeze]=useState(false);
  const [construction,setConstruction]=useState(false);
  const [finishError,explain]=useState('');
  const lastPixel=useRef<XY|null>(null);
  const [space,setSpace]=useState(false);
  const spaceStart=useRef<{pixel:XY;view:MapView}|null>(null);
  useEffect(()=>{
    const release=()=>{spaceStart.current=null;setSpace(false)};
    const interrupt=()=>{release();abortGesture()};
    const up=(e:globalThis.KeyboardEvent)=>{if(e.code==='Space'||e.key===' ')release()};
    const down=(e:globalThis.KeyboardEvent)=>{
      const node=canvas.current;
      if(!node||disabled||e.isComposing||e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||
        (e.code!=='Space'&&e.key!==' ')||!node.getClientRects().length||node.closest('[inert]')||
        document.querySelector('dialog[open]')||drag.current)return;
      if(e.target!==node&&(!node.matches(':hover')||
        (e.target instanceof Element&&e.target.closest('input,select,textarea,[contenteditable],button,[role=button]'))))return;
      e.preventDefault();
      if(!e.repeat){spaceStart.current=null;setSpace(true)}
    };
    window.addEventListener('keydown',down);window.addEventListener('keyup',up);
    const hidden=()=>{if(document.hidden)interrupt()};
    document.addEventListener('visibilitychange',hidden);
    window.addEventListener('pointercancel',release);
    window.addEventListener('blur',interrupt);
    return ()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pointercancel',release);window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);window.removeEventListener('blur',interrupt)};
  },[disabled]);
  useEffect(()=>{if(disabled){setSpace(false);spaceStart.current=null}},[disabled]);
  const [localGrid,setLocalGrid]=useState(true);
  const showGrid=grid?.visible ?? localGrid;
  const setShowGrid=grid?.change ?? setLocalGrid;
  const [locating, setLocating] = useState(false);
  const { features:loaded, skipped } = useMemo(() => {
    let skipped = 0;
    const features = (topLayerFirst ? layers.slice().reverse() : layers).flatMap((layer, i) => {
      if (layer.visible === false) return [];
      const color = layer.color && /^#[0-9a-f]{6}$/i.test(layer.color) ? layer.color : gisPalette[i % gisPalette.length];
      const records=layer.preview?.length?layer.features.concat(layer.preview):layer.features;
      const d=layer.style?.density;
      const field=d?.mode==='heat'?d.weight:'';
      const maximum=field?records.reduce((n,f)=>Math.max(n,f.properties&&Object.hasOwn(f.properties,field)?weightOf(f.properties[field]):0),0):1;
      return records.flatMap((feature,index) => {
        const preview=index>=layer.features.length;
        const shape = readShape(feature.geometry);
        if (!shape) { skipped++; return []; }
        const key=layer.style?.label;
        const value=key && feature.properties && Object.hasOwn(feature.properties,key) ? feature.properties[key] : null;
        const props=feature.properties??{};
        const tint=preview?color:layer.colorFor?.(props)??color;
        const paint=preview?undefined:layer.paintFor?.(props,tint);
        const caption=!preview&&layer.textFor?layer.textFor(props):value!==null && typeof value!=='object' ? String(value).slice(0,96) : '';
        const valueTip=!preview&&layer.tip&&Object.hasOwn(props,layer.tip)?props[layer.tip]:null;
        const tip=valueTip!=null&&typeof valueTip!=='object'?String(valueTip).trim().slice(0,160):'';
        const computed=paint?{...layer.style,...paint}:layer.style;
        const style=field?{...computed,heatWeight:maximum&&Object.hasOwn(props,field)?weightOf(props[field])/maximum:0}:computed;
        const atZoom=preview?undefined:layer.labelPlan?.(feature.id,props,caption);
        return [{ preview, tip, style, caption, atZoom, ref: { layerId: layer.id, featureId: feature.id }, shape, color:paint?.color??tint, label: layer.name, geometry: feature.geometry }];
      });
    });
    // Paint fills before strokes and symbols so a survey point inside a
    // parcel remains reachable even when the API returns its layer first.
    const order = (shape: Shape) => shape.points.length ? 2 : shape.lines.length ? 1 : 0;
    if (!topLayerFirst) features.sort((a, b) => order(a.shape) - order(b.shape));
    return { features, skipped };
  }, [layers,topLayerFirst]);
  const chosen = loaded.find(f => equal(f.ref, selected));
  const extent=useMemo(()=>fitSource?.flatMap(f=>readShape(f.geometry)??[]),[fitSource]);
  // Never derive camera extent from a window it just requested.
  const fitGeometry=useMemo(()=>{
    const byLayer=new Map<string,Shape[]>();
    for(const item of loaded){
      if(item.preview)continue;
      const id=item.ref.layerId;
      if(!byLayer.has(id))byLayer.set(id,[]);
      byLayer.get(id)!.push(item.shape);
    }
    for(const {id,bounds,visible} of layers){
      if(!bounds||visible===false)continue;
      const [w,s,e,n]=bounds;
      byLayer.set(id,[{points:[[w,s],[e,n]],lines:[],polygons:[]}]);
    }
    return byLayer;
  },[loaded,layers]);
  const requested = useMemo(() => manualView ?? fitShapes(extent??[...fitGeometry.values()].flat(), size, bearing),
    [manualView,extent,fitGeometry,size,bearing]);
  const {view,magnitude,denominator}=useMemo(()=>displayScale(requested,factor,locked),[requested,factor,locked]);
  function changeMagnifier(percent:number){
    const next=magnify(view,magnitude,percent);
    setManualView(next.view);
    setFactor(next.magnitude);
    setCursor(null);
  }
  function toggleLock(){
    setManualView(view);
    setFactor(magnitude);
    setLocked(locked===undefined?denominator:undefined);
  }
  function toggleRender(){
    if(!paused){
      setManualView(view);
      setCursor(null);
      hold(renderScope);
    }else hold(undefined);
  }
  const zoom=Math.max(0,Math.min(22,Math.log2(2*Math.PI*6378137/512/(view.resolution*magnitude))));
  useLayoutEffect(()=>onViewport?.(view,size,bearing,pitch,zoom,paused),
    [onViewport,view.center[0],view.center[1],view.resolution,size.width,size.height,bearing,pitch,zoom,paused]);
  const zoomLimited=useMemo(()=>loaded.some(f=>(f.style?.minZoom??0)>0||(f.style?.maxZoom??22)<22),[loaded]);
  const visible=useMemo(()=>!zoomLimited?loaded:loaded.filter(f=>
    (zoom>=(f.style?.minZoom??0)&&zoom<=(f.style?.maxZoom??22))||(editMode&&equal(selected,f.ref))
  ),[loaded,zoomLimited,zoom,editMode,selected]);
  const features=useMemo(()=>{
    if(magnitude===1)return visible;
    return visible.map(f=>({...f,style:{...f.style,
      radius:(f.style?.radius??5)*magnitude,width:(f.style?.width??2)*magnitude}}));
  },[visible,magnitude]);
  const pickable=useMemo(()=>{
    const skip=new Set(layers.filter(l=>l.selectable===false).map(l=>l.id));
    return skip.size?features.filter(f=>!skip.has(f.ref.layerId)):features;
  },[features,layers]);
  useLayoutEffect(()=>{onCenter?.(unproject(view.center),view.resolution,bearing,pitch)},[onCenter,view,bearing,pitch]);
  const plane=useMemo(()=>mapPlane(size,bearing,pitch),[size,bearing,pitch]);
  const {cover,frame:groundFrame}=plane;
  const backdrop = background?.(view, cover, bearing);
  const rotate = (value:number) => {
    setManualView(view);
    setBearing(heading(value));
    setCursor(null);
  };
  const center: XY = [size.width / 2, size.height / 2];
  const area = scaleBar(view);
  const rawPosition = cursor ? fromScreen(plane.ground(cursor), view, size) : unproject(view.center);
  const editing = editMode === 'edit';
  const normal=useMemo(()=>editing?features.filter(f=>!equal(f.ref,selected)):features,[features,editing,selected?.layerId,selected?.featureId]);
  const level=Math.floor(Math.log2(2*Math.PI*6378137/512/view.resolution));
  const display=useMemo(()=>{
    if(editMode)return {visible:normal.map(f=>f.style?.density?{...f,style:{...f.style,density:undefined}}:f),bubbles:[]};
    return normal.some(f=>f.style?.density?.mode==='cluster')?groupPoints(normal,level):{visible:normal,bubbles:[]};
  },[normal,level,editMode]);
  const surface=useMapSurface(display.visible,view,size,bearing,pitch,paused,moving||space);
  const source = useMemo(() => editing && chosen ? editableDraft(chosen.geometry) : null,
    [editing, chosen]);
  const picking=!editMode&&!!onPick&&(tool==='rect'||tool==='poly'||tool==='identify');
  const [sketch,draw]=useState<XY[]>([]);
  const [hint,report]=useState('');
  const [method,setMethod]=useState<Change>('replace');
  useEffect(()=>()=>onCoverage?.(undefined),[onCoverage,renderScope]);
  useEffect(()=>{
    if(!onCoverage||moving||paused||!size.width||!size.height)return;
    const timer=setTimeout(()=>{
      const ids=trackFrame?new Set<string>():undefined;
      if(ids){
        const frame=rectangle([0,0],[size.width,size.height]);
        const projectPoint=(point:XY)=>plane.screen(toScreen(point,view,size));
        for(const f of visible){
          if(!ids.has(f.ref.layerId)&&overlaps(f.shape,frame,projectPoint))ids.add(f.ref.layerId);
        }
      }
      onCoverage(prev=>prev?.zoom===zoom&&(ids===prev.ids||ids&&prev.ids&&ids.size===prev.ids.size&&
        [...ids].every(id=>prev.ids!.has(id)))?prev:{zoom,ids});
    },140);
    return ()=>clearTimeout(timer);
  },[onCoverage,renderScope,trackFrame,visible,zoom,view.center[0],view.center[1],view.resolution,
    size.width,size.height,bearing,pitch,moving,paused]);
  const screen=(point:XY)=>plane.screen(toScreen(point,view,size));
  const region=sketch.map(screen);
  function pick(area:XY[],event:{ctrlKey:boolean;metaKey:boolean;shiftKey:boolean;altKey:boolean}){
    if(disabled||!picking||!onPick)return;
    if(area.length!==1&&!simpleRegion(area)){report('Vùng không hợp lệ hoặc tự cắt');return}
    const how=event.altKey?'remove':event.shiftKey||event.ctrlKey||event.metaKey?'add':method;
    const hits=pickable.slice().reverse().filter(f=>{
      if(tool==='identify')return identify(f.shape,area[0],screen,f.style?.radius,f.style?.width);
      return f.ref.layerId===activeLayerId && (area.length===1
        ? identify(f.shape,area[0],screen,f.style?.radius,f.style?.width) : overlaps(f.shape,area,screen));
    }).map(f=>f.ref);
    onPick(hits,how);draw([]);
    report(hits.length?'Khớp '+hits.length+' đối tượng':'Không có đối tượng');
  }
  useLayoutEffect(()=>{
    draw([]);report('');setBox(null);setMethod('replace');
    if(picking){drag.current=null;setMoving(false)}
  },[tool,activeLayerId,disabled,fitKey,picking]);
  useLayoutEffect(()=>{
    if(!fitSetKey||!marked)return;
    const shapes=features.filter(f=>marked.has(targetKey(f.ref))).map(f=>f.shape);
    if(shapes.length)setManualView(fitShapes(shapes,size,bearing));
  },[fitSetKey]);
  const measuring = !editMode && (tool === 'distance' || tool === 'area');
  const panOnly = !editMode && tool === 'pan';
  const kind = measuring ? (tool === 'area' ? 'Polygon' : 'LineString')
    : editMode === 'edit' ? source?.kind : editMode;
  const drawing = !!editMode || measuring;
  const [bubble,showBubble]=useState<{text:string;at:XY;source:typeof pickable}>();
  const tips=useMemo(()=>pickable.filter(f=>f.tip).reverse(),[pickable]);
  useEffect(()=>{
    if(!cursor||space||moving||disabled||paused||drawing||!tips.length)return;
    const timer=window.setTimeout(()=>{
      const hit=tips.find(f=>identify(f.shape,cursor,screen,f.style?.radius,f.style?.width));
      if(hit)showBubble({text:hit.tip,at:cursor,source:pickable});
    },300);
    return ()=>window.clearTimeout(timer);
  },[cursor,space,moving,disabled,paused,drawing,tips,pickable,plane,view]);

  const anchor=focusIndex<0?vertices.length-1:focusIndex;
  const previous=vertices[anchor],prior=vertices[anchor-1];
  const choosing=!!locks.picking;
  const snap = useMemo(()=>(snapping||choosing) && drawing ? buildSnapIndex(features) : null, [snapping,choosing,drawing,features]);
  const handle=drag.current?.index??-1;
  const baseline=handle<0?vertices:drag.current!.before;
  const origin=handle<0?previous:baseline[handle-1];
  const includeDraft=!!snap&&!!snapPolicy?.draft&&!choosing&&kind!=='Point'&&!finished;
  const match=(position:XY,index=handle,before=baseline)=>{

    if(!snap||!isPosition(position))return null;
    const exclude=editing&&!choosing?selected??undefined:undefined;
    if(!snapPolicy&&!choosing)return snap(position,view.resolution*10,exclude);
    const draftAt=(limit:number)=>{
      if(!includeDraft)return;
      const [x,y]=project(position);
      const ids=runtime.current?.candidates(before,unproject([x-limit,y-limit]),unproject([x+limit,y+limit]));
      return draftIndex(before,activeLayerId??'',index<0?anchor:index,index>=0,ids);
    };
    const from=index<0?previous:before[index-1];
    const mode=choosing?'edge':snapPolicy!.target;
    const tolerance=(layer:string)=>choosing?10:layerTolerance(snapPolicy!,layer,activeLayerId);
    if(!choosing&&snapPolicy?.unit==='mercator')return snap(position,1000,exclude,{mode,tolerance,draft:draftAt(1000),origin:from});
    // Index in projected metres, compare exact distances in screen pixels even when tilted.
    const cursor=screen(position),ground=(p:XY)=>fromScreen(plane.ground(p),view,size);
    const [x,y]=plane.ground(cursor),radius=choosing?10:25;
    let limit=0;
    for(const dx of [-radius,radius])for(const dy of [-radius,radius]){
      const [u,v]=plane.ground([cursor[0]+dx,cursor[1]+dy]);
      limit=Math.max(limit,Math.hypot(x-u,y-v)*view.resolution);
    }
    return snap(position,limit,exclude,{mode,tolerance,draft:draftAt(limit),origin:from,pixels:{screen,ground,cursor}});
  };
  const hitSnap = cursor && !moving && !space && !finished ? match(rawPosition) : null;
  const free=hitSnap?.position??rawPosition;
  const hasLock=constrained(locks);
  const useAxis=ortho&&drawing&&!finished&&!editing&&!choosing&&!hasLock&&kind!=='Point';
  const candidate=(point:XY,from:XY|undefined,snapped:boolean,index:number)=>
    useAxis&&index<0&&!snapped?orthoPoint(point,from):point;
  const preview=choosing?free:constrain(candidate(free,origin,!!hitSnap,handle),locks,origin,handle<0?prior:drag.current?.before[handle-2]);
  const pointer=preview??free;
  function resolvePoint(raw:XY,index=-1,before=vertices){
    const from=index<0?anchor:index-1;
    const result=constrain(raw,locks,before[from],before[from-1]);
    warnLock(result?'':'Không đặt được đỉnh. Kiểm tra khóa và hướng vẽ.');
    return result;
  }
  function inputPoint(p:XY, baseline:MapView,index=-1,before=vertices) {
    const raw = fromScreen(plane.ground(p), baseline, size);
    const snapped=match(raw,index,before);
    const point=candidate(snapped?.position??raw,before[anchor],!!snapped,index);
    return resolvePoint(point,index,before);
  }
  const measurement=useMemo(()=>measuring?metric.path(vertices,tool==='area'):null,[measuring,vertices,tool,metric]);
  const complete = useMemo(() => {
    if(!kind)return null;
    const local=runtime.current?.finish(kind,vertices,handle>=0?baseline:undefined,edits.get(vertices));
    return local===undefined?finishLocal(kind,vertices,validSketch):local;
  },[kind,vertices,accelerated,handle,baseline]);
  const summary=useMemo(()=>complete?geometryText(complete,metric):'', [complete,metric]);
  const guide=drawing&&!finished&&!space&&cursor&&!moving&&preview&&!choosing&&handle<0&&isPosition(pointer)?pointer:undefined;
  function finishSketch(){
    if(!kind||disabled||choosing||finished)return;
    if(!complete){
      const need=(kind==='Polygon'?3:kind==='LineString'?2:1)-vertices.length;
      explain(need>0?'Chọn thêm '+need+' điểm':'Kiểm tra đỉnh trùng, thẳng hàng hoặc cạnh cắt nhau.');
      return;
    }
    explain('');
    if(measuring)freeze(true);
    else onApply?.(complete);
  }
  useEffect(()=>setConstruction(false),[tool,editMode,activeLayerId,selected?.layerId,selected?.featureId]);
  const chosenId = editing ? JSON.stringify([selected?.layerId, selected?.featureId]) : '';
  const latest = useRef({ size, view, chosen, source, bearing, plane, locked });
  useLayoutEffect(() => { latest.current = { size, view, chosen, source, bearing, plane, locked }; });

  useLayoutEffect(() => {
    const svg = canvas.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    // A slower sibling layer can finish while the user is entering coordinates.
    if (editMode || locating || moving) return;
    setManualView(null);
    setCursor(null);
  }, [fitKey]);

  useLayoutEffect(() => {
    if (!fitLayerKey || !activeLayerId) return;
    const shapes = fitGeometry.get(activeLayerId)??[];
    if (shapes.length) {
      setManualView(fitShapes(shapes, latest.current.size, bearing));
      setCursor(null);
    }
  }, [fitLayerKey]);

  useLayoutEffect(() => {
    if (!fitSelectionKey || !latest.current.chosen) return;
    setManualView(fitShapes([latest.current.chosen.shape], latest.current.size, bearing));
  }, [fitSelectionKey]);

  useLayoutEffect(()=>{
    if (!restoreCamera) return;
    setManualView({center:project(restoreCamera.center),resolution:restoreCamera.resolution});
    setBearing(heading(restoreCamera.bearing));
    setPitch(clampPitch(restoreCamera.pitch??0));
    setCursor(null);
  },[restoreCamera]);

  // Wait for the authorized map and its starting viewpoint. Subsequent fit
  // and project history commands must win over the personal starting view.
  const [resumed,resume]=useState<string>();
  const snapshot=useRef<Resume|undefined>(undefined);
  useLayoutEffect(()=>{
    if(!resumeKey||resumed===resumeKey)return;
    resume(resumeKey);
    let state;
    try{state=readResume(localStorage.getItem(resumeKey))}catch{return}
    if(!state)return;
    setManualView({center:project(state.center),resolution:state.resolution});
    setFactor(state.magnitude);setLocked(state.locked);
    setPitch(state.pitch);setBearing(heading(state.bearing));
    setShowGrid(state.grid);onToolChange?.(state.tool);
  },[resumeKey,resumed]);
  useLayoutEffect(()=>{
    if(!resumeKey||resumeKey!==resumed||editMode||disabled||paused)return;
    snapshot.current={center:unproject(view.center),resolution:view.resolution,bearing,pitch,magnitude,
      locked,grid:showGrid,tool:tool??'select'};
  },[resumeKey,resumed,editMode,disabled,paused,view,bearing,pitch,magnitude,locked,showGrid,tool]);
  useLayoutEffect(()=>{
    if(!resumeKey||resumeKey!==resumed)return;
    function flush(){
      if(snapshot.current&&resumeKey)try{localStorage.setItem(resumeKey,JSON.stringify(snapshot.current))}catch{/* Storage disabled. */}
    }
    window.addEventListener('pagehide',flush);
    return ()=>{window.removeEventListener('pagehide',flush);flush()};
  },[resumeKey,resumed]);

  // Only reframe a newly committed shape, never subsequent attribute edits.
  const framed=useRef(frame);
  useLayoutEffect(()=>{
    if(!frame||frame===framed.current)return;
    framed.current=frame;
    const shape=readShape(frame.geometry);
    if(!shape)return;
    const next=fitShapes([shape],latest.current.size,bearing);
    if(shape.points.length===1)next.resolution=Math.min(latest.current.view.resolution,1);
    setManualView(next);
    setCursor(null);
  },[frame]);

  useLayoutEffect(() => {
    freeze(false);explain('');
    if (drawing) setManualView(latest.current.view);
    const initial=latest.current.source?.vertices ?? [];
    setVertices(initial);
    let active=true;
    if(drawing)void openRuntime().then(store=>{if(active&&store){store.load(initial);runtime.current=store}});

    setUndo([]);setRedo([]);lock({});warnLock('');
    setFocusIndex(-1);
    setVertexGrid(false);
    setLocating(false);
    drag.current = null;
    setMoving(false);
    return ()=>{active=false;runtime.current=undefined};
    // fitKey changes when background layers finish loading. Do not reset
    // an in-progress edit or its undo history on a viewport refit.
  }, [editMode, chosenId, editMode ? undefined : tool]);

  useEffect(() => {
    const svg = canvas.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (svg.closest('[inert]') || drag.current || event.deltaY === 0) return;
      const p = positionOf(svg, event);
      const { view: baseline, size: frame, locked: lock } = latest.current;
      const anchor = latest.current.plane.ground(p);
      setManualView(prev=>zoomAt(lock===undefined?(prev??baseline):baseline, frame, anchor, Math.exp(Math.max(-.55, Math.min(.55, event.deltaY * .003)))));
      setCursor(p);
    };
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => svg.removeEventListener('wheel', wheel);
  }, []);

  useLayoutEffect(()=>{
    if(!digitizingHost||disabled||!drawing){lock({});warnLock('')}
  },[digitizingHost,disabled,drawing]);
  function commit(next: XY[], before = vertices) {
    freeze(false);explain('');setRedo([]);warnLock('');
    if(!locks.repeat||!next.length||locks.frame==='relative'&&next.length<2||(!locks.reference&&typeof locks.direction==='string'&&next.length<2))lock({});
    const delta=edits.get(next);
    runtime.current?.commit(before,next,delta&&!(kind==='Point'&&before.length)?delta:undefined);
    setUndo(stack => [...stack.slice(-49), before]);
    setVertices(next);
    setFocusIndex(-1);
  }
  function undoStep() {
    if (disabled || !undo.length) return;
    freeze(false);explain('');setRedo(stack=>[...stack.slice(-49),vertices]);
    lock({});warnLock('');
    setVertices(runtime.current?.history(5,undo[undo.length-1])??undo[undo.length-1]);
    setUndo(undo.slice(0, -1));
    setFocusIndex(-1);
  }
  function redoStep(){
    if(disabled||!redo.length)return;
    setUndo(stack=>[...stack.slice(-49),vertices]);
    freeze(false);explain('');setVertices(runtime.current?.history(6,redo[redo.length-1])??redo[redo.length-1]);setRedo(redo.slice(0,-1));
    setFocusIndex(-1);lock({});warnLock('');
  }
  function addVertex(p: XY|null) {
    if (!kind || disabled || finished || !isPosition(p)) return;
    if (kind === 'Point') commit(changePath([],0,1,p));
    else if (focusIndex >= 0) commit(changePath(vertices,focusIndex+1,1,p));
    else commit(changePath(vertices,vertices.length,1,p));
  }
  const moveDialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{moveDialog.current?.close()},[editMode,selected?.featureId,selected?.layerId]);
  function deleteVertex() {
    if (disabled || focusIndex < 0) return;
    commit(changePath(vertices,focusIndex,3));
  }
  function stopTool() {
    setVertices([]);
    setUndo([]);
    setFocusIndex(-1);
    onToolChange?.('select');
    closeLocator();
  }
  function closeLocator() {
    setLocating(false);
    canvas.current?.focus({ preventScroll: true });
  }
  // A lost pointer is never a completed edit. Late pointerup must be a no-op.
  function abortGesture(){
    const current=drag.current;
    if(!current)return;
    drag.current=null;
    if(current.index>=0)setVertices(current.before);
    setMoving(false);setBox(null);setCursor(null);
    const svg=canvas.current;
    if(svg?.hasPointerCapture(current.id))svg.releasePointerCapture(current.id);
  }
  // Show at most one insert handle. Work in the projected map plane even at high pitch.
  const edgeCenters=useMemo(()=>{
    const centers:{index:number;point:XY;pixel:XY}[]=[];
    if(!editing||disabled||space||choosing||hasLock||
       kind==='Point'||vertices.length<2||finished)return centers;
    const n=vertices.length;
    for(let i=1;i<n+Number(kind==='Polygon'&&n>2);i++){
      const a=vertices[i-1],b=vertices[i%n];
      const u=screen(a),v=screen(b);
      const x=project(a),y=project(b);
      const point=unproject([(x[0]+y[0])/2,(x[1]+y[1])/2]);
      const pixel=screen(point);
      if([u,v].some(p=>Math.hypot(p[0]-pixel[0],p[1]-pixel[1])<16))continue;
      if(pixel[0]>=-10&&pixel[1]>=-10&&pixel[0]<=size.width+10&&pixel[1]<=size.height+10)
        centers.push({index:i,point,pixel});
    }
    return centers;
  },[editing,disabled,space,choosing,hasLock,kind,vertices,finished,view,size,plane]);
  function nearMidpoint(){
    if(!cursor||drag.current)return;
    let nearest:typeof edgeCenters[number]|undefined;
    let limit=18;
    for(const edge of edgeCenters){
      const d=Math.hypot(cursor[0]-edge.pixel[0],cursor[1]-edge.pixel[1]);
      if(d<limit){nearest=edge;limit=d}
    }
    return nearest;
  }
  const midpoint=nearMidpoint();
  function changedPath(current:Drag,point:XY){
    return current.insert?changePath(current.before,current.index,1,point):
      replacePoint(current.before,current.index,point);
  }
  function hitAt(pixel:XY,target:GisSelection|null){
    if(surface.hit){
      try{target=surface.hit(pixel)}catch{target=null}
    }
    const matches=(f:typeof pickable[number])=>identify(f.shape,pixel,screen,f.style?.radius,f.style?.width);
    if(target&&pickable.some(f=>equal(f.ref,target)&&matches(f)))return target;
    return pickable.slice().reverse().find(matches)?.ref??null;
  }
  const [popup,showPopup]=useState<{target:GisSelection;pixel:XY}>();
  const menu=useRef<HTMLDivElement>(null);
  const subject=popup&&pickable.find(f=>equal(f.ref,popup.target));
  function closePopup(){
    showPopup(undefined);
    canvas.current?.focus({preventScroll:true});
  }
  useEffect(()=>{
    if(!popup)return;
    if(!subject||disabled||drawing||paused){showPopup(undefined);return}
    menu.current?.querySelector('button')?.focus({preventScroll:true});
    const outside=(e:Event)=>{if(!menu.current?.contains(e.target as Node))showPopup(undefined)};
    const hide=()=>showPopup(undefined);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('wheel',hide,true);
    window.addEventListener('blur',hide);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('wheel',hide,true);
      window.removeEventListener('blur',hide);
    };
  },[popup,!!subject,disabled,drawing,paused]);
  useEffect(()=>showPopup(undefined),[tool,renderScope]);
  function onDown(event: PointerEvent<SVGSVGElement>) {
    if (disabled || !event.isPrimary || event.button>2 || drag.current) return;
    spaceStart.current=null;lastPixel.current=positionOf(event.currentTarget,event);
    const gesture = space || (finished&&event.button===0) ? 'pan' : event.button===2 || (!picking&&event.ctrlKey) ? 'turn' : event.button===1 ? 'pan' :
      picking ? (tool==='rect'?'pick':'normal') : event.shiftKey||tool==='zoomBox' ? 'box' : 'normal';
    event.preventDefault();
    setLocating(false);
    const svg = event.currentTarget;
    svg.focus({ preventScroll: true });
    const hit = (event.target as Element).closest('[data-feature-id]') as SVGGElement | null;
    const handle = choosing?null:(event.target as Element).getAttribute('data-vertex-index');
    const mid=gesture==='normal'&&(event.target as Element).hasAttribute('data-edge-after')?midpoint:undefined;
    drag.current = {
      id: event.pointerId, view, bearing, pitch, gesture, start: positionOf(svg, event), before: vertices, moved: false,
      target: hit ? { layerId: hit.dataset.layerId!, featureId: hit.dataset.featureId! } : null,
      insert:mid?.point,index:mid?.index??(gesture==='normal' && handle !== null && !disabled ? Number(handle) : -1),
    };
    svg.setPointerCapture(event.pointerId);
  }
  function onMove(event: PointerEvent<SVGSVGElement>) {
    const p = positionOf(event.currentTarget, event);
    const last=lastPixel.current;lastPixel.current=p;setCursor(p);
    const current = drag.current;
    if(space&&!current){
      const start=spaceStart.current??={pixel:last??p,view};
      const a=plane.ground(start.pixel),b=plane.ground(p);
      setManualView(pan(start.view,b[0]-a[0],b[1]-a[1]));
      return;
    }
    if (!current || event.pointerId !== current.id) return;
    const dx = p[0] - current.start[0], dy = p[1] - current.start[1];
    if (!current.moved && Math.hypot(dx, dy) < 3) return;
    current.moved = true;
    if(current.gesture==='turn'){
      setMoving(true);
      rotate(current.bearing+dx*.45);
      setPitch(clampPitch(current.pitch-dy*.5));
      return;
    }
    if(current.gesture==='box'||current.gesture==='pick'){
      setMoving(true);
      setBox({start:current.start,end:p});
      return;
    }
    if (current.index < 0) {
      setMoving(true);
      const a=plane.ground(current.start),b=plane.ground(p);
      setManualView(pan(current.view,b[0]-a[0],b[1]-a[1]));
    } else if (!disabled) {
      const point = inputPoint(p, current.view,current.index,current.before);
      if (isPosition(point)) setVertices(changedPath(current,point));
    }
  }
  function onEnd(event: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    drag.current = null;
    setMoving(false);
    setBox(null);
    if(current.gesture==='pick'&&event.type==='pointerup'&&!disabled){
      const end=positionOf(event.currentTarget,event);
      pick(current.moved?rectangle(current.start,end):[current.start],event);
    }
    if(current.gesture==='box' && event.type==='pointerup' && !disabled){
      const end=positionOf(event.currentTarget,event);
      if(!current.moved&&tool==='zoomBox')setManualView(zoomAt(current.view,size,plane.ground(end),.5));
      else if(!pitch)setManualView(zoomWindow(current.start,end,current.view,size,current.bearing));
      else if(Math.abs(end[0]-current.start[0])>=4&&Math.abs(end[1]-current.start[1])>=4){
        const points=rectangle(current.start,end).map(p=>fromScreen(plane.ground(p),view,size));
        setManualView(fitShapes([{points,lines:[],polygons:[]}],size,bearing));
      }
    }
    if(current.gesture==='turn'&&event.button===2&&!current.moved&&!disabled&&!space&&event.type==='pointerup'){
      const [x,y]=positionOf(event.currentTarget,event);
      if(Math.hypot(x-current.start[0],y-current.start[1])<3){
        if(drawing)finishSketch();
        else if(!review&&!paused&&tool!=='poly'){
          // The highlighted symbol is drawn above the GL surface. It can
          // also be newer than the last completed worker frame.
          const highlighted=pickable.find(f=>equal(f.ref,selected)&&f.shape.points.length&&
            identify(f.shape,current.start,screen,f.style?.radius,f.style?.width));
          const target=highlighted?.ref??hitAt(current.start,current.target);
          if(target)showPopup({target,pixel:current.start});
        }
      }
    }
    if(current.gesture!=='normal') return;
    if (event.type !== 'pointerup' || disabled) {
      if (current.index >= 0) setVertices(current.before);
      return;
    }
    if (current.index >= 0) {
      if (current.moved||current.insert) {
        const point = current.moved?inputPoint(positionOf(event.currentTarget, event), current.view,current.index,current.before):current.insert;
        if (isPosition(point)){
          commit(changedPath(current,point),current.before);
          if(current.insert)setFocusIndex(current.index);
        }
        else setVertices(current.before);
      } else {
        setFocusIndex(focusIndex === current.index ? -1 : current.index);
      }
    } else if (!current.moved) {
      if(drawing&&choosing){
        const hit=match(fromScreen(plane.ground(current.start),view,size));
        const axis=hit?.segment&&edgeDirection(...hit.segment);
        if(axis){lock({...locks,reference:axis,picking:false});warnLock('')}
        else warnLock('Bấm gần giữa một cạnh đang hiển thị.');
      }
      else if (drawing) {
        const p=inputPoint(current.start, view);
        if(pointTool&&quick&&onApply&&!vertices.length&&isPosition(p)){
          const point=finishLocal('Point',[p],validSketch);
          if(point)onApply(point);
        }else addVertex(p);
      }
      else if(picking&&tool==='poly'){
        const p=fromScreen(plane.ground(current.start),view,size);
        if(region.length>=3&&Math.hypot(region[0][0]-current.start[0],region[0][1]-current.start[1])<6)pick(region,event);
        else if(sketch.length>=128)report('Tối đa 128 đỉnh');
        else if(isPosition(p)){draw([...sketch,p]);report('')}
        else report('Ngoài phạm vi bản đồ');
      }else if(picking)pick([current.start],event);
      else if (!panOnly) {
        onSelect(hitAt(current.start,current.target));
      }
    }
  }
  function onKey(event: KeyboardEvent<SVGSVGElement>) {
    if(event.nativeEvent.isComposing||event.defaultPrevented)return;
    if((event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')&&chosen&&!review&&!disabled&&!drawing&&!paused){
      event.preventDefault();showPopup({target:chosen.ref,pixel:center});return;
    }
    const step = event.shiftKey ? 128 : 32;
    const arrows: Record<string, XY> = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [step, 0], ArrowRight: [-step, 0] };
    if(event.key==='Escape'&&drag.current){
      abortGesture();event.preventDefault();event.stopPropagation();return;
    }
    if(disabled || drag.current) return;
    const letter=event.key.toLowerCase();
    // A pending redo owns Ctrl+Y. Ctrl+Shift+Z is always available for redo.
    const modifier=event.ctrlKey&&!event.shiftKey&&['x','y','d','a'].includes(letter)&&!(letter==='y'&&redo.length)
      ?'lock':event.shiftKey&&!event.ctrlKey&&['x','y','a'].includes(letter)?'relative':null;
    if(drawing&&digitizingHost&&modifier&&!event.altKey&&!event.metaKey){
      if(!event.repeat&&!finished&&!space&&!choosing&&kind)controls.current?.shortcut(letter,modifier);
      event.preventDefault();event.stopPropagation();return;
    }
    if(drawing&&digitizingHost&&event.key==='Escape'&&(choosing||hasLock)){
      lock({});warnLock('');
    }
    else if(drawing&&digitizingHost&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&['x','y','a','d','p'].includes(event.key.toLowerCase())){
      const key=event.key.toLowerCase();
      if(key==='p'&&previous&&kind!=='Point'){
        const direction=locks.direction==='parallel'?'perpendicular':locks.direction==='perpendicular'?undefined:'parallel';
        lock({direction,frame:locks.frame,distance:locks.distance,repeat:locks.repeat,reference:direction?locks.reference:undefined,picking:!!(direction&&!locks.reference&&!prior)});
        warnLock('');
      }else if(key!=='p'&&!space&&!finished&&!event.repeat)controls.current?.focus(key);
    }
    else if (event.key==='[' || event.key===']') rotate(bearing+(event.key===']'?15:-15));
    else if (event.key.toLowerCase()==='n') rotate(0);
    else if(event.shiftKey&&(event.key==='ArrowUp'||event.key==='ArrowDown')){
      setManualView(view);setPitch(clampPitch(pitch+(event.key==='ArrowUp'?5:-5)));
    }
    else if (event.key.toLowerCase()==='s' && !event.ctrlKey && !event.metaKey) setSnapping(!snapping);
    else if (Object.hasOwn(arrows, event.key)) {
      const [dx, dy] = arrows[event.key];
      setManualView(pan(view, ...turn([dx,dy],bearing)));
      setCursor(null);
    } else if (event.key === '+' || event.key === '=') setManualView(zoomAt(view, size, center, .5));
    else if (event.key === '-') setManualView(zoomAt(view, size, center, 2));
    else if (event.key === 'Home') setManualView(null);
    else if (event.key === 'Escape' && !disabled) {
      if (editMode) onCancel?.();
      else if (picking||measuring || panOnly||tool==='zoomBox') stopTool();
      else onSelect(null);
    }
    else if(picking&&tool==='poly'&&event.key==='Enter')pick(region,event);
    else if(picking&&tool==='poly'&&(event.key==='Backspace'||((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'))){
      draw(sketch.slice(0,-1));report('');
    }
    else if (event.key === 'Enter' && drawing) {
      if(choosing||finished)return;
      const position = inputPoint(center,view,focusIndex);
      if(!position)return;
      if (focusIndex >= 0 && !disabled && isPosition(position)) commit(replacePoint(vertices, focusIndex, position));
      else addVertex(position);
    }
    else if ((event.key === 'PageUp' || event.key === 'PageDown') && !disabled && !panOnly) {
      const count = drawing ? vertices.length : pickable.length;
      if (!count) return;
      const index = drawing ? focusIndex : pickable.findIndex(f => equal(f.ref, selected));
      const next = event.key === 'PageDown' ? (index + 1) % count : index <= 0 ? count - 1 : index - 1;
      if (drawing) setFocusIndex(next);
      else onSelect(pickable[next].ref);
    }
    else if (event.key === 'Delete' && drawing) deleteVertex();
    else if(drawing&&(event.ctrlKey||event.metaKey)&&(event.key.toLowerCase()==='y'||event.shiftKey&&event.key.toLowerCase()==='z'))redoStep();
    else if (drawing && (event.key === 'Backspace' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z'))) undoStep();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  const desktop=useContext(DesktopContext);
  const selectionColor=desktop?.selectionColor;
  const publish=review?undefined:desktop?.publishSteps;
  const handlers=useRef({undoStep,redoStep});
  useLayoutEffect(()=>{handlers.current={undoStep,redoStep}});
  const undoable=drawing&&!disabled&&!!undo.length;
  const redoable=drawing&&!disabled&&!!redo.length;
  useLayoutEffect(()=>{
    if(!publish||!drawing)return;
    publish({
      undo:undoable?()=>handlers.current.undoStep():undefined,
      redo:redoable?()=>handlers.current.redoStep():undefined
    });
    return ()=>publish(undefined);
  },[publish,drawing,undoable,redoable]);
  const base = useMemo(() => {
    const project = screen;
    const overlay:React.ReactNode[]=[];
    const shapes=features.map(f => {
      const active = equal(selected, f.ref)||!!marked?.has(targetKey(f.ref));
      if(active&&(surface.active||marked?.size)&&!editing){
        overlay.push(<g pointerEvents="none" aria-hidden key={targetKey(f.ref)}>
          <FeatureShape selectionColor={selectionColor} style={f.style} shape={f.shape} project={project} active color={f.color}/>
        </g>);
      }
      if (surface.active || (editing && equal(selected,f.ref) && kind)) return null;
      return <g key={JSON.stringify(f.ref)} data-feature-id={f.ref.featureId} data-layer-id={f.ref.layerId}
        data-marked={active||undefined} data-preview={f.preview||undefined} className="ovg-map-feature" opacity={active?1:f.style?.opacity}>
        <title>{f.label} · {f.ref.featureId}</title>
        <FeatureShape selectionColor={selectionColor} style={f.style} shape={f.shape} project={project} active={active&&!marked?.size} color={f.color} />
      </g>;
    });
    return <>{shapes}<g className="ovg-selection" pointerEvents="none">{overlay}</g></>;
  }, [view, size, plane, features, selected, marked, editing, kind, surface.active,selectionColor]);
  // Keep labels upright in screen space and suppress overlaps, with the top layer first.
  const labels=useMemo(()=>{
    const result:React.ReactNode[]=[];
    const occupied:Parameters<typeof placeLabel>[0]=[];
    const candidates=(surface.active?display.visible:features).filter(f=>(f.caption||f.atZoom)&&
      (!surface.active||f.style?.density?.mode!=='heat')&&(!f.style?.labels?.labelSelectedOnly||
      equal(selected,f.ref)||marked?.has(targetKey(f.ref))));
    if(!candidates.length)return result;
    // Stable priority sort keeps the upper layer first when priorities tie.
    candidates.reverse().sort((a,b)=>(b.style?.labels?.labelPriority??5)-(a.style?.labels?.labelPriority??5));
    const measure=document.createElement('canvas').getContext('2d');
    const family=canvas.current?getComputedStyle(canvas.current).fontFamily:'sans-serif';
    for(const f of candidates){
      const style=f.style?.labels??labelStyle();
      const custom=f.atZoom?.(zoom);
      if(f.atZoom&&!custom)continue;
      const text=custom?.text??f.caption,angle=custom?.rotation??0;
      const origin=anchorFor(f.shape,screen,size,style.labelPartial);
      const anchor=custom?.position?screen(custom.position):origin;
      if(!anchor||!anchor.every(Number.isFinite))continue;
      const px=(custom?.size??style.labelSize)*magnitude;
      if(measure)measure.font='600 '+px+'px '+family;
      const width=Math.ceil(measure?.measureText(text).width??text.length*px)+10;
      const height=Math.ceil(px*1.3)+4;
      const box=placeLabel(occupied,size,anchor,!custom?.position&&f.shape.points.length?(f.style?.radius??5):0,width,height,angle);
      if(!box)continue;
      const {x,y}=box;
      const ink=custom?.color??style.labelColor;
      result.push(<g key={targetKey(f.ref)} data-label-layer={f.ref.layerId}>
        {custom?.position&&custom.callout&&origin&&<line x1={origin[0]} y1={origin[1]} x2={anchor[0]} y2={anchor[1]} stroke={ink} strokeWidth={1}/>}
        <g transform={angle?'rotate('+angle+' '+(x+width/2)+' '+(y+height/2)+')':undefined}>
        {style.labelBackground&&<rect x={x+1} y={y+1} width={width-2} height={height-2} rx={3} fill="white" fillOpacity=".93" stroke="none"/>}
        <text x={x+5} y={y+height/2} dominantBaseline="central" fontSize={px} fontFamily={family}
          fill={ink}>{text}</text></g>
      </g>);
      if(result.length===350)break;
    }
    return result;
  },[features,display.visible,surface.active,view,size,plane,selected,marked,magnitude,zoom]);
  const draftPath = useMemo(() => pathData(vertices,screen), [vertices,view,size,plane]);
  return <div className="ovg-map" data-tool={tool} data-drawing={drawing} data-moving={moving} data-space={space||undefined}>
    {digitizingHost&&createPortal(<DigitizingForm key={(editMode??tool)+chosenId}
      enabled={!!kind&&drawing&&!disabled&&!finished} previous={kind==='Point'?undefined:previous} prior={prior}
      construction={construction} setConstruction={setConstruction} configureSnap={configureSnap} controls={controls} locks={locks} lock={next=>{lock(next);warnLock('')}} warning={lockWarning} redo={redo.length&&!disabled?redoStep:undefined}
      focusMap={()=>canvas.current?.focus({preventScroll:true})}
      pointer={pointer} snap={snapping} toggle={()=>setSnapping(!snapping)}
      undo={undo.length&&!disabled?undoStep:undefined}
      add={raw=>{const p=resolvePoint(raw);if(!p)return;addVertex(p);setManualView({center:project(p),resolution:Math.min(view.resolution,10)});setCursor(null);}}/>,digitizingHost)}
    <div className="ovg-paint" inert={paused} style={{display:'contents'}}>
    <PaintedScene paused={paused}>
    <div className="ovg-ground"><svg className="ovg-backdrop" aria-hidden="true" style={pitch?{
      width:groundFrame.width,height:groundFrame.height,left:(size.width-groundFrame.width)/2,top:(size.height-groundFrame.height)/2,
      transform:'perspective('+plane.distance+'px) rotateX('+pitch+'deg)'
    }:undefined}>
      <g transform={`rotate(${-bearing} ${groundFrame.width/2} ${groundFrame.height/2}) translate(${(groundFrame.width-cover.width)/2} ${(groundFrame.height-cover.height)/2})`}>
        {backdrop}
        {showGrid && <MapGrid view={view} size={cover} />}
      </g>
    </svg></div>
    {popup&&subject&&<div ref={menu} role="menu" aria-label="Thao tác đối tượng" className="ovg-object-menu"
      style={{left:Math.max(0,Math.min(size.width-228,popup.pixel[0])),top:Math.max(0,Math.min(size.height-158,popup.pixel[1]))}}
      onContextMenu={e=>e.preventDefault()} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))showPopup(undefined)}}
      onKeyDown={e=>{
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closePopup()}
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){
          e.preventDefault();e.stopPropagation();
          const items=Array.from(e.currentTarget.querySelectorAll('button'));
          items[(items.indexOf(document.activeElement as HTMLButtonElement)+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
        }
      }}>
      <strong title={subject.label+' · '+subject.ref.featureId}>{subject.label} · {subject.caption||subject.ref.featureId}</strong>
      <button type="button" role="menuitem" onClick={()=>{closePopup();onSelect(subject.ref)}}>Xem thuộc tính</button>
      {onPick&&<button type="button" role="menuitem" onClick={()=>{closePopup();onPick([subject.ref],'replace')}}>Chọn đối tượng</button>}
      <button type="button" role="menuitem" onClick={()=>{
        closePopup();
        const next=fitShapes([subject.shape],size,bearing);
        if(subject.shape.points.length===1)next.resolution=Math.min(view.resolution,1);
        setManualView(next);
      }}>Phóng tới đối tượng</button>
      <button type="button" role="menuitem" onClick={()=>{closePopup();onSelect(null)}}>Bỏ chọn</button>
    </div>}
    <div className="ovg-surface" ref={surface.host} data-engine={surface.status} aria-hidden="true"/>
    <svg data-resolution={view.resolution} data-center={view.center.join(',')} data-pitch={pitch} data-bearing={bearing} onContextMenu={e=>e.preventDefault()} className="ovg-map-canvas" ref={canvas} data-testid={review?'gis-'+review+'-canvas':'gis-map-canvas'} tabIndex={0}
      aria-label={review?'Bản đồ chỉ đọc':"Bản đồ. Mũi tên để di chuyển, cộng trừ để thu phóng, Page Up và Page Down chọn đối tượng hoặc đỉnh. Enter thêm hoặc dời đỉnh đến tâm."}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd}
      onPointerCancel={onEnd} onLostPointerCapture={onEnd} onPointerLeave={() => {setCursor(null);lastPixel.current=null;spaceStart.current=null}} onKeyDown={onKey}>
      <g>
      {base}
      {guide&&origin&&construction&&kind!=='Point'&&(()=>{
        const [x,y]=screen(origin),[u,v]=screen(guide);
        const length=Math.hypot(u-x,v-y);
        if(length<1)return null;
        const scale=(Math.hypot(size.width,size.height)+Math.hypot(x,y))/length;
        const dx=(u-x)*scale,dy=(v-y)*scale;
        return <line className="ovg-construction" x1={x-dx} y1={y-dy} x2={x+dx} y2={y+dy}/>;
      })()}
      {guide&&origin&&kind!=='Point'&&
        <path className="ovg-map-guide" d={pathData([origin,pointer,
          ...(kind==='Polygon'&&vertices.length>1&&focusIndex<0&&handle<0?[vertices[0]]:[])],screen)} />}
      {choosing&&hitSnap?.segment&&<path className="ovg-guide-edge" d={pathData(hitSnap.segment,screen)}/>}
      {drawing&&hasLock&&cursor&&preview&&!moving&&!choosing&&!space&&!finished&&<circle className="ovg-locked-point" cx={screen(preview)[0]} cy={screen(preview)[1]} r="6"/>}
      {kind && <g className="ovg-map-draft">
        {vertices.length > 1 && <path d={draftPath + (kind === 'Polygon' ? 'Z' : '')}
          fill={kind === 'Polygon' ? '#f47e24' : 'none'} fillOpacity=".18" stroke="#c8510e" strokeWidth="2.5" />}
        {midpoint&&<g transform={'translate('+midpoint.pixel.join(' ')+')'}>
          <circle data-edge-after={midpoint.index} r={7} fill="#fff" stroke="#bf4f09" strokeWidth={1.5}>
            <title>Chèn đỉnh · Nhấp hoặc kéo</title>
          </circle>
          <path d="M-4 0H4M0 -4V4" stroke="#943600" strokeWidth={1.6} pointerEvents="none"/>
        </g>}
        {vertices.map((point, index) => {
          const [cx, cy] = screen(point);
          return <circle key={index} data-vertex-index={index} cx={cx} cy={cy} r={focusIndex === index ? 7 : 5}
            stroke="#bf4f09" strokeWidth={2} fill={focusIndex === index ? '#ffbd64' : '#fff'} />;
        })}
        <path className="ovg-map-cross" d={`M${center[0] - 9} ${center[1]}h18M${center[0]} ${center[1] - 9}v18`} />
      </g>}
      {hitSnap && pointer===free && <g transform={'translate('+screen(pointer).join(' ')+')'} pointerEvents="none">
        <circle className="ovg-snap" data-kind={hitSnap.kind} r="8"/>
        <path className="ovg-snap-symbol" d={{
          vertex:'M-3 -3h6v6h-6Z',edge:'M-4 3L4 -3',midpoint:'M-4 3L0 -4L4 3Z',
          perpendicular:'M-4 -5V4H5M-4 0H0V4',intersection:'M-4 -4L4 4M4 -4L-4 4'
        }[hitSnap.kind]}/>
      </g>}
      </g>
      <g className="ovg-labels">{labels}</g>
      {surface.active&&display.bubbles.map(b=>{
        const [x,y]=screen(b.position);
        if(x<-35||x>size.width+35||y<-35||y>size.height+35)return null;
        const enabled=!space&&!disabled&&!moving&&(!tool||tool==='select'||tool==='pan');
        const focusCluster=()=>{
          if(!enabled)return;
          setManualView({...zoomAt(view,size,center,level>=b.limit ? .5 : .25),center:project(b.position)});
          setCursor(null);
          canvas.current?.focus({preventScroll:true});
        };
        return <g key={b.id} transform={'translate('+x+' '+y+')'} role="button" tabIndex={enabled?0:-1}
          aria-label={'Phóng tới cụm '+b.count+' điểm'} aria-disabled={!enabled} pointerEvents={enabled?'auto':'none'}
          style={{cursor:enabled?'zoom-in':undefined}}
          onPointerDown={e=>{if(e.button===0)e.stopPropagation()}}
          onPointerUp={e=>{if(e.button===0)e.stopPropagation()}}
          onClick={e=>{e.stopPropagation();focusCluster()}}
          onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();focusCluster()}}}>
          <circle r={Math.max(16,String(b.count).length*4+6)} fill="#1257aa" stroke="white" strokeWidth={2}/>
          <text fontSize="12" fontWeight="bold" fill="white" dominantBaseline="central" textAnchor="middle">{b.count}</text>
        </g>;
      })}
      {kind&&!space&&!moving&&<LiveMeasurements kind={kind} anchor={anchor} vertices={vertices}
        pointer={guide} screen={screen} size={size}/>}
      {picking&&tool==='poly'&&region.length>0&&<g pointerEvents="none">
        <polygon className="ovg-zoom-rect" points={[...region,...(cursor?[cursor]:[])].map(p=>p.join(',')).join(' ')}/>
        {region.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={i?3:5} fill="var(--wb-active)" stroke="white"/>)}
      </g>}
      {box && <rect className="ovg-zoom-rect" x={Math.min(box.start[0],box.end[0])} y={Math.min(box.start[1],box.end[1])}
        width={Math.abs(box.end[0]-box.start[0])} height={Math.abs(box.end[1]-box.start[1])}/>}
    </svg>
    {imagery && <div className="ovg-map-credit">© Google · <a href="https://www.google.com/intl/vi/help/terms_maps/" target="_blank" rel="noopener noreferrer">Điều khoản</a></div>}
    </PaintedScene>
    </div>
    {paused&&<div className="ovg-held">
      <button type="button" onClick={toggleRender}>Đã tạm dừng vẽ · Vẽ lại</button>
    </div>}
    {bubble&&cursor&&bubble.at===cursor&&bubble.source===pickable&&!moving&&!drawing&&!space&&!paused&&!disabled&&
      <div className="ovg-map-tip" role="tooltip" style={{left:Math.max(4,Math.min(size.width-230,cursor[0]+14)),top:Math.max(4,cursor[1]-36)}}>{bubble.text}</div>}
    {navigation?createPortal(<Navigation current={{view,bearing,pitch,magnitude}}
      stable={!moving&&!disabled&&!drawing} restore={c=>{setFactor(c.magnitude);setManualView(c.view);setBearing(c.bearing);setPitch(c.pitch);setCursor(null)}}
      zoom={factor=>setManualView(zoomAt(view,size,center,factor))}
      locating={locating} locate={()=>setLocating(!locating)} grid={showGrid} toggle={()=>setShowGrid(!showGrid)}
      selected={!!chosen} focus={()=>{if(chosen)setManualView(fitShapes([chosen.shape],size,bearing))}}/>,navigation):
    <div className="ovg-map-tools" role="group" aria-label="Điều khiển bản đồ">
      <button type="button" title="Phóng to" aria-label="Phóng to" onClick={() => setManualView(zoomAt(view, size, center, .5))}>+</button>
      <button type="button" title="Thu nhỏ" aria-label="Thu nhỏ" onClick={() => setManualView(zoomAt(view, size, center, 2))}>−</button>
      <button type="button" title="Vừa bản đồ" aria-label="Vừa bản đồ" onClick={() => setManualView(null)}>
        <svg viewBox="0 0 20 20" aria-hidden><path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5"/></svg>
      </button>
      {!review&&<><button type="button" title="Đến đối tượng" aria-label="Đến đối tượng" disabled={!chosen}
        onClick={() => chosen && setManualView(fitShapes([chosen.shape], size, bearing))}>
        <svg viewBox="0 0 20 20" aria-hidden><circle cx="10" cy="10" r="6"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/><circle cx="10" cy="10" r="1"/></svg>
      </button>
      <button type="button" title="Lưới tọa độ" aria-label="Lưới tọa độ" aria-pressed={showGrid} onClick={() => setShowGrid(!showGrid)}>
        <svg viewBox="0 0 20 20" aria-hidden><path d="M6 2v16m8-16v16M2 6h16M2 14h16"/></svg>
      </button>
      <button type="button" title="Nhập tọa độ" aria-label="Nhập tọa độ" aria-expanded={locating} onClick={() => setLocating(!locating)}>
        <svg viewBox="0 0 20 20" aria-hidden><path d="M16 8c0 4-6 10-6 10S4 12 4 8a6 6 0 1 1 12 0Z"/><circle cx="10" cy="8" r="2"/></svg>
      </button></>}
    </div>}
    {locating && <CoordinateInput initial={vertices[focusIndex] ?? unproject(view.center)} drawing={!!kind && !disabled} replacing={focusIndex >= 0}
      onClose={closeLocator} onAccept={(raw, draw) => {
        if(draw&&choosing)return;
        const p=draw?resolvePoint(raw,focusIndex):raw;
        if(!p)return;
        if (draw && focusIndex >= 0) commit(replacePoint(vertices, focusIndex, p));
        else if (draw) addVertex(p);
        setManualView({ center: project(p), resolution: Math.min(view.resolution, 1) });
        setCursor(null);
        closeLocator();
      }} />}
    <button type="button" className="ovg-map-north" aria-label="Đặt hướng Bắc" title="Đặt hướng Bắc (N) · Giữ chuột phải, kéo ngang để xoay, kéo lên để nghiêng"
      onClick={()=>rotate(0)}><span style={{transform:'rotate('+(-bearing)+'deg)'}}>N<svg viewBox="0 0 18 24"><path d="M9 1 17 22 9 17 1 22Z" fill="currentColor"/><path d="M9 5V16L3 20Z" fill="white"/></svg></span></button>
    <button type="button" className="ovg-tilt" aria-label="Góc nghiêng bản đồ" aria-pressed={!!pitch}
      title="Kéo chuột phải lên/xuống hoặc Shift + ↑/↓ để nghiêng. Bấm để chuyển giữa góc phẳng và góc nghiêng."
      onClick={()=>{setManualView(view);setPitch(pitch?0:45);setCursor(null);}}>{pitch?Math.round(pitch)+'°':'3D'}</button>
    {!features.length && !drawing && !backdrop && <div className="ovg-map-empty">Chưa có hình học hiển thị</div>}
    {picking&&<div className="ovg-map-editor ovg-pick" role="group" aria-label="Vùng chọn">
      <select aria-label="Cách chọn" value={method} onChange={e=>setMethod(e.target.value as Change)}>
        <option value="replace">Chọn mới</option><option value="add">Thêm vào</option><option value="remove">Loại ra</option>
      </select>
      <span aria-live="polite">{hint||(tool==='rect'?'Kéo khung trên lớp hiện tại':tool==='identify'?'Bấm để xem mọi lớp':region.length?region.length+' đỉnh · Enter để chọn':'Bấm các đỉnh trên lớp hiện tại')}</span>
      {tool==='poly'&&<>
        <button type="button" disabled={!region.length} onClick={()=>{draw(sketch.slice(0,-1));report('')}}>Bỏ đỉnh</button>
        <button className="ovg-map-primary" type="button" disabled={region.length<3} onClick={e=>pick(region,e)}>Chọn</button>
      </>}
      <button type="button" onClick={stopTool} title="Esc">Xong</button>
    </div>}
    {measurement && <div className="ovg-map-editor ovg-map-measure" role="group" aria-label="Đo trên bản đồ">
      <span aria-live="polite" data-testid="gis-measurement" title={metric.description}>
        <strong>{finished?'Đã chốt':tool === 'area' ? 'Diện tích' : 'Khoảng cách'}</strong>{' '}
        {finishError|| (!Number.isFinite(measurement.metres)?measurement.warning:finished?summary:vertices.length < (tool === 'area' ? 3 : 2)
          ? 'Chọn thêm ' + ((tool === 'area' ? 3 : 2) - vertices.length) + ' điểm'
          : tool === 'area' ? complete
            ? '≈ ' + metric.area(measurement.squareMetres) + ' · Chu vi ≈ ' + metric.distance(measurement.metres)
            : 'Kiểm tra lại các đỉnh của vùng'
          : '≈ ' + metric.distance(measurement.metres))}
        {measurement.azimuth!=null&&<small>Phương vị cạnh cuối · {bearingText(measurement.azimuth)}</small>}
        {!finished&&measurement.warning&&Number.isFinite(measurement.metres)&&<small>{measurement.warning}</small>}
      </span>
      <MeasureOptions/>
      <button type="button" data-command="gis:edit.undo" disabled={disabled || !undo.length} onClick={undoStep} title="Ctrl+Z">Hoàn tác</button>
      <button type="button" disabled={disabled || !vertices.length} onClick={() => commit([])}>Đo lại</button>
      <button type="button" disabled={disabled} onClick={stopTool} title="Esc">Kết thúc</button>
    </div>}
    {vertexGrid&&editMode&&kind&&!disabled&&vertices.length>0&&<DraftVertices
      kind={kind} vertices={vertices} active={focusIndex>=0?focusIndex:vertices.length-1}
      close={()=>{setVertexGrid(false);canvas.current?.focus({preventScroll:true})}}
      select={i=>{setFocusIndex(i);setCursor(null)}}
      locate={p=>{setManualView({center:project(p),resolution:view.resolution});setCursor(null)}}
      blocked={hasLock||choosing?'Mở khóa dựng hình trước khi nhập tọa độ.':undefined}
      insert={kind!=='Point'}
      apply={(i,p,insert)=>{
        if(disabled||drag.current||choosing||hasLock||!vertices[i])return;
        const index=i+Number(insert);
        commit(changePath(vertices,index,insert?1:2,p));setFocusIndex(index);setCursor(null);
      }}
      drop={kind!=='Point'&&vertices.length>1?i=>{
        if(disabled||drag.current||choosing||hasLock||!vertices[i])return;
        commit(changePath(vertices,i,3));setFocusIndex(Math.min(i,vertices.length-2));setCursor(null);
      }:undefined}/>}
    {editMode && <div className="ovg-map-editor" data-engine={accelerated?'wasm':accelerated===false?'js':'loading'} role="group" aria-label="Chỉnh sửa hình học">
      <span aria-live="polite">{kind
        ? <><strong>{kindNames[kind]} · {vertices.length} đỉnh</strong> {space?'Đang di chuyển bản đồ':finishError||<>{summary&&<b className="ovg-sketch-total">{summary}</b>}
          {focusIndex>=0?'Chèn sau đỉnh đã chọn':complete?'Chuột phải để chốt':kind==='Point'?pointTool&&quick?'Nhấp để nhập thuộc tính':'Chọn vị trí':'Nhấn để thêm đỉnh'}</>}</>
        : 'Chỉ sửa trực tiếp điểm, đường và vùng đơn 2D không có lỗ.'}</span>
      {accelerated===false&&<small>Chế độ dự phòng JS</small>}
      {kind&&vertices.length>0&&<button type="button" aria-pressed={vertexGrid} disabled={disabled}
        onClick={()=>{setVertexGrid(!vertexGrid);setLocating(false);setCursor(null)}}>Bảng đỉnh</button>}
      {editing&&kind&&accelerated&&vertices.length>0&&vertices.length<=65536&&<>
        <button type="button" disabled={disabled} onClick={()=>moveDialog.current?.showModal()}>Dịch / xoay</button>
        <dialog ref={moveDialog} aria-label="Dịch và xoay" onKeyDown={e=>e.stopPropagation()}>
          <form style={{display:'grid',gap:10}} onSubmit={e=>{
            e.preventDefault();if(disabled)return;
            const f=new FormData(e.currentTarget);
            const next=transformPath(vertices,Number(f.get('dx')),Number(f.get('dy')),Number(f.get('angle')));
            if(!next){explain('Hình vượt phạm vi bản đồ.');moveDialog.current?.close();return}
            commit(next);moveDialog.current?.close();e.currentTarget.reset()
          }}>
            <strong>Dịch và xoay bản nháp</strong>
            <small>Mét chiếu EPSG:3857 · xoay trái quanh trung bình các đỉnh rồi dịch.</small>
            <label>ΔX (m) <input name="dx" type="number" step="any" defaultValue="0" required/></label>
            <label>ΔY (m) <input name="dy" type="number" step="any" defaultValue="0" required/></label>
            {kind!=='Point'&&<label>Góc (°) <input name="angle" type="number" step="any" defaultValue="0" required/></label>}
            <button type="submit">Cập nhật bản nháp</button>
            <button type="button" onClick={()=>moveDialog.current?.close()}>Đóng</button>
          </form>
        </dialog>
      </>}
      {pointTool&&!vertices.length&&<label className="ovg-quick-point"><input type="checkbox" checked={quick}
        onChange={e=>setQuick(e.target.checked)}/>Chốt nhanh</label>}
      {kind&&kind!=='Point'&&<MeasureOptions/>}
      {kind && !(pointTool&&quick&&!vertices.length) && <button type="button" data-command="gis:edit.undo" disabled={disabled || !undo.length} onClick={undoStep}>Hoàn tác</button>}
      {focusIndex >= 0 && <button type="button" disabled={disabled} onClick={deleteVertex}>Xóa đỉnh</button>}
      <button type="button" disabled={disabled} onClick={onCancel}>Hủy</button>
      {kind && !(pointTool&&quick&&!vertices.length) && <button type="button" className="ovg-map-primary" disabled={disabled || choosing || !complete || !onApply}
        onClick={finishSketch}>Áp dụng</button>}
    </div>}
    <div className="ovg-map-status">
      <span className="ovg-engine" title={surface.active?'MapLibre GL JS · WebGL':surface.status==='svg'?'Đang vẽ dự phòng bằng SVG':'Đang chuẩn bị MapLibre'}>{surface.active?'MapLibre':surface.status==='svg'?'SVG':'…'}</span>
      <span className="ovg-map-scale" style={{ width: area.pixels }}>{area.text}</span>
      {!imagery && backdrop && <span className="ovg-attrib">Nền tổng quan · Natural Earth</span>}
      {skipped > 0 && <span role="status">{skipped} không hiển thị</span>}
      {review?<span>{review==='source'?'Xem trước':'Chỉ đọc · WGS 84'}</span>:<MapReadout projectCrs={projectCrs} crsRequest={crsRequest} key={preference} preference={preference} {...{view,size,pointer,bearing,pitch,rotate,snapping,setSnapping,ortho,setOrtho}} change={setManualView}
        display={renderScope===undefined?undefined:{denominator,magnitude,changeMagnifier,
          locked:locked!==undefined,toggleLock,paused,toggleRender,canPause:canPause&&!moving,
          progress:progress||(surface.status==='loading'?'Đang khởi tạo bản đồ':'')}}/>}
    </div>
  </div>;
}
