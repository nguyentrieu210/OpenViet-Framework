import type { GisGeometry } from './api';

export type XY = [number, number];
export type MapView = { center: XY; resolution: number };
export type MapSize = { width: number; height: number };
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

export function fitShapes(shapes: Shape[], { width, height }: MapSize): MapView {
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
  const dx = (right - left) / Math.max(1, width * 0.72);
  const dy = (top - bottom) / Math.max(1, height * 0.67);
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
