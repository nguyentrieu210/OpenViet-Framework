import type { XY } from './mapGeometry';

const radians = Math.PI / 180;
const radius = 6371008.8; // Mean Earth radius in metres. Do not measure projected Web Mercator pixels.
type Vector = [number, number, number];
function unit([lon, lat]: XY): Vector {
  const c = Math.cos(lat * radians);
  return [c * Math.cos(lon * radians), c * Math.sin(lon * radians), Math.sin(lat * radians)];
}
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const difference = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// Signed spherical excess of a triangle. Subtract the anchor before the cross
// product to keep small parcels precise. Reversed edges cancel in a concave ring.
function excess(a: Vector, b: Vector, c: Vector) {
  const [x, y, z] = difference(b, a);
  const [u, v, w] = difference(c, a);
  const determinant = dot(a, [y*w - z*v, z*u - x*w, x*v - y*u]);
  return 2 * Math.atan2(determinant, 1 + dot(a,b) + dot(b,c) + dot(c,a));
}

export function measurePath(vertices: XY[], closed: boolean) {
  const points = vertices.map(unit);
  let total = 0, angle = 0;
  const ring = closed && points.length >= 3;
  for (let i = 1; i < points.length + Number(ring); i++) {
    const a = points[i - 1], b = points[i % points.length];
    const chord = Math.hypot(...difference(a,b));
    total += 2 * Math.asin(Math.min(1, chord / 2));
    if (ring && i > 1 && i < points.length) angle += excess(points[0], a, b);
  }
  const solidAngle = Math.abs(angle) % (4 * Math.PI);
  return {
    metres: total * radius,
    squareMetres: Math.min(solidAngle, 4 * Math.PI - solidAngle) * radius ** 2,
  };
}

const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
export function distanceText(m: number) {
  return m >= 1000 ? format.format(m / 1000) + ' km' : format.format(m) + ' m';
}
export function areaText(m2: number) {
  if (m2 >= 1e6) return format.format(m2 / 1e6) + ' km²';
  if (m2 >= 1e4) return format.format(m2 / 1e4) + ' ha';
  return format.format(m2) + ' m²';
}
