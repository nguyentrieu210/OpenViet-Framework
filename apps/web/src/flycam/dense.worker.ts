import { elevations, scaledGrid } from './quality';
import { createComputer } from './compute';
import { readPart, writePart } from './recovery';
import { stereo, sub, dot, pixels } from './stereo';
import type { Input, Dense, TerrainInput } from './dense';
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
  const candidates = views.map(() => [] as { score: number; other: number }[]);
  const lookup = new Map(views.map((v, i) => [v.index, i]));
  for (const [ia, ib, tracks] of pairs) {
    const i = lookup.get(ia),
      j = lookup.get(ib);
    if (i == null || j == null || tracks < 8) continue;
    const a = views[i],
      b = views[j],
      d = sub(b.center, a.center);
    const ratio = Math.hypot(...d) / depth;
    if (
      ratio < 0.015 ||
      ratio > 0.75 ||
      Math.abs(dot(d, a.r.slice(6))) > depth * ratio * 0.55 ||
      dot(a.r.slice(6), b.r.slice(6)) < 0.8
    )
      continue;
    const score = Math.log(1 + tracks) - 6 * Math.abs(ratio - 0.19);
    candidates[i].push({ score, other: j });
    candidates[j].push({ score, other: i });
  }
  const selected = new Map<string, [number, number]>();
  for (const [i, links] of candidates.entries()) {
    for (const { other: j } of links.sort((a, b) => b.score - a.score).slice(0, 2)) {
      const a = Math.min(i, j),
        b = Math.max(i, j);
      selected.set(a + '-' + b, [a, b]);
    }
  }
  if (!selected.size)
    throw Error('Thiếu cặp ảnh chung điểm có góc nhìn phù hợp để dựng dày. Bổ sung ảnh chồng phủ.');
  if (!mapped) return { selected };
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
  return { selected, grid: { left, top, gsd, width, height }, coarsened: gsd > nominal * 1.001 };
}

// Fill isolated holes only. A morphological opening estimates the visible
// ground envelope. Never turn an unobserved region into terrain.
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
  const ground = z.slice(),
    tmp = new Float32Array(z.length);
  function pass(
    src: Float32Array,
    dst: Float32Array,
    step: number,
    stride: number,
    extent: number,
    low: boolean,
  ) {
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
  return ground;
}

async function build(input: Input) {
  const { views, cam, points, strip } = input;
  const { selected, grid, coarsened } = plan(input);
  const z = grid ? new Float32Array(grid.width * grid.height).fill(missing) : undefined;
  const counts = z ? new Uint16Array(z.length) : undefined;
  const chunks: Blob[] = [];
  let count = 0,
    used = 0,
    completed = 0;
  const sample: number[][] = [];
  let data = new DataView(new ArrayBuffer(27 * 65536)),
    offset = 0;
  function flush() {
    if (offset) chunks.push(new Blob([data.buffer.slice(0, offset) as ArrayBuffer]));
    offset = 0;
  }
  let seed = 7;
  // Bound gross mismatches over repeating textures by the independently
  // registered height envelope. Local, unreferenced models have no up axis.
  const elevations = points.map((p) => p[2]);
  const floor = percentile(elevations, 0.002),
    ceiling = percentile(elevations, 0.998);
  const tolerance = Math.max((ceiling - floor) * 0.2, 15 * (grid?.gsd ?? 0));
  function emit(x: number, y: number, height: number, r: number, g: number, b: number) {
    if (grid && (height < floor - tolerance || height > ceiling + tolerance)) return;
    if (offset === data.byteLength) flush();
    data.setFloat64(offset, x, true);
    data.setFloat64(offset + 8, y, true);
    data.setFloat64(offset + 16, height, true);
    data.setUint8(offset + 24, r);
    data.setUint8(offset + 25, g);
    data.setUint8(offset + 26, b);
    offset += 27;
    fuse(x, y, height, r, g, b);
  }
  function fuse(x: number, y: number, height: number, r: number, g: number, b: number) {
    count++;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const pick = count <= 14000 ? count - 1 : Math.floor((seed * count) / 4294967296);
    if (pick < 14000) sample[pick] = [x, y, height, r, g, b];
    if (!grid || !z || !counts) return;
    const col = Math.floor((x - grid.left) / grid.gsd),
      row = Math.floor((grid.top - y) / grid.gsd);
    if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) return;
    const i = row * grid.width + col;
    if (!counts[i]) z[i] = height;
    else z[i] += (height - z[i]) / (counts[i] + 1);
    if (counts[i] < 65535) counts[i]++;
  }
  const computer = createComputer(input.threads, input.memory, input.useGPU);
  const decoded = new Map<number, Uint8ClampedArray>();
  const capacity = Math.max(
    2,
    Math.min(16, Math.floor((input.memory * 1048576) / (32 * cam.width * cam.height))),
  );
  async function image(index: number) {
    const existing = decoded.get(index);
    decoded.delete(index);
    if (decoded.size >= capacity) decoded.delete(decoded.keys().next().value!);
    const data = existing ?? (await pixels(views[index], cam));
    decoded.set(index, data);
    return data;
  }
  try {
    for (const [i, j] of selected.values()) {
      const part = 'pair:' + i + ':' + j;
      const cached = await readPart<Blob>(input.job, part);
      self.postMessage({
        progress: {
          label:
            (cached ? 'Khôi phục điểm dày · cặp ' : 'Dựng điểm dày · cặp ') +
            ++completed +
            '/' +
            selected.size,
          percent: 70 + (13 * completed) / selected.size,
        },
      });
      const a = views[i],
        b = views[j],
        before = count;
      if (cached) {
        if (cached.size % 27) throw Error('Dữ liệu điểm dày bị hỏng.');
        chunks.push(cached);
        for (let start = 0; start < cached.size; start += 27 * 65536) {
          const view = new DataView(await cached.slice(start, start + 27 * 65536).arrayBuffer());
          for (let k = 0; k < view.byteLength; k += 27)
            fuse(
              view.getFloat64(k, true),
              view.getFloat64(k + 8, true),
              view.getFloat64(k + 16, true),
              view.getUint8(k + 24),
              view.getUint8(k + 25),
              view.getUint8(k + 26),
            );
        }
      } else {
        const first = chunks.length;
        await stereo(computer, cam, a, b, await image(i), await image(j), points, strip, emit);
        if (input.job) {
          flush();
          await writePart(
            input.job,
            part,
            new Blob(chunks.slice(first)),
            'Điểm dày · ' + completed + '/' + selected.size + ' cặp',
          );
        }
      }
      if (count > before) used++;
    }
  } finally {
    computer.stop();
    decoded.clear();
  }
  flush();
  if (count < 1000) throw Error('Không đủ điểm dày khớp hai chiều. Kiểm tra độ phủ, độ nét và tiêu cự.');
  const header =
    'ply\nformat binary_little_endian 1.0\nelement vertex ' +
    count +
    '\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n';
  const cloud = new File([header, ...chunks], 'cloud.ply', { type: 'application/octet-stream' });
  return {
    cloud,
    count,
    sample,
    engines: [...computer.used],
    pairs: used,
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
      const ground = filter(z, grid.width, grid.height, grid.gsd);
      if (!z.some((v) => v !== missing)) throw Error('Điểm dày chưa tạo được vùng phủ liên tục.');
      self.postMessage({ result: { z, ground } }, { transfer: [z.buffer, ground.buffer] });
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
