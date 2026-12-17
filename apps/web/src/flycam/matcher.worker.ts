import { binary } from './match.generated';
// Mutual SIFT matches on machines without WebGPU: best and second-best dot
// product in both directions (WASM SIMD, JavaScript fallback), then the ratio test.
type Nearest = { best: Int32Array; second: Int32Array; index: Int32Array };
const empty = (n: number): Nearest => ({
  best: new Int32Array(n),
  second: new Int32Array(n),
  index: new Int32Array(n).fill(-1),
});
function keep(t: Nearest, i: number, j: number, v: number) {
  if (v > t.best[i]) {
    t.second[i] = t.best[i];
    t.best[i] = v;
    t.index[i] = j;
  } else if (v > t.second[i]) t.second[i] = v;
}
// Reference and compatibility path. Compute each dot product once.
export function scalar(x: Uint8Array, y: Uint8Array) {
  const forward = empty(x.length / 128),
    reverse = empty(y.length / 128);
  for (let i = 0; i < x.length; i += 128) {
    for (let j = 0; j < y.length; j += 128) {
      let sum = 0;
      for (let k = 0; k < 128; k += 4) {
        sum +=
          x[i + k] * y[j + k] +
          x[i + k + 1] * y[j + k + 1] +
          x[i + k + 2] * y[j + k + 2] +
          x[i + k + 3] * y[j + k + 3];
      }
      keep(forward, i / 128, j / 128, sum);
      keep(reverse, j / 128, i / 128, sum);
    }
  }
  return [forward, reverse];
}
type Kernel = {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  match: (a: number, n: number, b: number, m: number, out: number) => void;
};
let kernel: Kernel | null | undefined;
export function simd() {
  if (kernel !== undefined) return kernel;
  try {
    const bytes = Uint8Array.from(atob(binary), (c) => c.charCodeAt(0));
    kernel = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Kernel;
  } catch {
    kernel = null;
  }
  return kernel;
}
// Rows are padded to an even count with zeros, which never beat the initial 0.
export function vector(x: Uint8Array, y: Uint8Array) {
  const k = simd();
  if (!k) throw Error('SIMD unavailable');
  const n = x.length / 128,
    m = y.length / 128,
    N = n + (n & 1),
    M = m + (m & 1);
  const a = Number(k.__heap_base.value),
    b = a + 256 * N,
    out = b + 256 * M;
  const needed = out + 12 * (N + M);
  if (k.memory.buffer.byteLength < needed)
    k.memory.grow(Math.ceil((needed - k.memory.buffer.byteLength) / 65536));
  const memory = k.memory.buffer;
  for (const [at, rows, data] of [
    [a, N, x],
    [b, M, y],
  ] as const) {
    const wide = new Int16Array(memory, at, 128 * rows);
    wide.set(data);
    wide.fill(0, data.length);
  }
  const table = new Int32Array(memory, out, 3 * (N + M));
  table.fill(0);
  table.fill(-1, 2 * N, 3 * N);
  table.fill(-1, 3 * N + 2 * M);
  k.match(a, N, b, M, out);
  const read = (start: number, rows: number, n: number): Nearest => ({
    best: table.slice(start, start + n),
    second: table.slice(start + rows, start + rows + n),
    index: table.slice(start + 2 * rows, start + 2 * rows + n),
  });
  return [read(0, N, n), read(3 * N, M, m)];
}
export function mutual([forward, reverse]: Nearest[]) {
  const angle = (v: number) => Math.acos(Math.min(1, v / 262144));
  const best = (t: Nearest, i: number) => {
    const a = angle(t.best[i]);
    return a <= 0.7 && a < 0.8 * angle(t.second[i]) ? t.index[i] : -1;
  };
  const ia: number[] = [],
    ib: number[] = [];
  for (let i = 0; i < forward.best.length; i++) {
    const j = best(forward, i);
    if (j >= 0 && best(reverse, j) === i) {
      ia.push(i);
      ib.push(j);
    }
  }
  return { ia: new Uint32Array(ia), ib: new Uint32Array(ib) };
}
// Each image's descriptors arrive once per worker; a pair sends only indices.
const images = new Map<number, Uint8Array>();
self.onmessage = ({
  data: { a, b, cache },
}: MessageEvent<{ a: number; b: number; cache: [number, Uint8Array][] }>) => {
  for (const [i, d] of cache) images.set(i, d);
  const x = images.get(a)!,
    y = images.get(b)!;
  const { ia, ib } = mutual(simd() ? vector(x, y) : scalar(x, y));
  (self as unknown as { postMessage: (v: unknown, t: Transferable[]) => void }).postMessage({ ia, ib }, [
    ia.buffer,
    ib.buffer,
  ]);
};
