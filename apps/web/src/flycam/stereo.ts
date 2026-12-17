import type { Computer } from './compute';
import { planes } from './sweep';
import type { Camera } from 'colmap-wasm';
export type Frame = { center: number[]; r: number[]; file: File; index: number };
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
// colour. Open addressing over typed arrays, 40 bytes a voxel; slot order is deterministic.
export class Voxels {
  size = 0;
  private cap = 1 << 16;
  private keys = new Int32Array(3 * this.cap);
  private sums = new Float32Array(6 * this.cap);
  private counts = new Uint32Array(this.cap);
  constructor(
    private edge: number,
    private origin: number[],
  ) {}
  private slot(ix: number, iy: number, iz: number) {
    const { keys, counts } = this,
      mask = this.cap - 1;
    let h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & mask;
    while (counts[h] && (keys[3 * h] !== ix || keys[3 * h + 1] !== iy || keys[3 * h + 2] !== iz))
      h = (h + 1) & mask;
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
    if (!this.counts[h]) {
      if (++this.size > 0.7 * this.cap) {
        this.grow();
        h = this.slot(ix, iy, iz);
      }
      this.keys[3 * h] = ix;
      this.keys[3 * h + 1] = iy;
      this.keys[3 * h + 2] = iz;
    }
    this.counts[h]++;
    const s = this.sums,
      k = 6 * h;
    s[k] += fx - ix;
    s[k + 1] += fy - iy;
    s[k + 2] += fz - iz;
    s[k + 3] += r;
    s[k + 4] += g;
    s[k + 5] += b;
  }
  private grow() {
    const { keys, sums, counts } = this;
    this.cap *= 2;
    this.keys = new Int32Array(3 * this.cap);
    this.sums = new Float32Array(6 * this.cap);
    this.counts = new Uint32Array(this.cap);
    for (let h = 0; h < counts.length; h++) {
      if (!counts[h]) continue;
      const to = this.slot(keys[3 * h], keys[3 * h + 1], keys[3 * h + 2]);
      this.keys.set(keys.subarray(3 * h, 3 * h + 3), 3 * to);
      this.sums.set(sums.subarray(6 * h, 6 * h + 6), 6 * to);
      this.counts[to] = counts[h];
    }
  }
  forEach(sink: PointSink) {
    const { keys, sums, counts, edge, origin } = this;
    for (let h = 0; h < counts.length; h++) {
      const n = counts[h];
      if (!n) continue;
      const k = 6 * h;
      sink(
        origin[0] + (keys[3 * h] + sums[k] / n) * edge,
        origin[1] + (keys[3 * h + 1] + sums[k + 1] / n) * edge,
        origin[2] + (keys[3 * h + 2] + sums[k + 2] / n) * edge,
        Math.round(sums[k + 3] / n),
        Math.round(sums[k + 4] / n),
        Math.round(sums[k + 5] / n),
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
    return ctx.getImageData(0, 0, cam.width, cam.height).data;
  } finally {
    image.close();
  }
}

function rectify(data: Uint8ClampedArray, v: Frame, cam: Camera, axes: number[][], w: number, h: number) {
  const transform = [0, 3, 6].flatMap((i) => axes.map((a) => dot(v.r.slice(i, i + 3), a)));
  const gray = new Uint8Array(w * h),
    color = new Uint32Array(w * h);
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
      const i = (Math.floor(py) * cam.width + Math.floor(px)) * 4,
        j = i + 4 * cam.width;
      const a = px - Math.floor(px),
        c = py - Math.floor(py);
      const lum = (k: number) => (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) / 256;
      gray[y * w + x] =
        1 +
        Math.round(
          ((lum(i) * (1 - a) + lum(i + 4) * a) * (1 - c) + (lum(j) * (1 - a) + lum(j + 4) * a) * c) * 0.995,
        );
      color[y * w + x] = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16);
    }
  // Census signature over a 5x5 patch. Zero intensity means outside the image.
  const packed = new Uint32Array(gray.length);
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x,
        m = gray[i];
      if (!m) continue;
      let code = 0,
        min = 255,
        max = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const a = gray[i + dy * w + dx];
          code = (code << 1) | Number(a < m);
          min = Math.min(min, a);
          max = Math.max(max, a);
        }
      // Omit the center comparison (always false) to fit 24 bits + gray.
      if (min > 0 && max - min >= 6) packed[i] = ((((code >>> 13) << 12) | (code & 4095)) << 8) | m;
    }
  return { packed, color };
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
  const L = rectify(first, a, cam, [X, Y, Z], w, h),
    R = rectify(second, b, cam, [X, Y, Z], w, h);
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
    const [cost, next, minus, plus, win, reverse] = planes(result, n);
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
