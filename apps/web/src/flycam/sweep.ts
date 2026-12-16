import { binary } from './simd.generated';
export type Tile = { left: Uint32Array; right: Uint32Array; w: number; h: number; lo: number; hi: number };
export const planes = (data: Uint16Array, n: number, step = n) =>
  Array.from({ length: 6 }, (_, i) => data.subarray(i * step, i * step + n));
export function blank(n: number) {
  const data = new Uint16Array(n * 6);
  data.fill(65535, 0, n * 4);
  return data;
}
type Kernel = {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  sweep: (l: number, r: number, o: number, w: number, h: number, lo: number, hi: number) => void;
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
export function vector(t: Tile) {
  const k = simd();
  if (!k) throw Error('SIMD unavailable');
  const { left, right, w, h, lo, hi } = t;
  const n = w * h,
    step = n + 8;
  const a = Number(k.__heap_base.value),
    b = a + left.byteLength + 32,
    out = b + right.byteLength + 32;
  const needed = out + 2 * (step * 8 + 6 * (w + 16));
  const m = k.memory;
  if (m.buffer.byteLength < needed) m.grow(Math.ceil((needed - m.buffer.byteLength) / 65536));
  new Uint32Array(m.buffer, a, left.length).set(left);
  new Uint32Array(m.buffer, b, right.length).set(right);
  const state = new Uint16Array(m.buffer, out, step * 8);
  state.fill(65535);
  state.fill(0, 4 * step, 6 * step);
  k.sweep(a, b, out, w, h, lo, hi);
  const result = new Uint16Array(n * 6);
  planes(state, n, step).forEach((p, i) => result.set(p, i * n));
  return result;
}

function hamming(n: number) {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
// Scalar reference and compatibility path. The low byte carries luminance.
// The remaining 24 bits are the Census comparisons except the center bit.
export function scalar({ left, right, w, h, lo, hi }: Tile) {
  const n = w * h,
    data = blank(n);
  const [cost, next, minus, plus, win, reverse] = planes(data, n);
  const prev = new Uint16Array(n).fill(65535),
    backCost = new Uint16Array(n).fill(65535);
  const sums = new Int32Array(w),
    ring = new Uint8Array(w * 5);
  for (let d = lo; d <= hi; d++) {
    sums.fill(0);
    ring.fill(0);
    for (let y = 0; y < h + 4; y++) {
      const slot = (y % 5) * w;
      let score = 0;
      for (let x = d + 2; x < w - 2; x++) {
        const i = y * w + x,
          a = left[i],
          b = right[i - d];
        const value =
          !a || !b ? 42 : hamming((a ^ b) >>> 8) + Math.min(12, Math.abs((a & 255) - (b & 255)) >> 2);
        sums[x] += value - ring[slot + x];
        ring[slot + x] = value;
        score += sums[x];
        if (x >= d + 7) score -= sums[x - 5];
        if (y < 4 || x < d + 6) continue;
        const p = (y - 4) * w + x - 2,
          q = p - d;
        if (score < backCost[q]) {
          backCost[q] = score;
          reverse[q] = d;
        }
        if (win[p] === d - 1) plus[p] = score;
        if (score < cost[p]) {
          next[p] = cost[p];
          cost[p] = score;
          win[p] = d;
          minus[p] = prev[p];
          plus[p] = 65535;
        } else if (score < next[p]) next[p] = score;
        prev[p] = score;
      }
    }
  }
  return data;
}
