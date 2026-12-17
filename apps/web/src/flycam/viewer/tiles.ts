// Shared by RasterView and tiles.worker: pyramid geometry, colour ramps and hillshade.
export const TILE = 256;
export type Size = { width: number; height: number };
/** View: level-0 pixel at the canvas origin and canvas pixels per level-0 pixel. */
export type View = { x: number; y: number; scale: number };
export type Style = { ramp: string; shade: boolean; range: [number, number] };
export type Info = { levels: Size[]; float: boolean; noData?: number; range?: [number, number]; source: string };

/** Halving pyramid down to one tile, for sources without their own overviews. */
export function halvings(width: number, height: number) {
  const out = [{ width, height }];
  while (Math.max(width, height) > TILE) out.push({ width: (width = Math.ceil(width / 2)), height: (height = Math.ceil(height / 2)) });
  return out;
}
/** Coarsest level whose pixels are still no larger than a canvas pixel. */
export function levelFor(scale: number, levels: Size[]) {
  let l = 0;
  while (l + 1 < levels.length && levels[0].width / levels[l + 1].width <= 1 / scale) l++;
  return l;
}
/** Tile keys "level/x/y" covering a canvas of w x h pixels. */
export function visibleTiles(view: View, w: number, h: number, levels: Size[], level: number) {
  const { width, height } = levels[level],
    fx = levels[0].width / width,
    fy = levels[0].height / height;
  const span = (from: number, size: number, f: number, max: number) => [
    Math.max(0, Math.floor(from / f / TILE)),
    Math.min(Math.ceil(max / TILE) - 1, Math.floor((from + size / view.scale) / f / TILE)),
  ];
  const [x0, x1] = span(view.x, w, fx, width),
    [y0, y1] = span(view.y, h, fy, height);
  const keys: string[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) keys.push(level + '/' + x + '/' + y);
  return keys;
}
/** Level-0 pixel rectangle of a tile key. */
export function tileRect(key: string, levels: Size[]) {
  const [l, tx, ty] = key.split('/').map(Number);
  const { width, height } = levels[l],
    fx = levels[0].width / width,
    fy = levels[0].height / height;
  const w = Math.min(TILE, width - tx * TILE),
    h = Math.min(TILE, height - ty * TILE);
  return { level: l, tx, ty, w, h, x: tx * TILE * fx, y: ty * TILE * fy, width: w * fx, height: h * fy };
}
/**
 * Keys to drop, oldest first, until `bytes` fits `cap`. Keys in `keep` (on screen or drawn under a
 * missing tile) stay even past the cap: dropping one would ask for it again and never settle.
 */
export function evict(sizes: Iterable<[string, number]>, bytes: number, cap: number, keep: Set<string>) {
  const out: string[] = [];
  for (const [k, n] of sizes) {
    if (bytes <= cap) break;
    if (keep.has(k)) continue;
    out.push(k);
    bytes -= n;
  }
  return out;
}
/** View that shows the whole raster centred in a canvas of w x h. */
export function fit({ width, height }: Size, w: number, h: number): View {
  const scale = Math.min(w / width, h / height);
  return { scale, x: -(w / scale - width) / 2, y: -(h / scale - height) / 2 };
}
/** Zoom by `factor` keeping the level-0 point under canvas pixel (cx, cy) in place. */
export function zoomAt(v: View, factor: number, cx: number, cy: number, min: number, max: number): View {
  const scale = Math.min(max, Math.max(min, v.scale * factor));
  return { scale, x: v.x + cx / v.scale - cx / scale, y: v.y + cy / v.scale - cy / scale };
}

export const RAMPS: Record<string, number[][]> = {
  'Địa hình': [
    [25, 104, 160],
    [235, 209, 66],
  ],
  Viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  'Nhiệt': [
    [49, 54, 149],
    [116, 173, 209],
    [255, 255, 191],
    [244, 109, 67],
    [165, 0, 38],
  ],
  'Xám': [
    [20, 20, 20],
    [240, 240, 240],
  ],
};
export const rampCss = (name: string) =>
  'linear-gradient(to right,' + RAMPS[name].map((c) => `rgb(${c.join(',')})`).join(',') + ')';

const SIN_ALT = Math.sin(Math.PI / 4);
// Light from azimuth 315 degrees (north-west), altitude 45 degrees; x east, y north, z up.
const LIGHT = [-Math.SQRT1_2 * SIN_ALT, Math.SQRT1_2 * SIN_ALT, SIN_ALT];

/**
 * RGBA for a float tile read with a one-pixel margin (mw x mh values, tile at offset ox, oy).
 * NoData and NaN are transparent. Hillshade uses Horn's 3x3 gradient with `cell` metres per pixel.
 */
export function colorize(z: Float32Array, mw: number, mh: number, ox: number, oy: number, w: number, h: number, style: Style, cell: number, noData?: number) {
  const out = new Uint8ClampedArray(w * h * 4),
    ramp = RAMPS[style.ramp] ?? RAMPS['Địa hình'],
    [lo, hi] = style.range,
    span = hi > lo ? hi - lo : 1,
    stops = ramp.length - 1;
  const at = (x: number, y: number, c: number) => {
    const v = z[Math.min(mh - 1, Math.max(0, y)) * mw + Math.min(mw - 1, Math.max(0, x))];
    return v === noData || Number.isNaN(v) ? c : v;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = z[(y + oy) * mw + x + ox];
      if (v === noData || Number.isNaN(v)) continue;
      const t = Math.min(1, Math.max(0, (v - lo) / span)) * stops,
        i = Math.min(stops - 1, Math.floor(t)),
        f = t - i;
      let light = 1;
      if (style.shade) {
        const X = x + ox,
          Y = y + oy;
        // Separate consts, not a destructured array: no allocation per pixel.
        const a = at(X - 1, Y - 1, v),
          b = at(X, Y - 1, v),
          c = at(X + 1, Y - 1, v),
          d = at(X - 1, Y, v),
          ff = at(X + 1, Y, v),
          g = at(X - 1, Y + 1, v),
          hh = at(X, Y + 1, v),
          ii = at(X + 1, Y + 1, v);
        const dx = (c + 2 * ff + ii - (a + 2 * d + g)) / (8 * cell),
          dy = (a + 2 * b + c - (g + 2 * hh + ii)) / (8 * cell);
        const shade = Math.max(0, (-dx * LIGHT[0] - dy * LIGHT[1] + LIGHT[2]) / Math.hypot(dx, dy, 1));
        light = 0.35 + (0.65 * shade) / SIN_ALT;
      }
      const o = 4 * (y * w + x),
        p = ramp[i],
        q = ramp[i + 1];
      out[o] = (p[0] + f * (q[0] - p[0])) * light;
      out[o + 1] = (p[1] + f * (q[1] - p[1])) * light;
      out[o + 2] = (p[2] + f * (q[2] - p[2])) * light;
      out[o + 3] = 255;
    }
  return out;
}

/** Halve a float grid (mean of valid values) or an RGBA grid (mean of each channel). */
export function halve(src: Float32Array | Uint8ClampedArray, width: number, height: number, bands: number, noData?: number) {
  const w = Math.ceil(width / 2),
    h = Math.ceil(height / 2),
    out = bands === 1 ? new Float32Array(w * h) : new Uint8ClampedArray(w * h * bands);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let k = 0; k < bands; k++) {
        let sum = 0,
          n = 0;
        for (let dy = 0; dy < 2; dy++)
          for (let dx = 0; dx < 2; dx++) {
            const X = 2 * x + dx,
              Y = 2 * y + dy;
            if (X >= width || Y >= height) continue;
            const v = src[(Y * width + X) * bands + k];
            if (bands === 1 && (v === noData || Number.isNaN(v))) continue;
            sum += v;
            n++;
          }
        out[(y * w + x) * bands + k] = n ? sum / n : (noData ?? NaN);
      }
  return { data: out, width: w, height: h };
}
