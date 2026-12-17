import type {GisClient,GisGeometry,GisFeaturePage,GisLayer,GisScope} from './api';
import type {Raster} from './raster';
import {readShape,unproject,project,type XY} from './mapGeometry';

// Read-only CAD ↔ GIS reference contract (SPEC 033, after OpenVietGis spatial-reference.ts at f4b07bde^).
// Pure: the server owns placement, permission and revisions; this only refuses what the records do not prove.
export type Drawing=Awaited<ReturnType<GisClient['drawings']>>[number];
export type Trace={kind:'points'|'line'|'area';points:XY[]};
export type Entities={id:string;layer:string;name:string;parts:Trace[]};
export type ReferenceKind='gis-vector'|'cad-drawing'|'raster-image';
export type ReferenceCapability='render'|'identify'|'handle-link'|'measure';
export type ReferenceRejection='denied'|'stale'|'scope'|'retired'|'not_ready'|'unsupported_crs'|'unsupported_format'|'missing_placement'|'invalid';
export type DrawingUnit='meter'|'centimeter'|'millimeter';
// ovg_core::cad_placement "similarity-grid-2d-v1"; the display grid is always EPSG:3857.
export type CadPlacement=Readonly<{algorithm:'similarity-grid-2d-v1';displayCrs:3857;nativeCrs:number|null;units:DrawingUnit;
  origin:XY;translation:XY;scale:number;rotation:number;rmse:number;radius?:number}>;
export type SpatialReference=Readonly<{kind:ReferenceKind;key:string;scope:GisScope;name:string;
  source:Readonly<{id:string;layerId?:string;version?:number}>;revision:Readonly<{content:string;schema?:string;sha256?:string}>;
  crs:Readonly<{code:number;unit:'metre'|'degree'}>;units:DrawingUnit|'metre'|'degree';placement:CadPlacement|null;
  access:Readonly<{read:true;export:boolean}>;capabilities:readonly ReferenceCapability[];readOnly:true}>;
export type ReferenceResult={ok:true;reference:SpatialReference}|{ok:false;reason:ReferenceRejection};
export type CadFrame={drawing:Drawing;reference:SpatialReference;placement:CadPlacement;units:string;factor:number;
  features:Entities[];partial:boolean;active:string;hidden?:boolean};
type Row=Record<string,unknown>;

export const reasons:Record<ReferenceRejection,string>={
  denied:'Không có quyền đọc nguồn tham chiếu hoặc quyền đã bị thu hồi.',
  stale:'Bản tham chiếu đã thay đổi. Hãy tải lại.',
  scope:'Nguồn tham chiếu không thuộc dự án đang mở.',
  retired:'Nguồn tham chiếu đã ngừng sử dụng.',
  not_ready:'Nguồn tham chiếu chưa sẵn sàng.',
  unsupported_crs:'Hệ tọa độ của nguồn chưa được hỗ trợ cho tham chiếu.',
  unsupported_format:'Chỉ hỗ trợ DXF Model. Không giải mã DWG hoặc Layout.',
  missing_placement:'Bản vẽ chưa có phép đặt đã duyệt. Nhập các điểm khống chế.',
  invalid:'Không xác minh được phiên bản, đơn vị hoặc phép đặt CAD.',
};
export class Refusal extends Error{
  reason:ReferenceRejection;
  constructor(reason:ReferenceRejection){super(reasons[reason]);this.reason=reason}
}
const refuse=(reason:ReferenceRejection):never=>{throw new Refusal(reason)};
/** Typed reason of a failed reference read from HTTP status and server code; null keeps the transport message. */
export function rejection(error:unknown):ReferenceRejection|null{
  if(error instanceof Refusal)return error.reason;
  const {status,code}=(error??{}) as {status?:unknown;code?:unknown};
  if(status===403)return 'denied';
  if(status===404)return 'scope';
  if(status===409)return code==='CAD_PLACEMENT_REQUIRED'?'missing_placement':'stale';
  if(status===422)return typeof code==='string'&&/FORMAT|DWG|NATIVE_UNSUPPORTED|VERSION_UNSUPPORTED/.test(code)?'unsupported_format':'invalid';
  return null;
}

const valid=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e9;
const pair=(x:unknown):x is XY=>Array.isArray(x)&&x.length===2&&x.every(valid);
// VN-2000 grids and UTM 48N/49N that ovg_core::crs supports natively.
const PROJECTED=new Set([5899,3405,3406,32648,32649]);
const KNOWN=new Map<number,'metre'|'degree'>([[4326,'degree'],[4756,'degree'],[3857,'metre'],...[...PROJECTED].map(c=>[c,'metre'] as [number,'metre'])]);
const UNIT:Record<DrawingUnit,number>={meter:1,centimeter:.01,millimeter:.001};
const WORLD=20037508.342789244;
function freeze<T>(value:T):T{
  for(const v of Object.values(value as object))if(v&&typeof v==='object'&&!Object.isFrozen(v))freeze(v);
  return Object.freeze(value);
}
const own=(scope:GisScope)=>({organizationId:scope.organizationId,projectId:scope.projectId});
/** Engineering measurement only in a projected metre grid, never Web Mercator or degrees. */
export function measurementCrs(crs:{code:number;unit:string}|null):number|null{
  return crs&&crs.unit==='metre'&&PROJECTED.has(crs.code)?crs.code:null;
}
const caps=(crs:{code:number;unit:string},...base:ReferenceCapability[]):ReferenceCapability[]=>measurementCrs(crs)?[...base,'measure']:base;

/** Server placement metadata (Placement::metadata) or null when it is not proven. */
export function parsePlacement(raw:unknown,doc?:{id:string;version:number}):CadPlacement|null{
  const p=raw as Row|null,native=p?.native_reference as Row|null|undefined;
  if(!p||typeof p!=='object'||p.algorithm!=='similarity-grid-2d-v1'||p.crs_code!==3857||p.survey_grade!==false||
    !Object.hasOwn(UNIT,String(p.units)))return null;
  if(doc&&(p.cad_document_id!==doc.id||p.cad_document_version!==doc.version))return null;
  if(!pair(p.origin_m)||!pair(p.translation)||!valid(p.rotation_radians)||!valid(p.scale)||p.scale<=0||Math.abs(p.scale-1)>.2||
    !valid(p.rmse_grid_m)||p.rmse_grid_m<0)return null;
  let nativeCrs:number|null=null;
  if(native!==undefined){
    if(!native||native.algorithm!=='similarity-grid-2d-v1'||!PROJECTED.has(native.crs_code as number)||native.units!==p.units)return null;
    nativeCrs=native.crs_code as number;
  }
  return freeze<CadPlacement>({algorithm:'similarity-grid-2d-v1',displayCrs:3857,nativeCrs,units:p.units as DrawingUnit,origin:[...p.origin_m] as XY,
    translation:[...p.translation] as XY,scale:p.scale,rotation:p.rotation_radians,rmse:p.rmse_grid_m,
    ...(valid(p.local_radius_grid_m)&&p.local_radius_grid_m>0?{radius:p.local_radius_grid_m}:{})});
}
/** Drawing units → EPSG:3857, as Placement::project: q = T + R·scale·(p·unit − origin). Display only. */
export function cadToDisplay(p:CadPlacement,q:XY):XY{
  if(!pair(q))throw Error('Tọa độ bản vẽ không hợp lệ.');
  const u=UNIT[p.units],x=(q[0]*u-p.origin[0])*p.scale,y=(q[1]*u-p.origin[1])*p.scale,c=Math.cos(p.rotation),s=Math.sin(p.rotation);
  const r:XY=[p.translation[0]+c*x-s*y,p.translation[1]+s*x+c*y];
  if(!pair(r))throw Error('Tọa độ ngoài giới hạn bản đồ.');
  return r;
}
/** EPSG:3857 → drawing units, the inverse in Placement::local_point. No writeback. */
export function displayToCad(p:CadPlacement,q:XY):XY{
  if(!pair(q))throw Error('Tọa độ bản đồ không hợp lệ.');
  const u=UNIT[p.units],x=q[0]-p.translation[0],y=q[1]-p.translation[1],c=Math.cos(p.rotation),s=Math.sin(p.rotation);
  const r:XY=[(p.origin[0]+(c*x+s*y)/p.scale)/u,(p.origin[1]+(c*y-s*x)/p.scale)/u];
  if(!pair(r))throw Error('Tọa độ ngoài giới hạn bản vẽ.');
  return r;
}

export function gisLayerReference(scope:GisScope,layer:GisLayer|undefined):ReferenceResult{
  const fail=(reason:ReferenceRejection):ReferenceResult=>({ok:false,reason});
  if(!layer?.id||!layer.sourceId||!layer.contentRevision||!layer.schemaRevision)return fail('invalid');
  if(layer.organizationId!==scope.organizationId||layer.projectId!==scope.projectId)return fail('scope');
  if(layer.state==='retired')return fail('retired');
  if(layer.state!=='active')return fail('not_ready');
  if(!layer.readable||layer.renderable!==true)return fail('denied');
  const unit=KNOWN.get(layer.nativeCrs);
  if(!unit)return fail('unsupported_crs');
  const crs={code:layer.nativeCrs,unit};
  return {ok:true,reference:freeze<SpatialReference>({kind:'gis-vector',key:['gis',layer.id,layer.revision??'',layer.contentRevision,layer.schemaRevision].join(':'),
    scope:own(scope),name:layer.name,source:{id:layer.sourceId,layerId:layer.id},revision:{content:layer.contentRevision,schema:layer.schemaRevision},
    crs,units:unit,placement:null,access:{read:true,export:layer.canExport===true},capabilities:caps(crs,'render','identify'),readOnly:true})};
}
/** A listed project raster (raster.ts metadata); its XYZ tiles are always EPSG:3857. */
export function rasterReference(scope:GisScope,raster:Raster):ReferenceResult{
  const b=raster?.bounds;
  if(!raster?.id||!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||b[0]<-180||b[2]>180||b[1]<-85.05112878||b[3]>85.05112878||
    b[0]>=b[2]||b[1]>=b[3]||!Number.isInteger(raster.maxzoom)||raster.maxzoom<0||raster.maxzoom>24)return {ok:false,reason:'invalid'};
  const unit=KNOWN.get(raster.epsg);
  if(!unit)return {ok:false,reason:'unsupported_crs'};
  const crs={code:raster.epsg,unit};
  // Raster layers are immutable products: identity, size and tile count pin the revision.
  return {ok:true,reference:freeze<SpatialReference>({kind:'raster-image',key:['raster',raster.id,raster.byte_size,raster.tile_count].join(':'),scope:own(scope),
    name:raster.name,source:{id:raster.id},revision:{content:raster.byte_size+':'+raster.tile_count},crs,units:unit,placement:null,
    access:{read:true,export:false},capabilities:caps(crs,'render'),readOnly:true})};
}
/** Re-check before each render or refresh: same project, capability still present, revision current. */
export function checkReference(ref:SpatialReference|undefined,scope:GisScope,capability:ReferenceCapability,current?:SpatialReference|null):{ok:true}|{ok:false;reason:ReferenceRejection}{
  if(!ref||ref.readOnly!==true)return {ok:false,reason:'invalid'};
  if(ref.scope.organizationId!==scope.organizationId||ref.scope.projectId!==scope.projectId)return {ok:false,reason:'scope'};
  if(!ref.capabilities.includes(capability))return {ok:false,reason:capability==='measure'?'unsupported_crs':'denied'};
  if(current===null)return {ok:false,reason:'denied'};
  if(current&&(current.key!==ref.key||current.kind!==ref.kind))return {ok:false,reason:'stale'};
  return {ok:true};
}
/** A GIS layer drawn under CAD against the current catalog record: stale on a new revision, any other refusal removes it. */
export function layerState(ref:SpatialReference,layer:GisLayer|undefined,scope:GisScope){
  const current=layer?gisLayerReference(scope,layer):null;
  if(current&&!current.ok){const base=checkReference(ref,scope,'render');return base.ok?current:base}
  return checkReference(ref,scope,'render',current?.reference??null);
}

export function traces(g:GisGeometry|null):Trace[]{
  const shape=readShape(g);
  if(!shape)throw Error('Dạng hình học chưa hỗ trợ.');
  const out:Trace[]=[];
  if(shape.points.length)out.push({kind:'points',points:shape.points});
  for(const points of shape.lines)out.push({kind:'line',points});
  for(const poly of shape.polygons)for(const points of poly)out.push({kind:'area',points});
  return out;
}
// Positions of a bounded geometry through read; the budget counts vertices.
function positions(points:unknown,budget:{left:number},read:(p:XY)=>XY,depth=0):unknown{
  if(pair(points)){
    if(--budget.left<0)throw new Refusal('invalid');
    return read(points);
  }
  if(!Array.isArray(points)||depth>3||!points.length)throw new Refusal('invalid');
  return points.map(p=>positions(p,budget,read,depth+1));
}
const fromMercator=(p:XY)=>p.every(x=>Math.abs(x)<=WORLD+1e-6)?unproject(p):refuse('invalid');
const lonLat=(p:XY)=>Math.abs(p[0])<=180&&Math.abs(p[1])<=90?p:refuse('invalid');
export function parseFrame(raw:unknown,drawing:Drawing,scope:GisScope):CadFrame{
  if(drawing.format.toLowerCase()!=='dxf')refuse('unsupported_format');
  const a=raw as Row;
  if(!a||a.ok!==true||a.survey_grade!==false||a.read_only!==true||a.document_id!==drawing.id||a.version!==drawing.version||a.crs_code!==3857)refuse('invalid');
  if(a.sha256!==drawing.hash)refuse('stale');
  const placement=parsePlacement(a.placement,drawing);
  if(!placement||!Array.isArray(a.features)||a.features.length>5000)return refuse('invalid');
  const factor=1/UNIT[placement.units];
  const units=factor===1?'m':factor===100?'cm':'mm';
  const unitCode=factor===1?6:factor===100?5:4;
  if(a.declared_insunits!=null&&a.declared_insunits!==0&&a.declared_insunits!==unitCode)refuse('invalid');
  const keys=new Set<string>(),budget={left:60000};
  const features:Entities[]=a.features.map((r:Row)=>{
    const g=r.geometry as Row;
    if(typeof r.handle!=='string'||!/^[0-9A-F]{1,32}$/.test(r.handle)||keys.has(r.handle)||!g||typeof g.type!=='string')return refuse('invalid');
    keys.add(r.handle);
    return {id:r.handle,layer:String(r.layer),name:String(r.entity),parts:traces({type:g.type,coordinates:positions(g.coordinates,budget,fromMercator)})};
  });
  const counts=Object.values((a.entity_counts??{}) as Row);
  const total=counts.length&&counts.every(valid)?counts.reduce((n,x)=>n+x,0):0;
  const crs={code:placement.nativeCrs??3857,unit:'metre' as const};
  const reference=freeze<SpatialReference>({kind:'cad-drawing',key:['cad',drawing.id,drawing.version,drawing.hash].join(':'),scope:own(scope),
    name:drawing.name,source:{id:drawing.id,version:drawing.version},revision:{content:String(drawing.version),sha256:drawing.hash},crs,
    units:placement.units,placement,access:{read:true,export:false},capabilities:caps(crs,'render','identify','handle-link'),readOnly:true});
  return {features,drawing,reference,placement,units,factor,active:'',partial:total!==features.length||!total};
}
/** Map lon/lat → drawing SVG (x, −y). */
export function toDrawing(f:CadFrame,point:XY):XY{
  const q=project(point),p=f.placement;
  if(p.radius&&Math.hypot(q[0]-p.translation[0],q[1]-p.translation[1])>p.radius)throw Error('Vượt phạm vi đặt bản vẽ.');
  const [u,v]=displayToCad(p,q);
  return [u,-v];
}

/** One GIS layer read page by page in EPSG:4326, the map's read: the core has no VN-2000/UTM → 3857 edge, so toDrawing projects.
 * Over the page, feature or vertex cap → 'limit', never a cut layer. */
export async function layerRows(read:(after?:string)=>Promise<GisFeaturePage>,limit={pages:10,features:5000,vertices:100000}):Promise<Entities[]|'limit'>{
  const rows:Entities[]=[],budget={left:limit.vertices};
  let after:string|undefined;
  for(let page=0;page<limit.pages;page++){
    const result=await read(after);
    for(const f of result.features){
      if(!f.geometry)continue;
      if(rows.length>=limit.features)return 'limit';
      try{rows.push({id:f.id,layer:'',name:'',parts:traces({type:f.geometry.type,coordinates:positions(f.geometry.coordinates,budget,lonLat)})})}
      catch(e){if(budget.left<0)return 'limit';throw e instanceof Refusal?e:new Refusal('invalid')}
    }
    if(!result.next)return rows;
    after=result.next;
  }
  return 'limit';
}

export type UnderlayTile={z:number;x:number;y:number;size:number;transform:string};
/** Tiles covering view ∩ raster bounds. Each tile is an <image width=size height=size> whose local (i,j) is the
 * EPSG:3857 point (minx+i, maxy−j); transform maps it into the viewer's SVG (x, −y) drawing coordinates. */
export function planRasterUnderlay(placement:CadPlacement|null|undefined,view:{x:number;y:number;w:number;h:number},
  raster:{reference:SpatialReference;bounds:readonly number[];maxzoom:number},opts:{pixelWidth:number;maxTiles?:number}):{ok:true;z:number;tiles:UnderlayTile[]}|{ok:false;reason:'unsupported'|'outside'|'limit'}{
  const ref=raster?.reference,b=raster?.bounds;
  if(!placement||ref?.kind!=='raster-image'||!ref.capabilities.includes('render')||!Number.isInteger(raster.maxzoom)||raster.maxzoom<0)return {ok:false,reason:'unsupported'};
  if(!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||b[0]>=b[2]||b[1]>=b[3])return {ok:false,reason:'unsupported'};
  if(![view?.x,view?.y,view?.w,view?.h,opts?.pixelWidth].every(Number.isFinite)||!(view.w>0&&view.h>0&&opts.pixelWidth>0))return {ok:false,reason:'unsupported'};
  const maxTiles=opts.maxTiles??64,svg=(X:number,Y:number)=>{const [x,y]=displayToCad(placement,[X,Y]);return [x,-y]};
  try{
    const corners=[[view.x,view.y],[view.x+view.w,view.y],[view.x,view.y+view.h],[view.x+view.w,view.y+view.h]].map(([x,y])=>cadToDisplay(placement,[x,-y]));
    const xs=corners.map(c=>c[0]),ys=corners.map(c=>c[1]),clamp=(v:number)=>Math.min(WORLD,Math.max(-WORLD,v));
    const [rx0,ry0]=project([b[0],Math.max(b[1],-85.05112878)]),[rx1,ry1]=project([b[2],Math.min(b[3],85.05112878)]);
    const x0=Math.max(Math.min(...xs),clamp(rx0)),x1=Math.min(Math.max(...xs),clamp(rx1)),y0=Math.max(Math.min(...ys),clamp(ry0)),y1=Math.min(Math.max(...ys),clamp(ry1));
    if(!(x0<x1&&y0<y1))return {ok:false,reason:'outside'};
    const metresPerPixel=Math.hypot(corners[1][0]-corners[0][0],corners[1][1]-corners[0][1])/opts.pixelWidth;
    for(let z=Math.min(Math.max(Math.round(Math.log2(2*WORLD/(256*metresPerPixel))),0),Math.min(raster.maxzoom,20));z>=0;z--){
      const n=2**z,size=2*WORLD/n,cell=(v:number)=>Math.min(n-1,Math.max(0,v));
      const tx0=cell(Math.floor((x0+WORLD)/size)),tx1=cell(Math.ceil((x1+WORLD)/size)-1),ty0=cell(Math.floor((WORLD-y1)/size)),ty1=cell(Math.ceil((WORLD-y0)/size)-1);
      if((tx1-tx0+1)*(ty1-ty0+1)>maxTiles)continue;
      const tiles:UnderlayTile[]=[];
      for(let y=ty0;y<=ty1;y++)for(let x=tx0;x<=tx1;x++){
        const minx=x*size-WORLD,maxy=WORLD-y*size,[e,f]=svg(minx,maxy),[rx,ry]=svg(minx+size,maxy),[bx,by]=svg(minx,maxy-size);
        // Linear part from tile edges in doubles; the SVG only carries drawing-unit offsets, never raw 3857 values.
        tiles.push({z,x,y,size,transform:`matrix(${(rx-e)/size} ${(ry-f)/size} ${(bx-e)/size} ${(by-f)/size} ${e} ${f})`});
      }
      return {ok:true,z,tiles};
    }
  }catch{} // Points beyond the coordinate bound (e.g. a world tile in mm) cannot be drawn.
  return {ok:false,reason:'limit'};
}

export function georef(raw:string,units:string,native=false){
  const controls=raw.trim().split(/\r?\n/).map(line=>{
    const a=line.trim().split(/[;\s]+/).map(Number);
    if(native&&(a.length!==6||!a.every(valid)))throw Error('Cần 6 số trên mỗi dòng, gồm X Y bản vẽ, X Y VN-2000 và X Y bản đồ.');
    if(!native&&(a.length!==4||!a.every(valid)))throw Error('Mỗi dòng cần X, Y bản vẽ và X, Y EPSG:3857 cách nhau bằng khoảng trắng.');
    return [[a[0],a[1]],[a[2],a[3]],[a[4],a[5]]];
  });
  if(controls.length<3||controls.length>32)throw Error('Cần 3 đến 32 điểm khống chế.');
  return {units,crs_code:native?5899:3857,controls:controls.map(([p,q])=>[p,q]),tolerance_m:.1,max_scale_deviation:.01,
    ...(native?{web_controls:controls.map(([p,,web])=>[p,web])}:{})};
}
