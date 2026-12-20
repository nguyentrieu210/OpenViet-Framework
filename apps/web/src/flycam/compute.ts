import { scalar, simd, sweepPlanes, rectifyVector, type Tile, planes } from './sweep';
import { gpuSweep } from './webgpu';

function slice(t: Tile, start: number, end: number): Tile {
  const copy = (a: Uint32Array) => a.slice(start * t.w, (end + 4) * t.w);
  return { ...t, h: end - start, left: copy(t.left), right: copy(t.right) };
}
function dispatch(worker: Worker, t: Tile) {
  return new Promise<Uint16Array>((resolve, reject) => {
    worker.onmessage = ({ data }) => (data instanceof Uint16Array ? resolve(data) : reject(Error('SIMD')));
    worker.onerror = (e) => {
      e.preventDefault();
      reject(Error('Worker'));
    };
    worker.onmessageerror = () => reject(Error('Transfer'));
    worker.postMessage(t, [t.left.buffer, t.right.buffer]);
  });
}
export function createComputer(threads: number, memory: number, useGPU: boolean) {
  const pool: Worker[] = [];
  const max = Math.max(1, Math.min(threads, Math.floor(memory / 256)));
  let gpu: Awaited<ReturnType<typeof gpuSweep>>,
    tryGPU = useGPU;
  let parallel = true;
  const used = new Set<string>();
  function stop() {
    for (const worker of pool) worker.terminate();
    pool.length = 0;
    gpu?.close();
    gpu = undefined;
  }
  async function run(t: Tile) {
    if (tryGPU) {
      tryGPU = false;
      try {
        gpu = await gpuSweep();
      } catch {
        gpu = undefined;
      }
    }
    const n = t.w * t.h;
    if (gpu) {
      try {
        // Bound submission duration even for wide disparity ranges.
        const cap = Math.max(4, Math.min(256, Math.floor(12000000 / (t.w * (t.hi - t.lo + 1)) / 4) * 4));
        let rows = Math.min(64, cap);
        const output = new Uint16Array(6 * n),
          dest = planes(output, n);
        for (let y = 0; y < t.h;) {
          const started = performance.now();
          const tile = slice(t, y, Math.min(t.h, y + rows));
          const data = await gpu.run(tile);
          planes(data, t.w * tile.h).forEach((p, i) => dest[i].set(p, t.w * y));
          y += tile.h;
          const elapsed = performance.now() - started;
          rows = Math.max(4, Math.min(cap, elapsed > 55 ? 4 * Math.floor(rows / 8) : elapsed < 16 ? rows * 2 : rows));
        }
        used.add('WebGPU');
        return output;
      } catch {
        stop();
      } // No partial GPU output escapes a failed strip.
    }
    const lanes = Math.min(max, Math.floor(t.h / 32));
    if (parallel && lanes > 1 && simd()) {
      try {
        while (pool.length < lanes)
          pool.push(new Worker(new URL('./sweep.worker.ts', import.meta.url), { type: 'module' }));
        const output = new Uint16Array(6 * n),
          dest = planes(output, n);
        await Promise.all(
          pool.slice(0, lanes).map(async (worker, i) => {
            const start = Math.floor((t.h * i) / lanes),
              end = Math.floor((t.h * (i + 1)) / lanes);
            const result = await dispatch(worker, slice(t, start, end));
            planes(result, t.w * (end - start)).forEach((p, k) => dest[k].set(p, t.w * start));
          }),
        );
        used.add('WASM SIMD × ' + lanes);
        return output;
      } catch {
        parallel = false;
        stop();
      }
    }
    if (simd()) {
      try {
        // SPEC 116 FR-1165: each disparity streams the whole tile, so slices of about 2 MiB of
        // sweep state stay in cache while pair lanes run side by side. Halo rows keep it exact.
        const rows = Math.max(16, Math.floor(2 ** 21 / (40 * t.w)));
        const output = new Uint16Array(6 * n),
          dest = planes(output, n);
        for (let start = 0; start < t.h; start += rows) {
          const end = Math.min(t.h, start + rows),
            rowsOf = (a: Uint32Array) => a.subarray(start * t.w, (end + 4) * t.w);
          // SPEC 116 T029: views in, planes out of module memory; no copies of the strip in between.
          sweepPlanes({ ...t, h: end - start, left: rowsOf(t.left), right: rowsOf(t.right) }).forEach((p, k) =>
            dest[k].set(p, t.w * start),
          );
        }
        used.add('WASM SIMD');
        return output;
      } catch {
        /* compatibility below */
      }
    }
    used.add('JavaScript');
    return scalar(t);
  }
  return { run, stop, used, rectify: rectifyVector };
}
export type Computer = ReturnType<typeof createComputer>;
