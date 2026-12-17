import {lazy,Suspense} from 'react';
import type {IDockviewPanelProps} from 'dockview-react';
import {useVisible} from './ReviewPanels';
import {useGis} from './projectModel';
import {toScreen,type MapView,type MapSize,type XY} from './mapGeometry';
import type {CadFrame,Trace} from './cadFrame';
import './spatialReview.css';

const Field=lazy(()=>import('./FieldNavigator'));
export function FieldPanel(props:IDockviewPanelProps){
  const m=useGis(),visible=useVisible(props);
  if(!visible||m.loading||m.failure)return null;
  return <Suspense fallback={<p role="status">Đang mở khung…</p>}><Field/></Suspense>;
}
const CloudScene=lazy(()=>import('./CloudScene'));
export function PointsPanel(props:IDockviewPanelProps){
  const m=useGis(),visible=useVisible(props);
  if(!visible||m.loading||m.failure)return null;
  return <section className="ovg-spatial-review"><Suspense fallback={<p>Đang mở dữ liệu 3D…</p>}><CloudScene/></Suspense></section>;
}
const Scene=lazy(()=>import('./TerrainScene'));
const Reference=lazy(()=>import('./CadReference'));
function Review({props,scene}:{props:IDockviewPanelProps;scene:boolean}){
  const m=useGis(),visible=useVisible(props);
  if(!visible||m.loading||m.failure)return null;
  return <section className="ovg-spatial-review">
    <Suspense fallback={<p role="status">Đang mở khung…</p>}>
      {scene?<Scene/>:<Reference/>}
    </Suspense>
  </section>;
}
export function ScenePanel(props:IDockviewPanelProps){return <Review props={props} scene/>}
export function CadPanel(props:IDockviewPanelProps){return <Review props={props} scene={false}/>}

export function Marks({parts,xy,radius}:{parts:Trace[];xy:(point:XY)=>XY;radius:number}){
  return <>{parts.map(({kind,points},i)=>kind==='points'?
    <g key={i}>{points.map((p,j)=>{const [cx,cy]=xy(p);return <circle key={j} cx={cx} cy={cy} r={radius} fill="currentColor" vectorEffect="non-scaling-stroke"/>})}</g>:
    <polyline key={i} fill="none" vectorEffect="non-scaling-stroke" points={points.map(p=>xy(p).join(',')).join(' ')}/>)}</>;
}
// The overlay sits under the map canvas, so map tools keep every event; identify hit-tests through the canvas.
// shortcut: hits only the painted 2 px stroke or 4 px point, add a wider transparent stroke if users miss lines.
export function CadOverlay({frame,view,size}:{frame:CadFrame;view:MapView;size:MapSize}){
  return <g data-cad-version={frame.drawing.version}>{frame.features.map(row=>
    <g key={row.id} data-cad-handle={row.id} pointerEvents="visiblePainted" color={row.id===frame.active?'#ff7b11':'#16d8ff'} stroke="currentColor" strokeWidth={row.id===frame.active?4:2}>
      <Marks parts={row.parts} xy={p=>toScreen(p,view,size)} radius={4}/>
    </g>)}</g>;
}
export function cadHandleAt(x:number,y:number){
  for(const el of document.elementsFromPoint(x,y)){
    const hit=el.closest('[data-cad-handle]');
    if(hit)return hit.getAttribute('data-cad-handle')??undefined;
  }
}
