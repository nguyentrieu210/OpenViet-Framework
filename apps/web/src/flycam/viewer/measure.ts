// Measurements on the original DEM grid. Coordinates are level-0 pixels (x right, y down) where a
// cell (i, j) covers [i, i + 1) x [j, j + 1); `grid` holds a window of it starting at (x0, y0).
export type Grid = { z: Float32Array; width: number; height: number; x0: number; y0: number; gsd: number; noData?: number };
export type Base = 'min' | 'mean' | number;

const valid = (g: Grid, v: number) => v !== g.noData && !Number.isNaN(v);
/** Cell value, undefined outside the window or on NoData. */
function cell(g: Grid, x: number, y: number) {
  const i = Math.floor(x) - g.x0,
    j = Math.floor(y) - g.y0;
  if (i < 0 || j < 0 || i >= g.width || j >= g.height) return undefined;
  const v = g.z[j * g.width + i];
  return valid(g, v) ? v : undefined;
}
/** Bilinear height between cell centres; undefined when any neighbour is NoData. */
export function sample(g: Grid, x: number, y: number) {
  const u = x - 0.5,
    v = y - 0.5,
    i = Math.floor(u),
    j = Math.floor(v),
    fx = u - i,
    fy = v - j;
  const at = (a: number, b: number) => cell(g, Math.min(Math.max(a, g.x0), g.x0 + g.width - 1), Math.min(Math.max(b, g.y0), g.y0 + g.height - 1));
  const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
  if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined;
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** Samples every half cell along the polyline: distance from the start in metres, position and height. */
export function profile(g: Grid, line: number[][]) {
  const out: { d: number; x: number; y: number; z?: number }[] = [];
  let d = 0;
  for (let s = 0; s + 1 < line.length; s++) {
    const [x, y] = line[s],
      [u, v] = line[s + 1],
      len = Math.hypot(u - x, v - y),
      n = Math.max(1, Math.ceil(len * 2));
    for (let k = s ? 1 : 0; k <= n; k++) {
      const t = k / n,
        px = x + (u - x) * t,
        py = y + (v - y) * t;
      out.push({ d: d + len * t * g.gsd, x: px, y: py, z: sample(g, px, py) });
    }
    d += len * g.gsd;
  }
  return out;
}

/** Length along the surface; steps touching NoData count their flat length and are reported. */
export function surfaceLength(g: Grid, line: number[][]) {
  const p = profile(g, line);
  let length = 0,
    skipped = 0;
  for (let k = 1; k < p.length; k++) {
    const dd = p[k].d - p[k - 1].d,
      a = p[k - 1].z,
      b = p[k].z;
    if (a === undefined || b === undefined) skipped++;
    length += a === undefined || b === undefined ? dd : Math.hypot(dd, b - a);
  }
  return { length, skipped };
}

const inside = (poly: number[][], x: number, y: number) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

/**
 * Cut (above the base) and fill (below it) in cubic metres over the cells whose centre lies in the
 * polygon. The base is the lowest or mean height on the boundary (sampled every cell) or a given value.
 */
export function volume(g: Grid, poly: number[][], base: Base) {
  let level = typeof base === 'number' ? base : NaN;
  if (typeof base !== 'number') {
    const edge = profile(g, [...poly, poly[0]])
      .map((p) => cell(g, p.x, p.y))
      .filter((v): v is number => v !== undefined);
    if (!edge.length) throw Error('Biên vùng đo không có cao độ.');
    level = base === 'min' ? edge.reduce((a, b) => Math.min(a, b)) : edge.reduce((a, b) => a + b) / edge.length;
  }
  const xs = poly.map((p) => p[0]),
    ys = poly.map((p) => p[1]);
  const area = g.gsd * g.gsd;
  let cut = 0,
    fill = 0,
    cells = 0,
    skipped = 0;
  for (let y = Math.max(g.y0, Math.floor(Math.min(...ys))); y < Math.min(g.y0 + g.height, Math.ceil(Math.max(...ys))); y++)
    for (let x = Math.max(g.x0, Math.floor(Math.min(...xs))); x < Math.min(g.x0 + g.width, Math.ceil(Math.max(...xs))); x++) {
      if (!inside(poly, x + 0.5, y + 0.5)) continue;
      const v = cell(g, x, y);
      if (v === undefined) {
        skipped++;
        continue;
      }
      cells++;
      if (v > level) cut += (v - level) * area;
      else fill += (level - v) * area;
    }
  return { base: level, cut, fill, area: cells * area, cells, skipped };
}
