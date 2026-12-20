import type { Computer } from './compute';
import type { Camera } from 'colmap-wasm';
export type Frame = { lens?: Lens; center: number[]; r: number[]; file: File; index: number };
export type PointSink = (x: number, y: number, z: number, r: number, g: number, b: number) => void;
export const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
export const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (v: number[]) => {
  const length = Math.hypot(...v);
  return v.map((x) => x / length);
};

// SPEC 116 FR-1165: fuse the pairs' points to one per voxel with the mean position and
// colour. Rehash only 32-bit indices, in the original slot order so PLY bytes stay identical.
// Dense pages avoid reserving 40 bytes for each empty slot and copying all records on growth.
const RECORD = 10;
function voxelPage() {
  const keys = new Int32Array(RECORD * 65536);
  return { keys, counts: new Uint32Array(keys.buffer), sums: new Float32Array(keys.buffer) };
}
export class Voxels {
  size = 0;
  private slots = new Uint32Array(65536); // 0 empty, otherwise 1 + record index
  private pages: ReturnType<typeof voxelPage>[] = [];
  // Plain fields, not parameter properties: node --test strips types but does not transform them.
  private edge: number;
  private origin: number[];
  constructor(edge: number, origin: number[]) {
    this.edge = edge;
    this.origin = origin;
  }
  private slot(ix: number, iy: number, iz: number) {
    const mask = this.slots.length - 1;
    let h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & mask;
    while (this.slots[h]) {
      const id = this.slots[h] - 1,
        keys = this.pages[id >>> 16].keys,
        k = RECORD * (id & 65535);
      if (keys[k] === ix && keys[k + 1] === iy && keys[k + 2] === iz) break;
      h = (h + 1) & mask;
    }
    return h;
  }
  add(x: number, y: number, z: number, r: number, g: number, b: number) {
    const fx = (x - this.origin[0]) / this.edge,
      fy = (y - this.origin[1]) / this.edge,
      fz = (z - this.origin[2]) / this.edge;
    const ix = Math.floor(fx),
      iy = Math.floor(fy),
      iz = Math.floor(fz);
    let h = this.slot(ix, iy, iz);
    if (!this.slots[h]) {
      if (this.size + 1 > 0.7 * this.slots.length) {
        this.grow();
        h = this.slot(ix, iy, iz);
      }
      if (!(this.size & 65535)) this.pages.push(voxelPage());
      this.slots[h] = ++this.size;
    }
    const id = this.slots[h] - 1,
      k = RECORD * (id & 65535);
    const { keys, counts, sums: s } = this.pages[id >>> 16];
    if (!counts[k + 3]++) {
      keys[k] = ix;
      keys[k + 1] = iy;
      keys[k + 2] = iz;
    }
    s[k + 4] += fx - ix;
    s[k + 5] += fy - iy;
    s[k + 6] += fz - iz;
    s[k + 7] += r;
    s[k + 8] += g;
    s[k + 9] += b;
  }
  private grow() {
    const old = this.slots;
    this.slots = new Uint32Array(old.length * 2);
    for (const ref of old) {
      if (!ref) continue;
      const id = ref - 1,
        keys = this.pages[id >>> 16].keys,
        k = RECORD * (id & 65535);
      this.slots[this.slot(keys[k], keys[k + 1], keys[k + 2])] = ref;
    }
  }
  forEach(sink: PointSink) {
    const { edge, origin } = this;
    for (const ref of this.slots) {
      if (!ref) continue;
      const id = ref - 1,
        k = RECORD * (id & 65535);
      const { keys, counts, sums } = this.pages[id >>> 16];
      const n = counts[k + 3];
      sink(
        origin[0] + (keys[k] + sums[k + 4] / n) * edge,
        origin[1] + (keys[k + 1] + sums[k + 5] / n) * edge,
        origin[2] + (keys[k + 2] + sums[k + 6] / n) * edge,
        Math.round(sums[k + 7] / n),
        Math.round(sums[k + 8] / n),
        Math.round(sums[k + 9] / n),
      );
    }
  }
}

export async function pixels(view: Frame, cam: Camera) {
  const image = await createImageBitmap(view.file);
  try {
    const ctx = new OffscreenCanvas(cam.width, cam.height).getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, cam.width, cam.height);
    correct(ctx, view.lens);
    return ctx.getImageData(0, 0, cam.width, cam.height).data;
  } finally {
    image.close();
  }
}

// SPEC 116 FR-1165: in WASM when the computer has it (rectifyVector in sweep.ts, the same values).
// Here, the luminance plane once per photo instead of four times per sample, and the census patch's
// min and max in separable 5-wide passes. Same values: luminance is a multiple of 1/256 below 256,
// exact in float32.
export function rectify(
  data: Uint8ClampedArray,
  v: Frame,
  cam: Camera,
  axes: number[][],
  w: number,
  h: number,
  fast?: Pick<Computer, 'rectify'>,
) {
  const transform = [0, 3, 6].flatMap((i) => axes.map((a) => dot(v.r.slice(i, i + 3), a)));
  const done = fast?.rectify(data, transform, cam, w, h);
  if (done) return done;
  const gray = new Uint8Array(w * h),
    color = new Uint32Array(w * h),
    lum = new Float32Array(cam.width * cam.height);
  for (let p = 0, k = 0; p < lum.length; p++, k += 4)
    lum[p] = (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) / 256;
  const f = cam.focal,
    t = transform;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x + 0.5 - w / 2,
        b = y + 0.5 - h / 2,
        z = t[6] * u + t[7] * b + t[8] * f;
      if (z <= 0) continue;
      const px = ((t[0] * u + t[1] * b + t[2] * f) * f) / z + cam.cx - 0.5;
      const py = ((t[3] * u + t[4] * b + t[5] * f) * f) / z + cam.cy - 0.5;
      if (px < 0 || px >= cam.width - 1 || py < 0 || py >= cam.height - 1) continue;
      const p = Math.floor(py) * cam.width + Math.floor(px),
        q = p + cam.width,
        i = 4 * p;
      const a = px - Math.floor(px),
        c = py - Math.floor(py);
      gray[y * w + x] =
        1 +
        Math.round(((lum[p] * (1 - a) + lum[p + 1] * a) * (1 - c) + (lum[q] * (1 - a) + lum[q + 1] * a) * c) * 0.995);
      color[y * w + x] = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16);
    }
  return { packed: census(gray, w, h), color };
}
// Census signature over a 5x5 patch, as census() in tools/flycam/stereo.c.
function census(gray: Uint8Array, w: number, h: number) {
  // Min and max over each row's 5 neighbours, then over 5 rows: the 5x5 patch of the census.
  const low = new Uint8Array(gray.length),
    high = new Uint8Array(gray.length);
  for (let y = 0; y < h; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      let min = gray[i - 2],
        max = min;
      for (let k = i - 1; k <= i + 2; k++) {
        min = Math.min(min, gray[k]);
        max = Math.max(max, gray[k]);
      }
      low[i] = min;
      high[i] = max;
    }
  // Zero intensity means outside the image.
  const packed = new Uint32Array(gray.length);
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x,
        m = gray[i];
      if (!m) continue;
      let min = low[i - 2 * w],
        max = high[i - 2 * w];
      for (let k = i - w; k <= i + 2 * w; k += w) {
        min = Math.min(min, low[k]);
        max = Math.max(max, high[k]);
      }
      if (!(min > 0 && max - min >= 6)) continue;
      let code = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) code = (code << 1) | Number(gray[i + dy * w + dx] < m);
      // Omit the center comparison (always false) to fit 24 bits + gray.
      packed[i] = ((((code >>> 13) << 12) | (code & 4095)) << 8) | m;
    }
  return packed;
}
export async function stereo(
  computer: Computer,
  cam: Camera,
  a: Frame,
  b: Frame,
  first: Uint8ClampedArray,
  second: Uint8ClampedArray,
  points: number[][],
  strip: number,
  emit: PointSink,
) {
  const delta = sub(b.center, a.center),
    baseline = Math.hypot(...delta);
  if (!(baseline > 0)) return;
  const X = unit(delta),
    axis = a.r.slice(6).map((v, i) => v + b.r[6 + i]);
  if (Math.hypot(...cross(axis, X)) < 1) return;
  const Y = unit(cross(axis, X)),
    Z = cross(X, Y);
  const f = cam.focal;
  const depths = points
    .map((p) => dot(sub(p, a.center), Z))
    .filter((z) => z > 0)
    .sort((x, y) => x - y);
  if (depths.length < 10) return;
  const vertical = Math.abs(dot(X, a.r.slice(3, 6))) > Math.abs(dot(X, a.r));
  const w = vertical ? cam.height : cam.width,
    h = vertical ? cam.width : cam.height;
  const near = depths[Math.floor(0.01 * depths.length)],
    far = depths[Math.floor(0.99 * depths.length)];
  // Bound depth by sparse support, allowing for relief and two disparity pixels of uncertainty.
  const margin = Math.max((far - near) * 0.2, Math.min(far * 0.07, (2 * far * far) / (f * baseline)));
  const dMin = Math.max(1, Math.floor(((f * baseline) / far) * 0.94) - 3);
  const dMax = Math.min(w - 12, Math.ceil(((f * baseline) / near) * 1.06) + 3);
  if (dMin >= dMax || dMax - dMin > 0.65 * w) return;
  const L = rectify(first, a, cam, [X, Y, Z], w, h, computer),
    R = rectify(second, b, cam, [X, Y, Z], w, h, computer);
  const rows = Math.min(h, strip);
  for (let start = 4; start < h - 4; start += rows) {
    const end = Math.min(start + rows, h - 4),
      n = (end - start) * w;
    const tile = (image: Uint32Array) => image.subarray((start - 2) * w, (end + 2) * w);
    const result = await computer.run({
      left: tile(L.packed),
      right: tile(R.packed),
      w,
      h: end - start,
      lo: dMin,
      hi: dMax,
    });
    // Six planes of n values, as planes() in sweep.ts; no runtime import keeps this file testable in node.
    const [cost, next, minus, plus, win, reverse] = Array.from({ length: 6 }, (_, i) =>
      result.subarray(i * n, (i + 1) * n),
    );
    for (let y = start; y < end; y++)
      for (let x = 4; x < w - 4; x++) {
        const p = (y - start) * w + x,
          d = win[p],
          i = y * w + x;
        if (
          d <= dMin ||
          d >= dMax ||
          !L.packed[i] ||
          !R.packed[i - d] ||
          cost[p] > 235 ||
          next[p] - cost[p] < Math.max(5, cost[p] * 0.06) ||
          Math.abs(reverse[p - d] - d) > 1 ||
          plus[p] === 65535
        )
          continue;
        // Reject isolated disparities, allowing for the shorter neighborhood at strip edges.
        let neighbors = 0;
        for (let row = -w; row <= w; row += w) {
          if (p + row < 0 || p + row >= n) continue;
          for (let col = -1; col <= 1; col++) {
            const j = p + row + col;
            if (j !== p && cost[j] <= 235 && Math.abs(win[j] - d) <= 1) neighbors++;
          }
        }
        if (neighbors < (y === start || y === end - 1 ? 3 : 4)) continue;
        const subpixel = (minus[p] - plus[p]) / (2 * (minus[p] + plus[p] - 2 * cost[p]));
        const depth = (f * baseline) / (d + subpixel);
        if (!(depth >= near - margin && depth <= far + margin)) continue;
        const u = ((x + 0.5 - w / 2) * depth) / f,
          v = ((y + 0.5 - h / 2) * depth) / f;
        const color = L.color[i],
          c = a.center;
        emit(
          c[0] + u * X[0] + v * Y[0] + depth * Z[0],
          c[1] + u * X[1] + v * Y[1] + depth * Z[1],
          c[2] + u * X[2] + v * Y[2] + depth * Z[2],
          color & 255,
          (color >>> 8) & 255,
          (color >>> 16) & 255,
        );
      }
  }
}

// Brown coefficients and per-frame horizontal drift, in units of the longer side.
export type Lens = NonNullable<import('./project').Profile['lens']>;
export function warp(x: number, y: number, l: Lens) {
  const r = x * x + y * y,
    radial = 1 + r * (l.k1 + l.k2 * r);
  return [
    x * radial + 2 * l.p1 * x * y + l.p2 * (r + 2 * x * x) + l.skew * y,
    y * radial + l.p1 * (r + 2 * y * y) + 2 * l.p2 * x * y,
  ];
}
export function correct(ctx: OffscreenCanvasRenderingContext2D, l?: Lens) {
  if (!l || !Object.values(l).some(Boolean)) return;
  const { width: w, height: h } = ctx.canvas,
    side = Math.max(w, h);
  const src = ctx.getImageData(0, 0, w, h).data,
    dst = ctx.createImageData(w, h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [u, v] = warp((i + 0.5 - w / 2) / side, (j + 0.5 - h / 2) / side, l);
      const x = Math.max(0, Math.min(w - 1, u * side + w / 2 - 0.5)),
        y = Math.max(0, Math.min(h - 1, v * side + h / 2 - 0.5));
      const a = 4 * (Math.floor(y) * w + Math.floor(x)),
        b = x >= w - 1 ? a : a + 4,
        d = y >= h - 1 ? 0 : w * 4,
        dx = x % 1,
        dy = y % 1;
      const k = 4 * (j * w + i);
      for (let c = 0; c < 3; c++)
        dst.data[k + c] =
          (1 - dy) * ((1 - dx) * src[a + c] + dx * src[b + c]) + dy * ((1 - dx) * src[a + d + c] + dx * src[b + d + c]);
      dst.data[k + 3] = 255;
    }
  ctx.putImageData(dst, 0, 0);
}
