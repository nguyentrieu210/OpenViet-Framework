import type { GisGeometry } from './api';

export type XY = [number, number];
export type MapView = { center: XY; resolution: number };
export type MapSize = { width: number; height: number; footprint?: XY[] };
export type DrawKind = 'Point' | 'LineString' | 'Polygon';
export type Shape = { points: XY[]; lines: XY[][]; polygons: XY[][][] };
export type Draft = { kind: DrawKind; vertices: XY[] };

const radius = 6378137;
const rad = Math.PI / 180;
const extent = Math.PI * radius;
const maxLatitude = Math.atan(Math.sinh(Math.PI)) / rad;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function isPosition(value: unknown): value is XY {
  return Array.isArray(value) && value.length >= 2
    && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180
    && Number.isFinite(value[1]) && Math.abs(value[1]) <= maxLatitude;
}

// The editable model remains in longitude / latitude; projected metres are display-only.
export function project([lon, lat]: XY): XY {
  return [radius * rad * lon, radius * Math.asinh(Math.tan(rad * lat))];
}

export function unproject([x, y]: XY): XY {
  return [x / (radius * rad), Math.atan(Math.sinh(y / radius)) / rad];
}

const same = (a: XY, b: XY) => a[0] === b[0] && a[1] === b[1];
const line = (v: unknown): v is XY[] => Array.isArray(v) && v.length >= 2 && v.every(isPosition);
const polygon = (v: unknown): v is XY[][] => Array.isArray(v) && v.length > 0
  && v.every(r => line(r) && r.length >= 4 && same(r[0], r[r.length - 1]));

export function readShape(geometry: GisGeometry | null): Shape | null {
  const c = geometry?.coordinates;
  const shape: Shape = { points: [], lines: [], polygons: [] };
  switch (geometry?.type) {
    case 'Point': if (!isPosition(c)) return null; shape.points = [c]; break;
    case 'MultiPoint': if (!Array.isArray(c) || !c.length || !c.every(isPosition)) return null; shape.points = c; break;
    case 'LineString': if (!line(c)) return null; shape.lines = [c]; break;
    case 'MultiLineString': if (!Array.isArray(c) || !c.length || !c.every(line)) return null; shape.lines = c; break;
    case 'Polygon': if (!polygon(c)) return null; shape.polygons = [c]; break;
    case 'MultiPolygon': if (!Array.isArray(c) || !c.length || !c.every(polygon)) return null; shape.polygons = c; break;
    default: return null;
  }
  return shape;
}

export type LocalFeature = {
  id: string;
  sourceId?: string | number;
  geometry: GisGeometry | null;
  properties: Record<string, unknown>;
};

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

// Reserve a bounded number of SVG elements and vertices across all local layers.
// Preserve the source id separately: GeoJSON ids are optional and can collide.
export function readGeoJson(source: unknown, used = { parts: 0, vertices: 0 }) {
  function checkCrs(value: Record<string, unknown>) {
    const crs = value.crs;
    if (crs == null) return;
    const name = record(crs) && record(crs.properties) && crs.properties.name;
    if (typeof name !== 'string' || !/^(?:EPSG:4326|urn:ogc:def:crs:(?:EPSG::4326|OGC:1.3:CRS84))$/i.test(name))
      throw new Error('Chuyển dữ liệu sang WGS 84 (kinh độ, vĩ độ) trước khi mở.');
  }
  if (!record(source)) throw new Error('Tệp không phải GeoJSON.');
  checkCrs(source);
  const collection = source.type === 'FeatureCollection';
  const rows = collection ? source.features : [source];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Không có đối tượng GeoJSON.');
  let parts = 0, vertices = 0;
  const features = rows.map((row: unknown, index): LocalFeature => {
    if (!record(row) || (collection && row.type !== 'Feature'))
      throw new Error('Cấu trúc đối tượng GeoJSON không hợp lệ.');
    checkCrs(row);
    const feature = row.type === 'Feature';
    const properties = feature ? row.properties ?? {} : {};
    if (!record(properties)) throw new Error('Thuộc tính GeoJSON không hợp lệ.');
    const value = feature ? row.geometry : row;
    let geometry = null;
    if (value !== null) {
      if (!record(value) || typeof value.type !== 'string') throw new Error('Thiếu hình học GeoJSON.');
      checkCrs(value);
      geometry = { type: value.type, coordinates: value.coordinates };
      const shape = readShape(geometry);
      if (!shape) throw new Error('Đối tượng ' + (index + 1) + ' cần điểm, đường hoặc vùng WGS 84 trong phạm vi Web Mercator.');
      parts += shape.points.length + shape.lines.length + shape.polygons.length;
      vertices += shape.points.length;
      for (const line of shape.lines) vertices += line.length;
      for (const polygon of shape.polygons) for (const ring of polygon) vertices += ring.length;
    } else parts++;
    if (used.parts + parts > 5000 || used.vertices + vertices > 100000)
      throw new Error('Bản đồ cục bộ hỗ trợ tổng cộng 5.000 phần hình học và 100.000 đỉnh. Hãy đóng bớt lớp hoặc chia nhỏ dữ liệu.');
    const sourceId = feature && (typeof row.id === 'string' || typeof row.id === 'number') ? row.id : undefined;
    return { id: String(index + 1), sourceId, geometry, properties };
  });
  return { features, parts, vertices };
}

export function editableDraft(geometry: GisGeometry | null): Draft | null {
  const shape = readShape(geometry);
  if (!shape || !geometry) return null;
  const kind = geometry.type;
  if (kind !== 'Point' && kind !== 'LineString' && kind !== 'Polygon') return null;
  if (kind === 'Polygon' && shape.polygons[0].length !== 1) return null;
  const vertices = kind === 'Point' ? shape.points :
    kind === 'LineString' ? shape.lines[0] : shape.polygons[0][0];
  // Refuse edits that would flatten Z/M values or drop interior rings.
  if (vertices.some(p => p.length !== 2)) return null;
  return { kind, vertices: kind === 'Polygon' ? vertices.slice(0, -1) : vertices.slice() };
}

export function finishDraft({ kind, vertices }: Draft): GisGeometry | null {
  if (!vertices.length || !vertices.every(isPosition)) return null;
  if (kind === 'Point') return vertices.length === 1 ? { type: kind, coordinates: vertices[0] } : null;
  if (vertices.length < 2 || vertices.some((p, i) => i > 0 && same(p, vertices[i - 1]))) return null;
  if (kind === 'LineString') return { type: kind, coordinates: vertices };
  const open = same(vertices[0], vertices[vertices.length - 1]) ? vertices.slice(0, -1) : vertices;
  if (open.length < 3) return null;
  const [x, y] = open[0];
  const twiceArea = open.reduce((sum, [a, b], i) => {
    const [c, d] = open[(i + 1) % open.length];
    return sum + (a - x) * (d - y) - (b - y) * (c - x);
  }, 0);
  return twiceArea === 0 ? null : { type: kind, coordinates: [[...open, open[0]]] };
}

export function fitShapes(shapes: Shape[], { width, height }: MapSize, bearing = 0): MapView {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  function include(p: XY) {
    const [x, y] = project(p);
    left = Math.min(left, x);
    right = Math.max(right, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
  }
  for (const shape of shapes) {
    shape.points.forEach(include);
    shape.lines.forEach(path => path.forEach(include));
    shape.polygons.forEach(rings => rings.forEach(path => path.forEach(include)));
  }
  if (!Number.isFinite(left)) {
    return { center: project([107, 16]), resolution: 2_000_000 / Math.max(100, height) };
  }
  const c = Math.abs(Math.cos(bearing * rad)), s = Math.abs(Math.sin(bearing * rad));
  const dx = ((right - left)*c + (top - bottom)*s) / Math.max(1, width * 0.72);
  const dy = ((top - bottom)*c + (right - left)*s) / Math.max(1, height * 0.67);
  return {
    center: [(left + right) / 2, (bottom + top) / 2],
    resolution: clamp(Math.max(dx, dy) || 1, 0.005, 500_000),
  };
}

export function toScreen(position: XY, view: MapView, size: MapSize): XY {
  const [x, y] = project(position);
  return [size.width / 2 + (x - view.center[0]) / view.resolution,
    size.height / 2 - (y - view.center[1]) / view.resolution];
}

export function fromScreen([x, y]: XY, view: MapView, size: MapSize): XY {
  return unproject([view.center[0] + (x - size.width / 2) * view.resolution,
    view.center[1] - (y - size.height / 2) * view.resolution]);
}

function bounded([x, y]: XY): XY {
  return [clamp(x, -extent, extent), clamp(y, -extent, extent)];
}

export function pan(view: MapView, dx: number, dy: number): MapView {
  return { ...view, center: bounded([view.center[0] - dx * view.resolution, view.center[1] + dy * view.resolution]) };
}

export function zoomAt(view: MapView, size: MapSize, [x, y]: XY, factor: number): MapView {
  const resolution = clamp(view.resolution * factor, 0.005, 500_000);
  const delta = view.resolution - resolution;
  return { resolution, center: bounded([view.center[0] + (x - size.width / 2) * delta,
    view.center[1] - (y - size.height / 2) * delta]) };
}

export function niceStep(value: number) {
  const base = Math.pow(10, Math.floor(Math.log10(value)));
  const ratio = value / base;
  return base * (ratio >= 5 ? 5 : ratio >= 2 ? 2 : 1);
}

export function scaleBar(view: MapView) {
  const latitude = unproject(view.center)[1] * rad;
  const metresPerPixel = view.resolution * Math.cos(latitude);
  const metres = niceStep(96 * metresPerPixel);
  const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });
  return {
    pixels: metres / metresPerPixel,
    text: metres >= 1000 ? format.format(metres / 1000) + ' km' : format.format(metres) + ' m',
  };
}

// Bearing is the clockwise heading of the top of the viewport from north.
// To query the unrotated Mercator plane, turn screen pixels back by +bearing.
export function turn([x,y]: XY, degrees: number, [cx,cy]: XY = [0,0]): XY {
  if (!degrees) return [x,y];
  const s=Math.sin(degrees*rad), c=Math.cos(degrees*rad);
  return [cx+(x-cx)*c-(y-cy)*s, cy+(x-cx)*s+(y-cy)*c];
}

export function heading(value: number) {
  return Number.isFinite(value) ? ((Math.round(value*10)%3600 + 5400)%3600 - 1800)/10 : 0;
}

export function zoomWindow(start:XY, end:XY, view:MapView, size:MapSize, bearing:number) {
  const w = Math.abs(start[0]-end[0]), h = Math.abs(start[1]-end[1]);
  if (w < 4 || h < 4) return view;
  const [dx,dy] = turn([(size.width-start[0]-end[0])/2, (size.height-start[1]-end[1])/2],bearing);
  return {...pan(view,dx,dy), resolution:clamp(view.resolution*Math.max(w/size.width,h/size.height),0.005,500_000)};
}

// MapLibre Mercator uses a vertical FOV of 2 atan(1/3). Keep the SVG tools,
// image plane and hit tests on the same camera as the WebGL surface.
export function clampPitch(angle:number){
  return Number.isFinite(angle)?clamp(Math.round(angle*10)/10,0,60):0;
}
export function mapPlane({width,height}:MapSize,bearing:number,pitch:number){
  const center:XY=[width/2,height/2];
  const distance=Math.max(1,height*1.5);
  const sin=Math.sin(pitch*rad),cos=Math.cos(pitch*rad);
  function screen(pixel:XY):XY{
    const [x,y]=turn(pixel,-bearing,center);
    if(!pitch)return [x,y];
    const scale=1/Math.max(.001,1-(y-center[1])*sin/distance);
    return [center[0]+(x-center[0])*scale,center[1]+(y-center[1])*cos*scale];
  }
  function ground([x,y]:XY):XY{
    const scale=1/Math.max(.001,cos+(y-center[1])*sin/distance);
    return turn([center[0]+(x-center[0])*cos*scale,center[1]+(y-center[1])*scale],bearing,center);
  }
  const c=Math.abs(Math.cos(bearing*rad)),s=Math.abs(Math.sin(bearing*rad));
  const far=1/(cos-sin/3);
  const w=width*cos*far,h=height*far;
  // The SVG viewport clips *after* the inner map rotation and before CSS pitch.
  // The source extent is in north-up pixels, while the clip plane faces the viewer.
  const frame={width:w,height:h};
  const cover:MapSize={width:w*c+h*s,height:h*c+w*s};
  if(pitch||bearing){
    const corners:XY[]=[[0,0],[width,0],[width,height],[0,height]];
    cover.footprint=corners.map(point=>{
      const [x,y]=ground(point);
      return [x+(cover.width-width)/2,y+(cover.height-height)/2];
    });
  }
  return {screen,ground,cover,frame,distance};
}

// One synchronous kernel per map realm. No buffer views escape a call.
type Fast={memory:WebAssembly.Memory;base():number;edit(n:number,i:number,op:number,x:number,y:number):number;
 finish(n:number,k:number):number;transform(n:number,x:number,y:number,angle:number):void;
 t:(...args:number[])=>number;sq:(...args:number[])=>number;mid:(a:number,b:number)=>number;
 ratio:(...args:number[])=>number;offset:(x:number,y:number,l:number)=>number;
 inverse:(...args:number[])=>void;along:(...args:number[])=>void};
export let fast:Fast|undefined;
export function installFast(k:Fast){fast=k}
export function fastPair(k:Fast):XY{
 const a=new Float64Array(k.memory.buffer,k.base(),2);return [a[0],a[1]]
}
function writePath(k:Fast,p:XY[]){
 const a=new Float64Array(k.memory.buffer,k.base(),p.length*2);
 for(let i=0;i<p.length;i++){a[2*i]=p[i][0];a[2*i+1]=p[i][1]}
}
function readPath(k:Fast,n:number):XY[]{
 const a=new Float64Array(k.memory.buffer,k.base(),n*2),out:XY[]=[];
 for(let i=0;i<n;i++)out.push([a[2*i],a[2*i+1]]);
 return out
}
// Immutable reference array for React. The persistent store consumes only the changed tuple.
export const edits=new WeakMap<XY[],{op:number;i:number;p:XY}>();
export function changePath(path:XY[],i=0,op=0,p:XY=[0,0]):XY[]{
 const next=path.slice();
 if(op===2)next[i]=p;
 else if(op===3)next.splice(i,1);
 else if(op===1)next.splice(i,0,p);
 if(op)edits.set(next,{op,i,p});
 return next
}
export function transformPath(path:XY[],x:number,y:number,angle:number){
 if(!fast||!path.length||path.length>65536||![x,y,angle].every(Number.isFinite))return;
 writePath(fast,path.map(project));fast.transform(path.length,x,y,angle);
 const result=readPath(fast,path.length).map(unproject);
 if(result.every(isPosition))return result
}
export function finishLocal(kind:DrawKind,p:XY[],fallback:(k:DrawKind,v:XY[])=>GisGeometry|null):GisGeometry|null{
 if(!fast||p.length>65536)return fallback(kind,p);
 writePath(fast,p);
 const n=fast.finish(p.length,kind==='Point'?1:kind==='LineString'?2:3);
 if(!n)return null;
 const result=kind==='Polygon'? (n===p.length?p:[...p,p[0]]):p;
 return {type:kind,coordinates:kind==='Point'?result[0]:kind==='Polygon'?[result]:result}
}
