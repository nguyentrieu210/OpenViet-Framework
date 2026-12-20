import { resolveConflicts, fuseHeight, spanGaps, laneLimit } from './blocks';
import { elevations, fillHoles, scaledGrid } from './quality';
import { hash } from './photos';
import { Voxels, sub, dot } from './stereo';
import type { Setup } from './pair.worker';
import { densePairs, sharedPhotos, type Input, type Dense, type TerrainInput } from './dense';
const missing = -9999;
function percentile(a: number[], q: number) {
  return a.sort((a, b) => a - b)[Math.floor((a.length - 1) * q)];
}

function plan({ points, views, cam, pairs, memory, mapped }: Input) {
  const depth = percentile(
    views.map((v) =>
      percentile(
        points.slice(0, 500).map((p) => dot(sub(p, v.center), v.r.slice(6))),
        0.5,
      ),
    ),
    0.5,
  );
  if (!(depth > 0)) throw Error('Không xác định được chiều sâu vùng chụp.');
  const selected = densePairs(views, pairs, depth, cam);
  if (!selected.size) throw Error('Thiếu cặp ảnh chung điểm có góc nhìn phù hợp để dựng dày. Bổ sung ảnh chồng phủ.');
  // SPEC 116 FR-1165: fuse within 1.5 cells; depth noise across pairs otherwise stacks voxels.
  if (!mapped) return { selected, voxel: (1.5 * depth) / cam.focal };
  // Estimate ground spacing from camera range, then account for grid memory and canvas size.
  const bounds = [0, 1].map((k) => {
    const a = points.map((p) => p[k]),
      lo = percentile(a, 0.002),
      hi = percentile(a, 0.998),
      pad = (hi - lo) * 0.06;
    return [lo - pad, hi + pad];
  });
  const [[left, right], [bottom, top]] = bounds;
  const w = right - left,
    h = top - bottom;
  const nominal = depth / cam.focal;
  const cells = Math.min((memory * 1048576) / 72, 48000000);
  const gsd = Math.max(nominal, Math.sqrt((w * h) / cells), w / 16000, h / 16000);
  const width = Math.ceil(w / gsd),
    height = Math.ceil(h / gsd);
  if (!(width > 0 && height > 0 && Number.isFinite(gsd))) throw Error('Kiểm tra phạm vi và đơn vị của mốc.');
  return { selected, grid: { left, top, gsd, width, height }, coarsened: gsd > nominal * 1.001, voxel: 1.5 * gsd };
}

// Fill isolated holes only: the median, then holes within 8 cells of a value (SPEC 116 FR-1168).
// A morphological opening estimates the visible ground envelope. Never turn a large unobserved region into terrain.
function filter(z: Float32Array, w: number, h: number, gsd: number) {
  const smooth = new Float32Array(z.length).fill(missing);
  const values: number[] = [];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      values.length = 0;
      for (let a = -w; a <= w; a += w)
        for (let b = -1; b <= 1; b++) if (z[i + a + b] !== missing) values.push(z[i + a + b]);
      if (values.length >= (z[i] === missing ? 5 : 3)) {
        values.sort((a, b) => a - b);
        smooth[i] = values[values.length >> 1];
      }
    }
  z.set(smooth);
  let before = 0;
  for (const v of z) if (v !== missing) before++;
  fillHoles(z, w, h);
  if (gsd < 0.25) spanGaps(z, w, h, gsd);
  const ground = z.slice(),
    tmp = new Float32Array(z.length);
  function pass(src: Float32Array, dst: Float32Array, step: number, stride: number, extent: number, low: boolean) {
    for (let i = 0; i < src.length; i++) {
      let v = src[i];
      if (v !== missing) {
        const pos = Math.floor(i / stride) % extent;
        for (let k = -1; k <= 1; k += 2) {
          if (pos + k * step < 0 || pos + k * step >= extent) continue;
          const t = src[i + k * step * stride];
          if (t !== missing) v = low ? Math.min(v, t) : Math.max(v, t);
        }
      }
      dst[i] = v;
    }
  }
  const radius = Math.min(96, Math.max(2, Math.round(6 / gsd)));
  const steps = [];
  for (let s = 1; s <= radius; s *= 2) steps.push(s);
  for (const low of [true, false]) {
    for (const step of low ? steps : steps.slice().reverse()) {
      pass(ground, tmp, step, 1, w, low);
      pass(tmp, ground, step, w, h, low);
    }
  }
  for (let i = 0; i < z.length; i++) if (z[i] !== missing) ground[i] = Math.min(ground[i], z[i]);
  return { ground, before };
}

type Lane = { points: Float64Array; colors: Uint8Array; engines: string[] };
async function build(input: Input) {
  const { views, cam, points, strip } = input;
  const { selected, grid, coarsened, voxel } = plan(input);
  const z = grid ? new Float32Array(grid.width * grid.height).fill(missing) : undefined;
  const counts = z ? new Uint16Array(z.length) : undefined;
  // Audit every 16th DSM cell across distinct pairs, excluding observations
  // repeated by the same pair. No full additional depth map per source.
  const lastPair = z ? new Uint32Array(Math.ceil(z.length / 16)) : undefined;
  const other = z && input.memory >= 3072 && cam.width >= 2400 ? new Float32Array(z.length).fill(NaN) : undefined;
  const consistency = { tested: 0, outliers: 0 };
  // Bound gross mismatches over repeating textures by the independently
  // registered height envelope. Local, unreferenced models have no up axis.
  const elevations = points.map((p) => p[2]);
  const floor = percentile(elevations, 0.002),
    ceiling = percentile(elevations, 0.998);
  const tolerance = Math.max((ceiling - floor) * 0.2, 15 * (grid?.gsd ?? 0));
  // Additional baselines contribute to the height grid only. Do not grow
  // the PLY or evict observations from the original pair selection.
  const pairs = [...selected.values()];
  if (grid && cam.width >= 2400 && input.memory >= 3072) {
    const depth = percentile(
      views.map((v) =>
        percentile(
          points.slice(0, 500).map((p) => dot(sub(p, v.center), v.r.slice(6))),
          0.5,
        ),
      ),
      0.5,
    );
    const extra = densePairs(views, input.pairs, depth, cam, 3);
    // A fourth partner can rescue the outer strip. Bound added work.
    const fringe = densePairs(views, input.pairs, depth, cam, 4);
    for (const [key, pair] of fringe) {
      if (extra.size >= Math.ceil(views.length * 2.35)) break;
      if (
        pair.some((i) => {
          const [x, y] = views[i].center;
          const u = (x - grid.left) / (grid.gsd * grid.width),
            v = (grid.top - y) / (grid.gsd * grid.height);
          return Math.min(u, 1 - u, v, 1 - v) < 0.24;
        })
      )
        extra.set(key, pair);
    }
    for (const [key, pair] of extra) if (!selected.has(key)) pairs.push(pair);
  }
  // SPEC 116 FR-1165: pairs run in parallel lanes, about 48 bytes per pixel each. Their points
  // are fused in pair order, so the DSM and the cloud do not depend on which lane ends first.
  const lanes = Math.max(
    1,
    Math.min(input.threads, pairs.length, Math.floor((input.memory * 1048576) / (48 * cam.width * cam.height))),
  );
  const slots: ({ promise: Promise<Lane>; resolve: (v: Lane) => void; reject: (e: unknown) => void } | undefined)[] =
    pairs.map(() => {
      let resolve!: (v: Lane) => void, reject!: (e: unknown) => void;
      const promise = new Promise<Lane>((a, b) => ((resolve = a), (reject = b)));
      promise.catch(() => {});
      return { promise, resolve, reject };
    });
  const pool = Array.from({ length: lanes }, (_, lane) => {
    const worker = new Worker(new URL('./pair.worker.ts', import.meta.url), { type: 'module' });
    worker.postMessage({
      cam,
      points,
      strip,
      memory: input.memory / lanes,
      threads: lanes > 1 ? 1 : input.threads,
      useGPU: input.useGPU && lane === 0,
      envelope: grid ? [floor - tolerance, ceiling + tolerance] : undefined,
    } satisfies Setup);
    return worker;
  });
  let next = 0,
    consumed = 0;
  const waiting: (() => void)[] = [];
  // An eighth of the memory budget holds decoded photos that later pairs need.
  const photos = sharedPhotos(
    pairs.map(([i, j]) => [views[i].index, views[j].index]),
    Math.floor((input.memory * 1048576) / 8 / (4 * cam.width * cam.height)),
  );
  Promise.all(
    pool.map(async (worker, lane) => {
      while (next < pairs.length) {
        // Only throttle before reserving a job. The first lane always runs,
        // so memory pressure cannot deadlock the ordered fusion queue.
        const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } })
          .memory;
        if (memory && lane >= laneLimit(lanes, memory.usedJSHeapSize, memory.jsHeapSizeLimit)) {
          await new Promise<void>((r) => waiting.push(r));
          continue;
        }
        const k = next++;
        // Stay at most two rounds ahead of the fusion below.
        while (k >= consumed + lanes + (input.memory >= 8192 ? lanes : 1))
          await new Promise<void>((r) => waiting.push(r));
        const [i, j] = pairs[k];
        // Post right after take(): other lanes may wait for the photos it reserves.
        const given = await photos.take(views[i].index, views[j].index);
        slots[k]!.resolve(
          await new Promise<Lane>((resolve, reject) => {
            worker.onmessage = ({ data }) =>
              data.decoded != null
                ? photos.put(data.decoded, data.pixels)
                : data.error
                  ? reject(Error(data.error))
                  : resolve(data);
            worker.onerror = (e) => {
              e.preventDefault();
              reject(Error('Không dựng được điểm dày. Thử chế độ Tiết kiệm và kiểm tra RAM.'));
            };
            worker.postMessage(
              { a: views[i], b: views[j], pixels: given },
              given.flatMap((p) => (p ? [p.buffer] : [])),
            );
          }),
        );
      }
    }),
  ).catch((e) => slots.forEach((s) => s?.reject(e)));
  const fused = new Voxels(voxel, points[0].slice(0, 3));
  const engines = new Set<string>();
  let raw = 0,
    used = 0;
  try {
    for (const [k, slot] of slots.entries()) {
      const lane = await slot!.promise;
      // A fulfilled promise owns both transferred buffers until its slot is released.
      slots[k] = undefined;
      consumed++;
      waiting.splice(0).forEach((r) => r());
      self.postMessage({
        progress: {
          label: 'Dựng điểm dày · cặp ' + (k + 1) + '/' + pairs.length,
          percent: 70 + (13 * (k + 1)) / pairs.length,
        },
      });
      lane.engines.forEach((e) => engines.add(e));
      const { points: xyz, colors } = lane;
      const n = xyz.length / 3;
      if (n) used++;
      raw += n;
      for (let p = 0; p < 3 * n; p += 3) {
        const x = xyz[p],
          y = xyz[p + 1],
          height = xyz[p + 2];
        if (k < selected.size) fused.add(x, y, height, colors[p], colors[p + 1], colors[p + 2]);
        if (!grid || !z || !counts) continue;
        const col = Math.floor((x - grid.left) / grid.gsd),
          row = Math.floor((grid.top - y) / grid.gsd);
        if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) continue;
        const i = row * grid.width + col;
        if (k >= selected.size && counts[i] >= 2) continue;
        if (lastPair && !(i & 15) && lastPair[i >> 4] !== k + 1) {
          if (lastPair[i >> 4]) {
            consistency.tested++;
            if (Math.abs(height - z[i]) > Math.max(0.25, grid.gsd * 12)) consistency.outliers++;
          }
          lastPair[i >> 4] = k + 1;
        }
        if (other) {
          fuseHeight(z, counts, other, i, height, Math.max(0.25, grid.gsd * 12));
          continue;
        }
        if (!counts[i]) z[i] = height;
        else {
          // After initial support, limit the leverage of inconsistent stereo samples.
          const limit = counts[i] >= 3 ? Math.max(0.25, grid.gsd * 12) : Infinity;
          z[i] += Math.min(limit, Math.max(-limit, height - z[i])) / (counts[i] + 1);
        }
        if (counts[i] < 65535) counts[i]++;
      }
    }
  } finally {
    pool.forEach((w) => w.terminate());
  }
  const conflicts =
    other && z && grid ? resolveConflicts(z, other, grid.width, Math.max(0.25, grid.gsd * 12)) : undefined;
  if (raw < 1000) throw Error('Không đủ điểm dày khớp hai chiều. Kiểm tra độ phủ, độ nét và tiêu cự.');
  const chunks: Blob[] = [],
    sample: number[][] = [],
    data = new DataView(new ArrayBuffer(27 * 65536));
  let offset = 0,
    count = 0,
    seed = 7;
  const flush = () => {
    if (offset) chunks.push(new Blob([new Uint8Array(data.buffer, 0, offset)]));
    offset = 0;
  };
  fused.forEach((x, y, height, r, g, b) => {
    if (offset === data.byteLength) flush();
    data.setFloat64(offset, x, true);
    data.setFloat64(offset + 8, y, true);
    data.setFloat64(offset + 16, height, true);
    data.setUint8(offset + 24, r);
    data.setUint8(offset + 25, g);
    data.setUint8(offset + 26, b);
    offset += 27;
    count++;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const pick = count <= 14000 ? count - 1 : Math.floor((seed * count) / 4294967296);
    if (pick < 14000) sample[pick] = [x, y, height, r, g, b];
  });
  flush();
  const header =
    'ply\nformat binary_little_endian 1.0\nelement vertex ' +
    count +
    '\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n';
  const cloud = new File([header, ...chunks], 'cloud.ply', { type: 'application/octet-stream' });
  return {
    cloud,
    // SPEC 116 FR-1166: hashed here, where the cloud was written, never on the main thread.
    hash: await hash(cloud),
    count,
    sample,
    consistency,
    conflicts,
    engines: [...engines],
    pairs: used,
    extraPairs: pairs.length - selected.size,
    observed: z ? z.reduce((n, v) => n + Number(v !== missing), 0) / z.length : undefined,
    grid,
    z,
    coarsened,
  } satisfies Dense;
}
self.onmessage = async (e: MessageEvent<Input | TerrainInput>) => {
  try {
    if ('elevations' in e.data) {
      const { elevations: src, base, factor } = e.data;
      const grid = scaledGrid(base, factor);
      const z = elevations(src, base, factor);
      const { ground, before } = filter(z, grid.width, grid.height, grid.gsd);
      if (!z.some((v) => v !== missing)) throw Error('Điểm dày chưa tạo được vùng phủ liên tục.');
      self.postMessage({ result: { z, ground, before } }, { transfer: [z.buffer, ground.buffer] });
      return;
    }
    const result = await build(e.data);
    (self as unknown as { postMessage: (v: unknown, t: Transferable[]) => void }).postMessage(
      { result },
      result.z ? [result.z.buffer] : [],
    );
  } catch (e) {
    self.postMessage({
      error: e instanceof RangeError ? 'Thiếu bộ nhớ dựng điểm dày. Chọn Tiết kiệm rồi chạy lại.' : String(e),
    });
  }
};
