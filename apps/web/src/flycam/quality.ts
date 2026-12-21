import type { Camera } from 'colmap-wasm';
import type { Result } from './results';

export type Quality = {
  detailed?: boolean;
  precision?: boolean;
  edits?: { east: number; north: number; radius: number; polygon?: [number, number][]; index: number }[];
  dense: 0 | 640 | 1800 | 3200 | 8192;
  dem: 1 | 2 | 4;
  // SPEC 118 FR-1181: Ortho cell = the photos' native cell × this. 0 (before SPEC 118) reads as 1.
  ortho: 0 | 1 | 2 | 4;
};
export const original: Quality = { dense: 0, dem: 1, ortho: 1 };
export const standard: Quality = { dense: 1800, dem: 1, ortho: 1 };

export function validQuality(q: Quality) {
  return (
    !!q &&
    (q.precision === undefined || typeof q.precision === 'boolean') &&
    (q.detailed === undefined || typeof q.detailed === 'boolean') &&
    (!q.edits ||
      (Array.isArray(q.edits) &&
        q.edits.length <= 100 &&
        q.edits.every(
          (e) =>
            e &&
            Number.isFinite(e.east) &&
            Number.isFinite(e.north) &&
            (e.polygon === undefined ||
              (Array.isArray(e.polygon) &&
                e.polygon.length >= 3 &&
                e.polygon.length <= 512 &&
                e.polygon.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))) &&
            e.radius > 0 &&
            e.radius <= 100 &&
            Number.isInteger(e.index) &&
            e.index >= 0,
        ))) &&
    [0, 640, 1800, 3200, 8192].includes(q.dense) &&
    [1, 2, 4].includes(q.dem) &&
    [0, 1, 2, 4].includes(q.ortho)
  );
}

export function changedParts(before: Quality, after: Quality) {
  if (before.dense !== after.dense) return ['pair:', 'dense', 'ortho:', 'result'];
  if (before.dem !== after.dem) return ['ortho:', 'result'];
  // Keep the unmodified DEM available while recomputing the projection.
  if (
    before.precision !== after.precision ||
    !!before.detailed !== !!after.detailed ||
    before.ortho !== after.ortho ||
    JSON.stringify(before.edits) !== JSON.stringify(after.edits)
  )
    return ['ortho:'];
  return [];
}

export function cameraFor(cam: Camera, side: number, originalSide?: number): Camera {
  if (!side) return cam;
  const edge = Math.max(cam.width, cam.height);
  const ratio = Math.min(side, originalSide ?? edge) / edge;
  if (ratio === 1) return cam;
  return {
    ...cam,
    width: Math.round(cam.width * ratio),
    height: Math.round(cam.height * ratio),
    cx: cam.cx * ratio,
    cy: cam.cy * ratio,
    focal: cam.focal * ratio,
  };
}

// Pixel coordinates refer to edges. Clamp at the outermost sample centres.
export function sampleColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  u: number,
  v: number,
  out: Uint8ClampedArray,
  offset: number,
) {
  const x = Math.min(width - 1, Math.max(0, u - 0.5));
  const y = Math.min(height - 1, Math.max(0, v - 0.5));
  const left = Math.floor(x),
    top = Math.floor(y);
  const dx = x - left,
    dy = y - top;
  const a = (top * width + left) * 4;
  const b = left + 1 < width ? a + 4 : a;
  const row = top + 1 < height ? width * 4 : 0;
  for (let c = 0; c < 3; c++) {
    const first = data[a + c] * (1 - dx) + data[b + c] * dx;
    const second = data[a + row + c] * (1 - dx) + data[b + row + c] * dx;
    out[offset + c] = first * (1 - dy) + second * dy;
  }
}

// SPEC 118 FR-1183: bilinear height at (x, y) in cells, edges as in sampleColor; NoData beside NoData.
export function heightAt(z: Float32Array, width: number, height: number, x: number, y: number) {
  const fx = Math.min(width - 1, Math.max(0, x - 0.5)),
    fy = Math.min(height - 1, Math.max(0, y - 0.5));
  const left = Math.floor(fx),
    top = Math.floor(fy),
    dx = fx - left,
    dy = fy - top;
  const a = top * width + left,
    b = left + 1 < width ? a + 1 : a,
    row = top + 1 < height ? width : 0;
  const z00 = z[a],
    z01 = z[b],
    z10 = z[a + row],
    z11 = z[b + row];
  if (z00 === -9999 || z01 === -9999 || z10 === -9999 || z11 === -9999) return -9999;
  return (z00 * (1 - dx) + z01 * dx) * (1 - dy) + (z10 * (1 - dx) + z11 * dx) * dy;
}

// SPEC 118 FR-1184: depth maps have one value per DEPTH_STEP × DEPTH_STEP photo pixels; a point is hidden
// when its depth passes the map's by more than 2% + 0.1 m (research.md).
export const DEPTH_STEP = 8;
export const hidden = (depth: number, map: number) => depth > map * 1.02 + 0.1;

/**
 * SPEC 118 FR-1184: the nearest depth of the projection surface `z` (cells of `gsd` m from `left`, `top`)
 * a camera sees, per DEPTH_STEP photo pixels; Infinity where it sees none. Each quad of four valid cell
 * centres from `box` [x0, x1, y0, y1] fills the pixels its corners span with its nearest corner, then each
 * pixel takes the farthest of its 3 × 3.
 */
export function depthMap(
  z: Float32Array,
  width: number,
  gsd: number,
  left: number,
  top: number,
  box: number[],
  r: number[],
  center: number[],
  cam: Camera,
) {
  const height = z.length / width,
    w = Math.ceil(cam.width / DEPTH_STEP),
    h = Math.ceil(cam.height / DEPTH_STEP),
    depth = new Float32Array(w * h).fill(Infinity);
  const x0 = Math.max(0, box[0]),
    x1 = Math.min(width, box[1] + 1),
    y0 = Math.max(0, box[2]),
    y1 = Math.min(height, box[3] + 1),
    n = Math.max(0, x1 - x0);
  const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = r,
    [cx, cy, cz] = center,
    f = cam.focal / DEPTH_STEP,
    u0 = cam.cx / DEPTH_STEP,
    v0 = cam.cy / DEPTH_STEP;
  // Map pixel and depth of each cell centre of the row above and of this row; depth -1 for none.
  let [pu, pv, pd, qu, qv, qd] = Array.from({ length: 6 }, () => new Float64Array(n));
  for (let y = y0; y < y1; y++) {
    const dy = top - (y + 0.5) * gsd - cy;
    for (let k = 0; k < n; k++) {
      const e = z[y * width + x0 + k];
      const dx = left + (x0 + k + 0.5) * gsd - cx,
        dz = e - cz;
      const d = e === -9999 ? -1 : dx * r20 + dy * r21 + dz * r22;
      qd[k] = d;
      if (d <= 0) continue;
      qu[k] = u0 + ((dx * r00 + dy * r01 + dz * r02) * f) / d;
      qv[k] = v0 + ((dx * r10 + dy * r11 + dz * r12) * f) / d;
    }
    if (y > y0)
      for (let k = 0; k + 1 < n; k++) {
        if (!(pd[k] > 0 && pd[k + 1] > 0 && qd[k] > 0 && qd[k + 1] > 0)) continue;
        const a = Math.max(0, Math.floor(Math.min(pu[k], pu[k + 1], qu[k], qu[k + 1]))),
          b = Math.min(w - 1, Math.floor(Math.max(pu[k], pu[k + 1], qu[k], qu[k + 1]))),
          c = Math.max(0, Math.floor(Math.min(pv[k], pv[k + 1], qv[k], qv[k + 1]))),
          e = Math.min(h - 1, Math.floor(Math.max(pv[k], pv[k + 1], qv[k], qv[k + 1]))),
          near = Math.min(pd[k], pd[k + 1], qd[k], qd[k + 1]);
        for (let v = c; v <= e; v++) for (let u = a; u <= b; u++) if (near < depth[v * w + u]) depth[v * w + u] = near;
      }
    [pu, pv, pd, qu, qv, qd] = [qu, qv, qd, pu, pv, pd];
  }
  // Each pixel keeps the farthest of its 3 × 3: a slope steeper than a pixel does not hide itself (research.md).
  // The price: an occluder loses one map pixel at its outline, and one at most 2 pixels wide hides nothing.
  const far = new Float32Array(depth.length);
  for (let v = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      let m = 0;
      for (let b = Math.max(0, v - 1); b <= Math.min(h - 1, v + 1); b++)
        for (let a = Math.max(0, u - 1); a <= Math.min(w - 1, u + 1); a++) m = Math.max(m, depth[b * w + a]);
      far[v * w + u] = m;
    }
  return far;
}

// SPEC 118 FR-1185: how well a photo sees a point: cos of its ray from the vertical × (1 − distance from
// the image centre / half diagonal). dx, dy, dz: point − camera centre; (u, v) its pixel in the frame.
export function projectionScore(change: number) {
  if (change >= 1 || !Number.isFinite(change)) return 0;
  const excess = Math.max(0, Math.abs(change) - 0.12);
  return 1 / (1 + 9 * excess * excess);
}
export function viewScore(dx: number, dy: number, dz: number, u: number, v: number, width: number, height: number) {
  const a = u - width / 2,
    b = v - height / 2;
  return (
    Math.max(0, -dz / Math.sqrt(dx * dx + dy * dy + dz * dz)) *
    Math.max(0, 1 - Math.sqrt((4 * (a * a + b * b)) / (width * width + height * height)))
  );
}

/**
 * SPEC 118 FR-1185: the photo each block of `block` × `block` Ortho cells takes its colour from, as camera
 * order + 1 (0: none), by rows of ceil(ortho width / block). A photo scores viewScore at the block centre on
 * the surface, 0 when hidden there (FR-1184) or outside its frame; the best wins, the first in camera order on
 * a tie. A block no photo sees takes the best-scoring photo that frames it, hidden or not, and keeps it (FR-1184,
 * owner 19/12/2026). Four passes then give each seen block the most common label of its 3 × 3 (the first in
 * camera order on a tie) when that photo scores at least 0.9 × the block's best, so regions stay whole. A pure
 * function of the surface and the cameras: resumed tiles cannot change it. `views[i].box` in Ortho cells, `.dem`
 * in surface cells.
 */
export function orthoLabels(
  z: Float32Array,
  width: number,
  gsd: number,
  left: number,
  top: number,
  ortho: { width: number; height: number; gsd: number },
  block: number,
  views: { r: number[]; center: number[]; box: number[]; dem: number[] }[],
  cam: Camera,
  cut = true,
  field?: import('./precision').Field,
  guard = false,
) {
  const columns = Math.ceil(ortho.width / block),
    rows = Math.ceil(ortho.height / block),
    k = ortho.gsd / gsd;
  // Surface height at each block centre.
  const heights = new Float32Array(columns * rows);
  for (let by = 0; by < rows; by++)
    for (let bx = 0; bx < columns; bx++)
      heights[by * columns + bx] = heightAt(z, width, z.length / width, (bx + 0.5) * block * k, (by + 0.5) * block * k);
  const best = new Float32Array(columns * rows),
    covered = new Float32Array(columns * rows),
    labels = new Uint16Array(columns * rows),
    scores: { x: number; y: number; w: number; s: Float32Array }[] = [];
  if (field) field.heights = heights;
  const dw = Math.ceil(cam.width / DEPTH_STEP);
  for (const [order, v] of views.entries()) {
    const [x0, x1, y0, y1] = v.box,
      x = Math.floor(x0 / block),
      y = Math.floor(y0 / block),
      w = Math.max(0, Math.ceil(x1 / block) - x),
      s = new Float32Array(w * Math.max(0, Math.ceil(y1 / block) - y));
    scores.push({ x, y, w, s });
    const uv = field ? new Uint32Array(s.length) : undefined;
    if (uv) field!.layers.push({ x, y, w, s, uv });
    if (!s.length) continue;
    const map = depthMap(z, width, gsd, left, top, v.dem, v.r, v.center, cam);
    const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = v.r,
      [cx, cy, cz] = v.center;
    for (let i = 0; i < s.length; i++) {
      const b = (y + Math.floor(i / w)) * columns + x + (i % w),
        e = heights[b];
      if (e === -9999) continue;
      const dx = left + (x + (i % w) + 0.5) * block * ortho.gsd - cx,
        dy = top - (y + Math.floor(i / w) + 0.5) * block * ortho.gsd - cy,
        dz = e - cz;
      const d = dx * r20 + dy * r21 + dz * r22;
      if (d <= 0) continue;
      const u = cam.cx + ((dx * r00 + dy * r01 + dz * r02) * cam.focal) / d,
        t = cam.cy + ((dx * r10 + dy * r11 + dz * r12) * cam.focal) / d;
      if (!(u >= 0 && u < cam.width && t >= 0 && t < cam.height)) continue;
      let score = viewScore(dx, dy, dz, u, t, cam.width, cam.height);
      // Relative signed projected area vs. a horizontal patch with the same centre.
      // Surface row goes south, so the north derivative uses the previous row.
      if (guard && dz < 0) {
        const col = b % columns;
        const east = col + 1 < columns ? heights[b + 1] : -9999,
          west = col ? heights[b - 1] : -9999;
        const north = b >= columns ? heights[b - columns] : -9999,
          south = b + columns < heights.length ? heights[b + columns] : -9999;
        const slope = (a: number, c: number) =>
          a === -9999 ? (c === -9999 ? 0 : e - c) : c === -9999 ? a - e : (a - c) * 0.5;
        const change = (dx * slope(east, west) + dy * slope(north, south)) / (dz * block * ortho.gsd);
        score *= projectionScore(change);
      }
      if (hidden(d, map[Math.floor(t / DEPTH_STEP) * dw + Math.floor(u / DEPTH_STEP)])) {
        if (!best[b] && score > covered[b]) {
          covered[b] = score;
          labels[b] = order + 1;
        }
        continue;
      }
      if (uv) uv[i] = Math.floor((u * 65536) / cam.width) | (Math.floor((t * 65536) / cam.height) << 16);
      s[i] = score;
      if (s[i] > best[b]) {
        best[b] = s[i];
        labels[b] = order + 1;
      }
    }
  }
  const score = (label: number, bx: number, by: number) => {
    const { x, y, w, s } = scores[label - 1],
      i = (by - y) * w + bx - x;
    return bx >= x && bx < x + w && by >= y && i < s.length ? s[i] : 0;
  };
  let now = labels;
  for (let pass = 0; pass < 4; pass++) {
    const next = now.slice();
    for (let by = 0; by < rows; by++)
      for (let bx = 0; bx < columns; bx++) {
        const b = by * columns + bx;
        if (!best[b]) continue;
        const count = new Map<number, number>();
        for (let j = Math.max(0, by - 1); j <= Math.min(rows - 1, by + 1); j++)
          for (let i = Math.max(0, bx - 1); i <= Math.min(columns - 1, bx + 1); i++)
            if (now[j * columns + i]) count.set(now[j * columns + i], (count.get(now[j * columns + i]) ?? 0) + 1);
        let common = now[b];
        for (const [label, n] of count)
          if (n > count.get(common)! || (n === count.get(common) && label < common)) common = label;
        if (common !== now[b] && score(common, bx, by) >= 0.9 * best[b]) next[b] = common;
      }
    now = next;
  }
  if (!cut) return now;
  // Binary graph cuts on horizontal and vertical chains. Each node can keep its
  // label or take alpha. Perpendicular neighbours are fixed unary costs. On a
  // chain the two-state forward/backward pass solves the minimum cut exactly.
  const penalty = (i: number, j: number) => 0.035 + Math.min(0.09, Math.abs(heights[i] - heights[j]) * 0.08);
  for (const horizontal of [true, false]) {
    const n = horizontal ? columns : rows,
      lines = horizontal ? rows : columns;
    const step = horizontal ? 1 : columns,
      cross = horizontal ? columns : 1;
    const back = new Uint8Array(2 * n);
    for (let line = 0; line < lines; line++) {
      const start = line * cross;
      const choices = new Set<number>();
      for (let k = 0; k < n; k++) choices.add(now[start + k * step]);
      for (const alpha of choices) {
        if (!alpha) continue;
        let keep = 0,
          change = 0;
        for (let k = 0; k < n; k++) {
          const i = start + k * step,
            old = now[i],
            x = i % columns,
            y = Math.floor(i / columns);
          const s = score(alpha, x, y);
          let a = best[i] && old ? 1 - score(old, x, y) / best[i] : 0;
          let b = best[i] && s >= 0.9 * best[i] ? 1 - s / best[i] : 1e6;
          for (let t = -1; t <= 1; t += 2)
            if (line + t >= 0 && line + t < lines) {
              const j = i + t * cross,
                cost = penalty(i, j);
              if (now[j] !== old) a += cost;
              if (now[j] !== alpha) b += cost;
            }
          if (k) {
            const w = penalty(i, i - step),
              prev = now[i - step];
            const aa = keep + (prev === old ? 0 : w),
              ba = change + (alpha === old ? 0 : w),
              ab = keep + (prev === alpha ? 0 : w);
            back[2 * k] = +(ba < aa);
            back[2 * k + 1] = +(change < ab);
            a += Math.min(aa, ba);
            b += Math.min(ab, change);
          }
          keep = a;
          change = b;
        }
        let state = +(change < keep - 1e-9);
        for (let k = n - 1; k >= 0; k--) {
          if (state) now[start + k * step] = alpha;
          state = back[2 * k + state];
        }
      }
    }
  }
  return now;
}

type Grid = NonNullable<Result['grid']>;
export function scaledGrid(grid: Grid, factor: number): Grid {
  return {
    ...grid,
    width: Math.ceil(grid.width / factor),
    height: Math.ceil(grid.height / factor),
    gsd: grid.gsd * factor,
  };
}

// SPEC 118 FR-1181: peak bytes per Ortho cell measured on helenenschacht (research.md section 3).
// Projection and export are separate phases. During export allow 22 B/cell
// (T034 measured 21.6), without also charging the terminated photo workers.
const PROJECTION_BYTES = 17;
const EXPORT_BYTES = 22;
/**
 * SPEC 118 FR-1181: the Ortho cell (metres) within half of memoryMiB. Per decoder the decoded
 * original stays full size; its canvas and two sets of band parts follow the source, the part of
 * the original side that colour is sampled from. `frames`: the most a photo's band parts add up
 * to, in source frames (a footprint seen up to the horizon sends a whole frame to every band).
 * `surface`: cells of the projection surface, of which every decoder holds its own copy (FR-1184), the last
 * one the page's; the DSM and the band slices were there before FR-1183. Worker 0's temporaries for the
 * surface and labels (about 10 bytes per surface cell) die when it returns them, before any decoder or band
 * starts, so they are not counted. Photos take at most half of what the surface copies leave (T038): beyond
 * it the source shrinks instead of the cells, and the cell is no finer than the source's own pixel. With
 * less than 1e6 cells left the cell widens further; with none left Ortho cannot run within the half.
 */
export function orthoBudget(
  memoryMiB: number,
  threads: number,
  photo: { width: number; height: number },
  native: number,
  requested: number,
  base: Grid,
  frames = 1,
  surface = 0,
  maxDecoders = Infinity,
  detailed = true,
): { decoders: number; source: number; held: number; cells: number; memory: number; edge: number; gsd: number } {
  const decoders = Math.max(
      1,
      Math.min(Math.floor(threads / 3), maxDecoders, Math.max(2, Math.floor(memoryMiB / 3072))),
    ),
    half = (memoryMiB * 1048576) / 2,
    pixels = photo.width * photo.height,
    copies = 1 + 2 * Math.max(1, frames),
    surfaces = 4 * decoders * surface;
  const source = Math.min(
    1,
    Math.sqrt(Math.max(1e6, ((half - surfaces) / 2 / (4 * decoders) - pixels) / copies) / pixels),
  );
  const held = 4 * decoders * pixels * (1 + copies * source * source) + surfaces;
  const cells = Math.min((half - held) / (detailed ? PROJECTION_BYTES : 14), half / EXPORT_BYTES);
  // Prefer fewer copies of the projection surface to a coarser Ortho.
  const wanted = Math.min(half / EXPORT_BYTES, base.width * base.height * (base.gsd / requested) ** 2);
  if (decoders > 1 && (source < 1 || cells < wanted))
    return orthoBudget(memoryMiB, threads, photo, native, requested, base, frames, surface, decoders - 1, detailed);
  if (!(cells >= 1))
    throw Error('Không đủ bộ nhớ ' + memoryMiB + ' MiB cho Ortho. Tăng RAM, giảm luồng hoặc chọn DEM thô hơn.');
  const memory = Math.sqrt((base.width * base.height) / cells) * base.gsd,
    edge = (Math.max(base.width, base.height) * base.gsd) / 16000;
  return { decoders, source, held, cells, memory, edge, gsd: Math.max(requested, native / source, memory, edge) };
}

// Keep the north-west edge fixed and never include NoData in the mean.
export function elevations(src: Float32Array, grid: Grid, factor: number) {
  if (factor === 1) return src;
  const { width, height } = scaledGrid(grid, factor);
  const dst = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0,
        count = 0;
      for (let i = y * factor; i < Math.min((y + 1) * factor, grid.height); i++)
        for (let j = x * factor; j < Math.min((x + 1) * factor, grid.width); j++) {
          const value = src[i * grid.width + j];
          if (value !== -9999) {
            sum += value;
            count++;
          }
        }
      dst[y * width + x] = count ? sum / count : -9999;
    }
  return dst;
}

type Pixels = Float32Array | Uint8ClampedArray;
// 2x2 mean that skips NoData (Float32) or transparent pixels (RGBA); odd edges average what exists.
// SPEC 116 T029: one loop per pixel type, summing in the same order as the generic loop it replaced.
export function half(src: Pixels, width: number, height: number) {
  const w = Math.ceil(width / 2),
    h = Math.ceil(height / 2);
  if (src instanceof Float32Array) {
    const dst = new Float32Array(w * h).fill(-9999);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let sum = 0,
          count = 0;
        for (let i = 2 * y; i < Math.min(2 * y + 2, height); i++)
          for (let k = i * width + 2 * x, end = i * width + Math.min(2 * x + 2, width); k < end; k++)
            if (src[k] !== -9999) {
              sum += src[k];
              count++;
            }
        if (count) dst[y * w + x] = sum / count;
      }
    return { pixels: dst, width: w, height: h };
  }
  const dst = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0,
        count = 0;
      for (let i = 2 * y; i < Math.min(2 * y + 2, height); i++)
        for (let k = 4 * (i * width + 2 * x), end = 4 * (i * width + Math.min(2 * x + 2, width)); k < end; k += 4)
          if (src[k + 3]) {
            // TIFF ExtraSamples=2 stores unassociated alpha. Weight RGB by covered
            // area; one valid pixel must not expand to an opaque block at every zoom.
            const alpha = src[k + 3];
            r += src[k] * alpha;
            g += src[k + 1] * alpha;
            b += src[k + 2] * alpha;
            count += alpha;
          }
      if (!count) continue;
      const o = 4 * (y * w + x);
      dst[o] = r / count;
      dst[o + 1] = g / count;
      dst[o + 2] = b / count;
      dst[o + 3] = count / (Math.min(2, width - 2 * x) * Math.min(2, height - 2 * y));
    }
  return { pixels: dst, width: w, height: h };
}

const zlib = async (bytes: Uint8Array<ArrayBuffer>, format: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(format)).arrayBuffer());
// SPEC 116 FR-1168: 256 px tiled, pixel-is-area UTM GeoTIFF with internal overviews halved until
// the longer side is at most 512. Float32 with NoData or unassociated RGBA. SPEC 118 FR-1181:
// `deflate` compresses each tile with CompressionStream (zlib, TIFF compression 8).
export async function tiff(g: Grid, epsg: number, pixels: Pixels, name: string, deflate = false) {
  const scalar = pixels instanceof Float32Array;
  const bands = scalar ? 1 : 4,
    side = 256,
    tileBytes = side * side * 4;
  const levels = [{ pixels, width: g.width, height: g.height }];
  for (let l = levels[0]; Math.max(l.width, l.height) > 512; levels.push(l)) l = half(l.pixels, l.width, l.height);
  // Tiles in file order, level by level; one row of tiles is built at a time.
  const chunks: Uint8Array<ArrayBuffer>[][] = [];
  for (const l of levels) {
    const across = Math.ceil(l.width / side),
      level: Uint8Array<ArrayBuffer>[] = [];
    for (let ty = 0; ty * side < l.height; ty++) {
      // Edge padding is NoData or transparent.
      const row = scalar
        ? new Float32Array(across * side * side).fill(-9999)
        : new Uint8ClampedArray(across * tileBytes);
      for (let tx = 0; tx < across; tx++)
        for (let r = 0; r < side && ty * side + r < l.height; r++) {
          const from = ((ty * side + r) * l.width + tx * side) * bands;
          row.set(
            l.pixels.subarray(from, from + Math.min(side, l.width - tx * side) * bands),
            (tx * side * side + r * side) * bands,
          );
        }
      const raw = Array.from({ length: across }, (_, tx) => new Uint8Array(row.buffer, tx * tileBytes, tileBytes));
      level.push(...(deflate ? await Promise.all(raw.map((t) => zlib(t, new CompressionStream('deflate')))) : raw));
    }
    chunks.push(level);
  }
  const tiles = chunks.map((c) => c.length);
  const d = new DataView(new ArrayBuffer(512 * levels.length + 8 * tiles.reduce((a, b) => a + b)));
  let end = 8;
  const patches: [number, number][] = [];
  d.setUint16(0, 0x4949, true);
  d.setUint16(2, 42, true);
  d.setUint32(4, 8, true);
  levels.forEach((l, level) => {
    // [tag, type, values]: 2 ASCII, 3 SHORT, 4 LONG, 12 DOUBLE.
    const tags: [number, number, number[] | string][] = [
      [254, 4, [level ? 1 : 0]],
      [256, 4, [l.width]],
      [257, 4, [l.height]],
      [258, 3, Array(bands).fill(scalar ? 32 : 8)],
      [259, 3, [deflate ? 8 : 1]],
      [262, 3, [scalar ? 1 : 2]],
      [277, 3, [bands]],
      [284, 3, [1]],
      [322, 3, [side]],
      [323, 3, [side]],
      [324, 4, Array(tiles[level]).fill(0)],
      [325, 4, chunks[level].map((c) => c.length)],
      scalar ? [339, 3, [3]] : [338, 3, [2]],
    ];
    if (!level)
      tags.push(
        [33550, 12, [g.gsd, g.gsd, 0]],
        [33922, 12, [0, 0, 0, g.left, g.top, 0]],
        [34735, 3, [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg, 3076, 0, 1, 9001]],
      );
    if (scalar) tags.push([42113, 2, '-9999\0']);
    const ifd = end;
    d.setUint16(ifd, tags.length, true);
    end = ifd + 2 + 12 * tags.length + 4;
    tags.forEach(([id, type, values], k) => {
      const e = ifd + 2 + 12 * k,
        size = { 2: 1, 3: 2, 4: 4, 12: 8 }[type]!;
      let at = e + 8;
      if (values.length * size > 4) {
        at = end;
        end += values.length * size + ((values.length * size) & 1);
        d.setUint32(e + 8, at, true);
      }
      d.setUint16(e, id, true);
      d.setUint16(e + 2, type, true);
      d.setUint32(e + 4, values.length, true);
      if (id === 324) patches.push([at, level]);
      for (let i = 0; i < values.length; i++)
        if (type === 2) d.setUint8(at + i, (values as string).charCodeAt(i));
        else if (type === 3) d.setUint16(at + 2 * i, (values as number[])[i], true);
        else if (type === 4) d.setUint32(at + 4 * i, (values as number[])[i], true);
        else d.setFloat64(at + 8 * i, (values as number[])[i], true);
    });
    // Next IFD: the following level starts where this one's values end.
    d.setUint32(ifd + 2 + 12 * tags.length, level + 1 < levels.length ? end : 0, true);
  });
  end = Math.ceil(end / 16) * 16;
  let data = end;
  for (const [at, level] of patches)
    for (let t = 0; t < tiles[level]; data += chunks[level][t++].length) d.setUint32(at + 4 * t, data, true);
  return new File([d.buffer.slice(0, end), ...chunks.flat()], name, { type: 'image/tiff' });
}

// Float32 band of a GeoTIFF written here: the tiled layout above or the single strip of older runs.
export async function readTiff(file: Blob) {
  const d = new DataView(await file.arrayBuffer());
  const ifd = d.getUint32(4, true),
    tags = new Map<number, number[]>();
  for (let k = 0; d.getUint16(0, true) === 0x4949 && k < d.getUint16(ifd, true); k++) {
    const e = ifd + 2 + 12 * k,
      type = d.getUint16(e + 2, true),
      count = d.getUint32(e + 4, true);
    if (type !== 3 && type !== 4) continue;
    const size = type === 3 ? 2 : 4,
      at = count * size > 4 ? d.getUint32(e + 8, true) : e + 8;
    tags.set(
      d.getUint16(e, true),
      Array.from({ length: count }, (_, i) =>
        size === 2 ? d.getUint16(at + 2 * i, true) : d.getUint32(at + 4 * i, true),
      ),
    );
  }
  const [width, height] = [tags.get(256)?.[0] ?? 0, tags.get(257)?.[0] ?? 0];
  const offsets = tags.get(324) ?? tags.get(273),
    counts = tags.get(325) ?? tags.get(279),
    deflate = tags.get(259)?.[0] === 8;
  if (
    !width ||
    !height ||
    !offsets ||
    tags.get(258)?.[0] !== 32 ||
    !(tags.get(259)?.[0] === 1 || (deflate && counts?.length === offsets.length)) ||
    tags.get(277)?.[0] !== 1
  )
    throw Error('Lưới DEM lưu không đầy đủ.');
  const tw = tags.get(322)?.[0] ?? width,
    th = tags.get(323)?.[0] ?? tags.get(278)?.[0] ?? height,
    across = Math.ceil(width / tw);
  const z = new Float32Array(width * height);
  for (const [t, at] of offsets.entries()) {
    const x = (t % across) * tw,
      y = Math.floor(t / across) * th;
    // SPEC 118 FR-1181: a Deflate tile is inflated on its own; a raw one is read in place.
    const tile = deflate
        ? (await zlib(new Uint8Array(d.buffer, at, counts![t]), new DecompressionStream('deflate'))).buffer
        : d.buffer,
      start = deflate ? 0 : at;
    for (let r = 0; r < th && y + r < height; r++)
      z.set(new Float32Array(tile, start + 4 * r * tw, Math.min(tw, width - x)), (y + r) * width + x);
  }
  return { width, height, z };
}

// SPEC 116 FR-1168: interpolate an interior NoData hole only when every cell of it lies
// within `reach` cells (8-neighbour steps) of a value. Holes touching the edge and larger
// holes stay NoData. Row and column interpolation fills a plane exactly. Returns cells filled.
export function fillHoles(z: Float32Array, width: number, height: number, reach = 8) {
  const dist = new Int32Array(z.length).fill(-1),
    queue = new Int32Array(z.length);
  let n = 0;
  for (let i = 0; i < z.length; i++)
    if (z[i] !== -9999) {
      dist[i] = 0;
      queue[n++] = i;
    }
  for (let k = 0; k < n; k++) {
    const i = queue[k],
      x = i % width,
      y = (i - x) / width;
    if (dist[i] < reach)
      for (let b = Math.max(0, y - 1); b <= Math.min(height - 1, y + 1); b++)
        for (let a = Math.max(0, x - 1); a <= Math.min(width - 1, x + 1); a++)
          if (dist[b * width + a] < 0) {
            dist[b * width + a] = dist[i] + 1;
            queue[n++] = b * width + a;
          }
  }
  const src = z.slice(),
    seen = new Uint8Array(z.length);
  let filled = 0;
  for (let s = 0; s < z.length; s++) {
    if (src[s] !== -9999 || seen[s]) continue;
    let ok = true;
    n = 0;
    queue[n++] = s;
    seen[s] = 1;
    for (let k = 0; k < n; k++) {
      const i = queue[k],
        x = i % width,
        y = (i - x) / width;
      if (dist[i] < 0 || !x || !y || x === width - 1 || y === height - 1) ok = false;
      for (const j of [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y ? i - width : -1, y < height - 1 ? i + width : -1])
        if (j >= 0 && src[j] === -9999 && !seen[j]) {
          seen[j] = 1;
          queue[n++] = j;
        }
    }
    if (!ok) continue;
    // An interior hole: every scan along a row or column ends on a value inside the grid.
    for (let k = 0; k < n; k++) {
      const i = queue[k],
        x = i % width,
        y = (i - x) / width;
      let l = x,
        r = x,
        u = y,
        v = y;
      while (src[y * width + l] === -9999) l--;
      while (src[y * width + r] === -9999) r++;
      while (src[u * width + x] === -9999) u--;
      while (src[v * width + x] === -9999) v++;
      const row = src[y * width + l] + ((src[y * width + r] - src[y * width + l]) * (x - l)) / (r - l),
        column = src[u * width + x] + ((src[v * width + x] - src[u * width + x]) * (y - u)) / (v - u);
      z[i] = (row / (r - l) + column / (v - u)) / (1 / (r - l) + 1 / (v - u));
    }
    filled += n;
  }
  return filled;
}

/**
 * SPEC 118 FR-1183: the surface Ortho projects onto, from DSM heights on a grid of `gsd` metres.
 * 1. A cell off the median of its ~1 m window by more than max(0.3 m, 3 × 1.4826 × MAD) is dropped, and
 *    every cell of a window with a MAD over 0.5 m.
 * 2. Holes inside `boxes` ([x0, x1, y0, y1] cells seen by a photo) are filled by push-pull; others stay NoData.
 * 3. A Gaussian of σ 0.3 m in symmetric pairs: a pair with a NoData side counts the centre twice, so planes stay.
 */
export function projectionSurface(
  z: Float32Array,
  width: number,
  height: number,
  gsd: number,
  boxes: number[][],
  flight?: {
    support?: number[][];
    precision?: boolean;
    left: number;
    top: number;
    views: { center: number[]; dem: number[] }[];
  },
) {
  const out = z.slice();
  // shortcut: one median and MAD per ~0.25 m block, from at most 11 × 11 samples of its 1 m window; per cell if block edges show.
  const step = Math.max(1, Math.round(0.25 / gsd)),
    reach = Math.max(1, Math.round(0.5 / gsd)),
    stride = Math.max(1, Math.round(reach / 5));
  const values = new Float64Array((Math.floor((2 * reach) / stride) + 1) ** 2);
  for (let by = 0; by < height; by += step)
    for (let bx = 0; bx < width; bx += step) {
      const cx = Math.min(width - 1, bx + (step >> 1)),
        cy = Math.min(height - 1, by + (step >> 1));
      let n = 0;
      for (let y = cy - reach; y <= cy + reach; y += stride)
        for (let x = cx - reach; x <= cx + reach; x += stride)
          if (y >= 0 && y < height && x >= 0 && x < width && z[y * width + x] !== -9999) values[n++] = z[y * width + x];
      if (n < 5) continue;
      const sorted = values.subarray(0, n).sort(),
        median = sorted[n >> 1];
      for (let k = 0; k < n; k++) sorted[k] = Math.abs(sorted[k] - median);
      // A window that is mostly noise (helenenschacht road: no cell near the ground, MAD 3-4 m) is dropped whole.
      const mad = sorted.sort()[n >> 1],
        limit = mad > 0.5 ? -1 : Math.max(0.3, 3 * 1.4826 * mad);
      for (let y = by; y < Math.min(height, by + step); y++)
        for (let x = bx; x < Math.min(width, bx + step); x++)
          if (Math.abs(z[y * width + x] - median) > limit) out[y * width + x] = -9999;
    }
  // Push-pull: 2×2 means up to one cell, then each NoData cell takes the bilinear height of the level above.
  const levels = [{ pixels: out, width, height }];
  for (let l = levels[0]; Math.max(l.width, l.height) > 1; levels.push(l))
    l = half(l.pixels, l.width, l.height) as typeof l;
  const cover = new Uint8Array(width * height);
  for (const [x0, x1, y0, y1] of boxes)
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y++)
      cover.fill(1, y * width + Math.max(0, x0), y * width + Math.min(width, x1));
  for (let k = levels.length - 2; k >= 0; k--) {
    const { pixels, width: w, height: h } = levels[k],
      up = levels[k + 1];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (pixels[y * w + x] === -9999 && (k || cover[y * w + x]))
          pixels[y * w + x] = heightAt(up.pixels, up.width, up.height, (x + 0.5) / 2, (y + 0.5) / 2);
  }
  let edge: { floor: number; reach: number } | undefined;
  // Unsupported outer cells must not inherit the top of a distant tree.
  // Fade only outside observed DSM support towards a robust lower terrain estimate.
  // This is a projection prior only. Colour still requires a real in-frame photo.
  if (flight?.precision) {
    const sample: number[] = [];
    const stride = Math.max(1, Math.ceil(z.length / 50000));
    for (let i = 0; i < z.length; i += stride) if (z[i] !== -9999) sample.push(z[i]);
    if (sample.length > 20) {
      const low = sample.sort((a, b) => a - b)[Math.floor(sample.length * 0.15)];
      // Bound edge extrapolation by the same robust lower track envelope as dense fusion.
      const levels = flight.support
        ?.map((p) => p[2])
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      const floor =
        levels && levels.length >= 500
          ? Math.max(sample[0], low - 6, Math.min(low, levels[Math.floor((levels.length - 1) * 0.002)]))
          : low;
      const reach = Math.max(2, Math.min(254, Math.round(6 / gsd)));
      if (levels && levels.length >= 500) edge = { floor, reach };
      for (let i = 0; i < z.length; i++) cover[i] = z[i] === -9999 ? reach : 0;
      for (const step of [1, -1]) {
        for (let k = 0; k < z.length; k++) {
          const i = step > 0 ? k : z.length - 1 - k;
          if (cover[i] === 0) continue;
          if (k % width) cover[i] = Math.min(cover[i], cover[i - step] + 1);
          if (k >= width) cover[i] = Math.min(cover[i], cover[i - step * width] + 1);
        }
      }
      for (let i = 0; i < out.length; i++)
        if (cover[i] && out[i] > floor) out[i] -= (out[i] - floor) * (cover[i] / reach) ** 2;
    }
  }
  const sigma = 0.3 / gsd,
    weights = Array.from({ length: Math.ceil(3 * sigma) + 1 }, (_, k) => Math.exp(-(k * k) / (2 * sigma * sigma)));
  const total = weights.reduce((s, w, k) => s + (k ? 2 * w : w), 0),
    tmp = new Float32Array(out.length);
  for (const rows of [true, false]) {
    const [src, dst, along, extent] = rows ? [out, tmp, 1, width] : [tmp, out, width, height];
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x,
          c = src[i],
          at = rows ? x : y;
        if (c === -9999) {
          dst[i] = c;
          continue;
        }
        let sum = weights[0] * c;
        for (let k = 1; k < weights.length; k++) {
          const a = at >= k ? src[i - k * along] : -9999,
            b = at + k < extent ? src[i + k * along] : -9999;
          sum += weights[k] * (a !== -9999 && b !== -9999 ? a + b : 2 * c);
        }
        dst[i] = sum / total;
      }
  }
  if (flight?.precision) calmRows(out, tmp, width, height, gsd);
  // SPEC 123: an abrupt height jump can reverse the texture mapping on
  // oblique views. Bound both directional slopes on the projection copy.
  // Average the lower and upper envelopes to avoid a systematic height
  // bias. The separable sweeps reuse the Gaussian scratch array.
  tmp.set(out);
  // Near a flight edge even the most vertical available ray can be oblique.
  // Estimate its horizontal/vertical ratio per metre and tighten the slope
  // there. The sum of the two horizontal offsets bounds the depth change.
  const span = Math.max(8, Math.round(1 / gsd)),
    cols = Math.ceil(width / span);
  const limits = new Float32Array(cols * Math.ceil(height / span)).fill(flight?.precision ? 0.12 : flight ? 0.22 : 1.2);
  if (flight) {
    for (const {
      center: [cx, cy, cz],
      dem: [x0, x1, y0, y1],
    } of flight.views) {
      for (let by = Math.floor(y0 / span); by * span < y1; by++)
        for (let bx = Math.floor(x0 / span); bx * span < x1; bx++) {
          const x = Math.min(width - 1, bx * span + (span >> 1));
          const y = Math.min(height - 1, by * span + (span >> 1));
          const h = out[y * width + x];
          if (h === -9999 || h >= cz) continue;
          const offset = Math.abs(flight.left + (x + 0.5) * gsd - cx) + Math.abs(flight.top - (y + 0.5) * gsd - cy);
          const id = by * cols + bx;
          limits[id] = Math.max(
            limits[id],
            Math.min(
              flight.precision ? 0.85 : 1.2,
              ((flight.precision ? 0.16 : 0.24) * (cz - h)) / Math.max(gsd, offset),
            ),
          );
        }
    }
  }
  for (const horizontal of [true, false]) {
    const stride = horizontal ? 1 : width;
    for (const forward of [true, false]) {
      for (let row = 0; row < height; row++) {
        const y = forward ? row : height - 1 - row;
        if (!horizontal && !row) continue;
        for (let col = horizontal ? 1 : 0; col < width; col++) {
          const x = forward ? col : width - 1 - col;
          const i = y * width + x,
            j = forward ? i - stride : i + stride;
          if (out[i] === -9999 || out[j] === -9999) continue;
          const rise = gsd * limits[Math.floor(y / span) * cols + Math.floor(x / span)];
          out[i] = Math.min(out[i], out[j] + rise);
          tmp[i] = Math.max(tmp[i], tmp[j] - rise);
        }
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] + tmp[i]) * 0.5;
  // Variable limits can reintroduce a horizontal jump during the vertical pass,
  // especially where the set of available cameras changes. Finish with the same
  // symmetric Lipschitz envelope in both directions, without changing the DSM.
  if (flight?.precision) {
    tmp.set(out);
    const rise = gsd * 0.42;
    for (const step of [1, -1, width, -width]) {
      const forward = step > 0;
      for (let k = Math.abs(step); k < out.length; k++) {
        const i = forward ? k : out.length - 1 - k;
        if (Math.abs(step) === 1 && k % width === 0) continue;
        const j = i - step;
        if (out[i] === -9999 || out[j] === -9999) continue;
        out[i] = Math.min(out[i], out[j] + rise);
        tmp[i] = Math.max(tmp[i], tmp[j] - rise);
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = (out[i] + tmp[i]) * 0.5;
  }
  if (flight?.support?.length && flight.precision) {
    // A symmetric upper envelope can propagate the canopy back into empty
    // margins. Reapply the distance prior before the final downhill pass.
    if (edge)
      for (let i = 0; i < out.length; i++) {
        if (cover[i] && out[i] > edge.floor) out[i] -= (out[i] - edge.floor) * (cover[i] / edge.reach);
      }
    groundSupport(out, { width, height, gsd, left: flight.left, top: flight.top }, flight.support);
    const rise = gsd * 0.42;
    for (const step of [1, -1, width, -width]) {
      for (let k = Math.abs(step); k < out.length; k++) {
        if (Math.abs(step) === 1 && k % width === 0) continue;
        const i = step > 0 ? k : out.length - 1 - k,
          j = i - step;
        if (out[i] !== -9999 && out[j] !== -9999) out[i] = Math.min(out[i], out[j] + rise);
      }
    }
  }
  return out;
}
// Keep the projection near coherent triangulated tracks where the push-pull
// surface bridges a gap from a tree onto the ground. Never write to the DEM.
export function groundSupport(
  z: Float32Array,
  grid: { width: number; height: number; gsd: number; left: number; top: number },
  points: number[][],
) {
  const { width, height, gsd, left, top } = grid;
  const span = Math.max(1, gsd * 2);
  const w = Math.ceil((width * gsd) / span),
    h = Math.ceil((height * gsd) / span);
  const bins = new Map<number, number[]>();
  for (const [x, y, v] of points) {
    if (!Number.isFinite(x + y + v) || v === -9999) continue;
    const i = Math.floor((x - left) / span),
      j = Math.floor((top - y) / span);
    if (i < 0 || i >= w || j < 0 || j >= h) continue;
    const k = i + j * w;
    const list = bins.get(k) ?? [];
    list.push(v);
    bins.set(k, list);
  }
  for (const [id, heights] of bins) {
    const col = id % w,
      row = Math.floor(id / w);
    const nearby: number[] = [];
    for (let y = Math.max(0, row - 1); y <= Math.min(h - 1, row + 1); y++)
      for (let x = Math.max(0, col - 1); x <= Math.min(w - 1, col + 1); x++) {
        const group = bins.get(y * w + x);
        if (group) for (const v of group) nearby.push(v);
      }
    if (nearby.length < 5) continue;
    nearby.sort((a, b) => a - b);
    const level = nearby[nearby.length >> 1];
    if (
      nearby[Math.floor(0.75 * nearby.length)] - nearby[Math.floor(0.25 * nearby.length)] > 0.65 ||
      !heights.some((v) => Math.abs(v - level) < 0.25)
    )
      continue;
    const u = Math.min(width - 1, Math.floor(((col + 0.5) * span) / gsd));
    const v = Math.min(height - 1, Math.floor(((row + 0.5) * span) / gsd));
    if (z[v * width + u] === -9999) continue;
    z[v * width + u] = Math.min(z[v * width + u], level);
  }
}

// Suppress repeated reversals of the projection slope at canopy scale.
// A single step, a ridge, a uniform incline and missing samples stay untouched.
// The two directional passes reuse the projection worker's scratch buffer.
export function calmRows(z: Float32Array, tmp: Float32Array, w: number, h: number, gsd: number) {
  if (!(gsd > 0) || gsd > 0.5) return;
  const radius = Math.max(1, Math.round(1.35 / gsd)),
    reach = 3 * radius,
    n = Math.max(w, h);
  const line = new Float32Array(n),
    sum = new Float64Array(n + 1),
    weight = new Float64Array(n + 1);
  const min = new Int32Array(n),
    max = new Int32Array(n);
  for (const vertical of [false, true]) {
    const stride = vertical ? w : 1,
      span = vertical ? h : w;
    const src = vertical ? tmp : z,
      dst = vertical ? z : tmp;
    dst.set(src);
    if (span <= 2 * reach) continue;
    for (let k = 0; k < (vertical ? w : h); k++) {
      const base = vertical ? k : k * w;
      for (let j = 0; j < span; j++) line[j] = src[base + j * stride];
      let start = 0;
      while (start < span) {
        if (line[start] === -9999) {
          start++;
          continue;
        }
        let end = start;
        while (end < span && line[end] !== -9999) end++;
        if (end - start > 2 * reach) {
          let lo = 0,
            hi = 0,
            loEnd = 0,
            hiEnd = 0,
            variation = 0;
          sum[start] = 0;
          weight[start] = 0;
          for (let i = start; i < end; i++) {
            sum[i + 1] = sum[i] + line[i];
            if (i > start) variation += Math.abs(line[i] - line[i - 1]);
            const left = i - 2 * reach;
            if (left > start) variation -= Math.abs(line[left] - line[left - 1]);
            while (lo < loEnd && min[lo] < left) lo++;
            while (hi < hiEnd && max[hi] < left) hi++;
            while (lo < loEnd && line[min[loEnd - 1]] >= line[i]) loEnd--;
            while (hi < hiEnd && line[max[hiEnd - 1]] <= line[i]) hiEnd--;
            min[loEnd++] = i;
            max[hiEnd++] = i;
            if (left < start) continue;
            // Variation beyond the shortest path visiting both extrema:
            // zero for a planar slope, single step, valley or ridge.
            const extra = variation - 2 * (line[max[hi]] - line[min[lo]]) + Math.abs(line[i] - line[left]);
            weight[left + 1] = weight[left] + Math.min(0.85, Math.max(0, (extra - 0.06) * 2.5));
          }
          const last = end - 2 * reach;
          for (let i = start + radius; i < end - radius; i++) {
            const a = Math.max(start, i - reach - radius),
              b = Math.min(last, i - reach + radius + 1);
            if (a >= b) continue;
            const mix = (weight[b] - weight[a]) / (2 * radius + 1);
            const mean = (sum[i + radius + 1] - sum[i - radius]) / (2 * radius + 1);
            dst[base + i * stride] = line[i] + mix * Math.max(-0.2, Math.min(0.2, mean - line[i]));
          }
        }
        start = end;
      }
    }
  }
}
