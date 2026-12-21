import { exposure, overlapOffsets } from './radiometry';
import { atlasEngine } from './atlas';
export type Layer = { x: number; y: number; w: number; s: Float32Array; uv: Uint32Array };
export type Field = { layers: Layer[]; heights?: Float32Array };
export function inside(x: number, y: number, points: number[][]) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = points[i],
      [c, d] = points[j];
    if (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b)) hit = !hit;
  }
  return hit;
}
// Exact binary minimum cut. A positive unary costs switching to the proposal.
export function minCut(cost: Float64Array, edges: number[][]) {
  const n = cost.length,
    src = n,
    sink = n + 1,
    adj: number[][] = Array.from({ length: n + 2 }, () => []),
    to: number[] = [],
    cap: number[] = [];
  function add(i: number, j: number, f: number, r = 0) {
    adj[i].push(to.length);
    adj[j].push(to.length + 1);
    to.push(j, i);
    cap.push(f, r);
  }
  cost.forEach((v, i) => (v >= 0 ? add(src, i, v) : add(i, sink, -v)));
  for (const [i, j, v] of edges) add(i, j, v, v);
  const level = new Int32Array(n + 2),
    cursor = new Int32Array(n + 2);
  function send(i: number, m: number): number {
    if (i === sink) return m;
    for (; cursor[i] < adj[i].length; cursor[i]++) {
      const e = adj[i][cursor[i]],
        j = to[e];
      if (cap[e] <= 1e-9 || level[j] !== level[i] + 1) continue;
      const f = send(j, Math.min(m, cap[e]));
      if (f > 0) {
        cap[e] -= f;
        cap[e ^ 1] += f;
        return f;
      }
    }
    return 0;
  }
  for (;;) {
    level.fill(-1);
    level[src] = 0;
    const queue = [src];
    for (const i of queue)
      for (const e of adj[i])
        if (cap[e] > 1e-9 && level[to[e]] < 0) {
          level[to[e]] = level[i] + 1;
          queue.push(to[e]);
        }
    if (level[sink] < 0) return level.slice(0, n).map((v) => +(v < 0));
    cursor.fill(0);
    while (send(src, Infinity) > 0) {
      /* blocking flow */
    }
  }
}
function expand(labels: Uint16Array, w: number, field: Field, qa: Uint8Array) {
  const h = labels.length / w,
    z = field.heights!;
  function score(a: number, x: number, y: number) {
    if (!a) return 0;
    const l = field.layers[a - 1],
      u = x - l.x,
      v = y - l.y,
      j = v * l.w + u;
    if (u < 0 || u >= l.w || v < 0 || j >= l.s.length) return 0;
    return l.s[j] * (1 + Math.min(40, l.uv[j] >>> 24) * 0.001);
  }
  // Shift the second pass by half a tile. Include all fixed neighbours outside the tile.
  for (const shift of [0, -12])
    for (let r = shift; r < h; r += 24)
      for (let c = shift; c < w; c += 24) {
        const x0 = Math.max(c, 0),
          y0 = Math.max(r, 0),
          tw = Math.min(w, c + 24) - x0,
          th = Math.min(h, r + 24) - y0;
        const cells = Array.from({ length: tw * th }, (_, k) => (y0 + Math.floor(k / tw)) * w + x0 + (k % tw));
        const options = new Set(cells.map((i) => labels[i]));
        if (options.size < 2) continue;
        for (const a of options) {
          if (!a) continue;
          const cost = new Float64Array(cells.length),
            edges: number[][] = [];
          for (const [k, i] of cells.entries()) {
            const x = i % w,
              y = Math.floor(i / w),
              old = labels[i],
              s = score(a, x, y);
            cost[k] += s && old ? score(old, x, y) - s : 100;
            for (const j of [x ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) {
              if (j < 0 || j >= labels.length || !labels[j]) continue;
              const xx = (j % w) - x0,
                yy = Math.floor(j / w) - y0;
              const penalty =
                0.024 +
                0.001 * (qa[3 * i + 1] + qa[3 * j + 1]) +
                0.0007 * (qa[3 * i + 2] + qa[3 * j + 2]) +
                0.06 * Math.min(1, Math.abs(z[i] - z[j]));
              const keep = old === labels[j] ? 0 : penalty,
                change = a === labels[j] ? 0 : penalty;
              if (xx < 0 || yy < 0 || xx >= tw || yy >= th) {
                cost[k] += change - keep;
                continue;
              }
              if (j <= i) continue;
              const t = yy * tw + xx,
                other = old === a ? 0 : penalty,
                p = (change + other - keep) / 2;
              cost[k] += change - keep - p;
              cost[t] += other - keep - p;
              if (p > 0) edges.push([k, t, p]);
            }
          }
          minCut(cost, edges).forEach((v, k) => {
            if (v) labels[cells[k]] = a;
          });
        }
      }
}
export async function refine(
  field: Field,
  labels: Uint16Array,
  w: number,
  thumbs: (Blob | undefined)[],
  gpu: boolean,
  graph: boolean,
) {
  const n = labels.length,
    sum = new Float32Array(3 * n),
    qa = new Uint8Array(3 * n),
    engine = await atlasEngine(gpu);
  const index = (l: Layer, j: number) => 3 * ((l.y + Math.floor(j / l.w)) * w + l.x + (j % l.w));
  try {
    for (const [a, l] of field.layers.entries()) {
      const blob = thumbs[a];
      if (!blob || !l.s.length) {
        l.uv.fill(0);
        continue;
      }
      const bitmap = await createImageBitmap(blob).catch(() => undefined);
      if (!bitmap) {
        l.uv.fill(0);
        continue;
      }
      const { width: u, height: v } = bitmap;
      try {
        if (u < 2 || v < 2 || u * v > 65536) {
          l.uv.fill(0);
          continue;
        }
        const ctx = new OffscreenCanvas(u, v).getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        for (let j = 0; j < l.uv.length; j++) {
          const p = l.uv[j],
            x = Math.max(0, Math.min(16 * (u - 1) - 1, Math.round(((p & 65535) * u) / 4096 - 8))),
            y = Math.max(0, Math.min(16 * (v - 1) - 1, Math.round(((p >>> 16) * v) / 4096 - 8)));
          l.uv[j] = (((y >> 4) * u + (x >> 4)) << 8) | ((y & 15) << 4) | (x & 15);
        }
        l.uv = await engine.sample(new Uint32Array(ctx.getImageData(0, 0, u, v).data.buffer), l.uv, u);
        for (let j = 0; j < l.s.length; j++)
          if (l.s[j]) {
            const i = index(l, j);
            if (qa[i] === 255 || !l.uv[j]) continue;
            qa[i]++;
            for (let k = 0; k < 3; k++) sum[i + k] += (l.uv[j] >>> (8 * k)) & 255;
            qa[i + 2] = Math.max(qa[i + 2], l.uv[j] >>> 24);
          }
      } finally {
        bitmap.close();
      }
    }
  } finally {
    engine.close();
  }
  // Evaluate seam costs in the same colour space as the final renderer.
  const balanced = graph ? overlapOffsets(field.layers, w, qa, sum) : undefined;
  if (balanced) {
    sum.fill(0);
    for (const [a, l] of field.layers.entries())
      for (let j = 0; j < l.s.length; j++) {
        if (!l.s[j] || !l.uv[j]) continue;
        const i = index(l, j);
        if (qa[i] < 2 || qa[i] === 255) continue;
        for (let k = 0; k < 3; k++)
          sum[i + k] += exposure((l.uv[j] >>> (8 * k)) & 255, balanced[a][k]);
      }
  }
  const offsets = field.layers.map((l, a) => {
    const delta = [0, 0, 0];
    let count = 0;
    for (let j = 0; j < l.s.length; j++)
      if (l.s[j] && l.uv[j]) {
        const i = index(l, j);
        if (qa[i] < 2 || qa[i] === 255) continue;
        let diff = 0;
        for (let k = 0; k < 3; k++) {
          const raw = (l.uv[j] >>> (8 * k)) & 255;
          const d = sum[i + k] / qa[i] - (balanced ? exposure(raw, balanced[a][k]) : raw);
          diff += Math.abs(d);
          delta[k] += Math.max(-12, Math.min(12, d)) * (graph && Math.abs(d) > 36 ? 0.15 : 1);
        }
        if (graph) {
          // Reward detail relative to other views of the same patch. Suppress
          // isolated or transient colour changes even when their edges are sharp.
          const contrast = l.uv[j] >>> 24;
          const ratio = (contrast + 12) / (qa[i + 2] + 12);
          const anomaly = qa[i] >= 3 ? Math.max(0, diff / 3 - 18) : 0;
          l.s[j] *= Math.max(0.66, 1 - 0.015 * (1 - ratio) - Math.min(0.14, 0.002 * anomaly));
        }
        qa[i + 1] = Math.max(qa[i + 1], Math.round(diff / 3));
        count++;
      }
    return delta.map((d) => (count < 64 ? 0 : Math.max(-5, Math.min(5, d / count))));
  });
  if (graph) expand(labels, w, field, qa);
  return { qa, offsets: balanced ?? offsets, stats: engine.stats() };
}

// Local signed area factor relative to a flat patch. Test the actual selected
// source after manual edits, not the best possible camera at each cell.
export function deformation(
  z: Float32Array,
  grid: { width: number; height: number; left: number; top: number; gsd: number },
  views: { center: number[] }[],
  labels: Uint16Array,
  columns: number,
  span: number,
) {
  const { width: w, height: h, left, top, gsd } = grid;
  const step = Math.max(1, Math.round(0.1 / gsd));
  let samples = 0,
    folds = 0,
    compressed = 0,
    stretched = 0;
  for (let y = step; y < h - step; y += step)
    for (let x = step; x < w - step; x += step) {
      const dx = (x + 0.5) * gsd,
        dy = (y + 0.5) * gsd;
      const bx = Math.floor(dx / span),
        by = Math.floor(dy / span);
      if (bx >= columns || by >= labels.length / columns) continue;
      const view = views[labels[by * columns + bx] - 1];
      const i = y * w + x;
      if (
        !view ||
        z[i] === -9999 ||
        z[i - 1] === -9999 ||
        z[i + 1] === -9999 ||
        z[i + w] === -9999 ||
        z[i - w] === -9999
      )
        continue;
      const [a, b, c] = view.center;
      if (c <= z[i]) continue;
      const ratio =
        1 - ((left + dx - a) * (z[i + 1] - z[i - 1]) + (top - dy - b) * (z[i - w] - z[i + w])) / (2 * gsd * (z[i] - c));
      samples++;
      if (ratio <= 0) folds++;
      if (ratio < 0.5) compressed++;
      if (ratio > 1.5) stretched++;
    }
  return { samples, folds, compressed, stretched };
}

// Bound the signed area change by |horizontal ray|_1 * max(|dz/dx|, |dz/dy|) / depth.
// Use the actual source across each block, including the adjacent cells used by central differences.
// A downhill-only envelope preserves ground samples at steep edges and never reduces camera clearance.
export function limitRays(
  z: Float32Array,
  grid: { width: number; height: number; left: number; top: number; gsd: number },
  views: { center: number[] }[],
  labels: Uint16Array,
  columns: number,
  span: number,
) {
  const { width: w, height: h, left, top, gsd } = grid;
  const caps = new Float32Array(labels.length).fill(0.42);
  let needed = false;
  for (let i = 0; i < labels.length; i++) {
    const view = views[labels[i] - 1];
    if (!view) continue;
    const u = i % columns,
      v = Math.floor(i / columns);
    const [a, b, c] = view.center;
    const dx = Math.abs(left + (u + 0.5) * span - a),
      dy = Math.abs(top - (v + 0.5) * span - b);
    const x = Math.min(w - 1, Math.floor(((u + 0.5) * span) / gsd)),
      y = Math.min(h - 1, Math.floor(((v + 0.5) * span) / gsd));
    const height = z[y * w + x];
    if (height === -9999) continue;
    // The input is already bounded at 0.42 on both axes.
    // Allow at most 30% local area change. Cover the 7x7 feather kernel
    // and one extra block for interpolation of the label weights.
    const cap = (0.30 * Math.max(0, c - height - 0.42 * (9 * span + 2 * gsd))) / (dx + dy + 9 * span + 2 * gsd);
    if (cap >= 0.42) continue;
    needed = true;
    for (let row = Math.max(0, v - 4); row <= Math.min(v + 4, labels.length / columns - 1); row++)
      for (let col = Math.max(0, u - 4); col <= Math.min(u + 4, columns - 1); col++) {
        const j = row * columns + col;
        caps[j] = Math.min(caps[j], cap);
      }
  }
  if (!needed) return;
  const xs = Int32Array.from({ length: w }, (_, i) => Math.min(columns - 1, Math.floor(((i + 0.5) * gsd) / span)));
  const rows = labels.length / columns;
  for (let pass = 0; pass < 6; pass++) {
    let changes = 0;
    for (const dir of [1, -1]) {
      for (let row = 0; row < h; row++) {
        const y = dir === 1 ? row : h - 1 - row,
          base = columns * Math.min(rows - 1, Math.floor(((y + 0.5) * gsd) / span));
        for (let k = 0; k < w; k++) {
          const x = dir === 1 ? k : w - 1 - k,
            i = y * w + x;
          if (z[i] === -9999) continue;
          const rise = gsd * caps[base + xs[x]];
          const a = k && z[i - dir] !== -9999 ? z[i - dir] : Infinity,
            b = row && z[i - dir * w] !== -9999 ? z[i - dir * w] : Infinity;
          const cap = Math.fround(Math.min(a, b) + rise);
          if (cap < z[i]) {
            z[i] = cap;
            changes++;
          }
        }
      }
    }
    if (!changes) break;
  }
}
