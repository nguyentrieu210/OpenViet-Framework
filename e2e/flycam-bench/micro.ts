// Kernel micro-benchmarks behind the Flycam web pipeline. Each case runs 3 times; the
// driver (e2e/flycam.micro.mjs) reports the median. Nothing here changes app code.
import { vector, scalar, type Tile } from '../../apps/web/src/flycam/sweep';
import { createComputer } from '../../apps/web/src/flycam/compute';
import { gpuSweep } from '../../apps/web/src/flycam/webgpu';
import { SiftMatcher } from '../../apps/web/node_modules/colmap-wasm/dist/sift-matcher.js';
import { sha256 } from '../../apps/web/node_modules/@noble/hashes/esm/sha2.js';

type Row = { case: string; ms: number[]; note?: string };
const rows: Row[] = [];
async function time(name: string, f: () => unknown, reps = 3, note?: string) {
  const ms: number[] = [];
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    await f();
    ms.push(performance.now() - t);
  }
  rows.push({ case: name, ms, note });
  return ms;
}
let s = 42;
const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);

// Strip as dense.worker sends it: 1800 px rectified row, 768-row strip, 71 disparities.
function tile(w: number, h: number, lo: number, hi: number): Tile {
  const row = () => Uint32Array.from({ length: w * (h + 4) }, () => (rand() % 7 ? rand() | 1 : 0));
  return { w, h, left: row(), right: row(), lo, hi };
}
const copy = (t: Tile): Tile => ({ ...t, left: t.left.slice(), right: t.right.slice() });

async function sweep(o: { gpu: boolean }) {
  const t = tile(1800, 768, 130, 200);
  await time('sweep JS scalar 1 thread', () => scalar(t), 1);
  await time('sweep WASM SIMD 1 thread', () => vector(t));
  for (const n of [4, 8]) {
    const c = createComputer(n, 8192, false);
    await c.run(copy(t)); // warm the pool
    await time('sweep WASM SIMD workers x' + n, () => c.run(copy(t)), 3, [...c.used].join());
    c.stop();
  }
  if (o.gpu) {
    const g = await gpuSweep();
    if (g) {
      await g.run(copy(t));
      await time('sweep WebGPU (SwiftShader) raw run', () => g.run(copy(t)));
      g.close();
    }
  }
}

function descriptors(n: number) {
  return Uint8Array.from({ length: n * 128 }, () => rand() & 127);
}
async function matching(o: { gpu: boolean }) {
  for (const n of [1400, 2400, 4096]) {
    const x = descriptors(n),
      y = descriptors(n);
    const worker = new Worker(new URL('../../apps/web/src/flycam/matcher.worker.ts', import.meta.url), {
      type: 'module',
    });
    const once = () =>
      new Promise((r) => {
        worker.onmessage = r;
        worker.postMessage({ x, y });
      });
    await once();
    await time('match JS worker 1 pair ' + n + 'x' + n, once);
    worker.terminate();
  }
  if (o.gpu && (navigator as Navigator & { gpu?: GPU }).gpu) {
    try {
      const m = await SiftMatcher.create();
      const desc = Array.from({ length: 10 }, () => descriptors(2400));
      const pairs: [number, number][] = [];
      for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10 && pairs.length < 24; b++) pairs.push([a, b]);
      await m.match(desc, pairs.slice(0, 2));
      await time('match WebGPU (SwiftShader) 24 pairs 2400', () => m.match(desc, pairs), 3, 'per pair = ms/24');
      m.destroy();
    } catch (e) {
      rows.push({ case: 'match WebGPU', ms: [], note: String(e) });
    }
  }
}

async function images(file: File) {
  const close = (b: ImageBitmap) => b.close();
  await time('decode full 4000x3000', async () => close(await createImageBitmap(file)));
  await time('decode resize to 1800 (resizeQuality high)', async () =>
    close(await createImageBitmap(file, { resizeWidth: 1800, resizeHeight: 1350, resizeQuality: 'high' })),
  );
  await time('decode resize to 128 (inspectPhoto)', async () =>
    close(await createImageBitmap(file, { resizeWidth: 128 })),
  );
  // browser.ts features path: full decode, canvas resize, JPEG re-encode.
  await time('browser.ts resize+JPEG re-encode 1800', async () => {
    const image = await createImageBitmap(file);
    const canvas = new OffscreenCanvas(1800, 1350);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, 1800, 1350);
    image.close();
    await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.96 });
  });
  // stereo.ts pixels(): full decode, resize, getImageData.
  await time('stereo.ts pixels() 1800', async () => {
    const image = await createImageBitmap(file);
    const ctx = new OffscreenCanvas(1800, 1350).getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, 1800, 1350);
    image.close();
    ctx.getImageData(0, 0, 1800, 1350);
  });
  await time('crypto.subtle sha256 of photo', async () =>
    crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
  );
}

async function hashing() {
  const blob = new Blob(Array.from({ length: 32 }, () => new Uint8Array(8 << 20).fill(rand() & 255)));
  await time('noble sha256 256 MiB, 8 MiB chunks (photos.ts hash)', async () => {
    const d = sha256.create();
    for (let i = 0; i < blob.size; i += 8 << 20) d.update(new Uint8Array(await blob.slice(i, i + (8 << 20)).arrayBuffer()));
    d.digest();
  });
  await time('crypto.subtle sha256 256 MiB one buffer', async () =>
    crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
  );
}

async function idb() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('micro-' + Math.random(), 1);
    r.onupgradeneeded = () => r.result.createObjectStore('parts');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const value = { a: 1, b: 2, ia: new Uint32Array(400), ib: new Uint32Array(400) };
  for (const durability of ['strict', 'relaxed'] as const) {
    let k = 0;
    await time('IndexedDB 100 single-part tx ' + durability, async () => {
      for (let i = 0; i < 100; i++)
        await new Promise((resolve, reject) => {
          const tx = db.transaction('parts', 'readwrite', { durability });
          tx.objectStore('parts').put(value, durability + k++);
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
    });
  }
  // Dense pair checkpoints are tens of MB each.
  const big = new Blob([new Uint8Array(8 << 20).fill(7)]);
  let k = 0;
  await time('IndexedDB 10 x 8 MiB Blob tx strict', async () => {
    for (let i = 0; i < 10; i++)
      await new Promise((resolve, reject) => {
        const tx = db.transaction('parts', 'readwrite', { durability: 'strict' });
        tx.objectStore('parts').put(big, 'big' + (k++ % 10));
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
  });
  db.close();
}

async function micro(o: { gpu: boolean; only?: string }) {
  rows.length = 0;
  const file = document.querySelector('input')!.files![0];
  const all = { sweep: () => sweep(o), matching: () => matching(o), images: () => images(file), hashing, idb };
  for (const [k, f] of Object.entries(all)) if (!o.only || o.only.split(',').includes(k)) await f();
  const nav = navigator as Navigator & { gpu?: GPU; deviceMemory?: number };
  rows.push({
    case: 'navigator',
    ms: [],
    note: `hardwareConcurrency ${nav.hardwareConcurrency}, deviceMemory ${nav.deviceMemory}, crossOriginIsolated ${crossOriginIsolated}`,
  });
  return { rows, gpu: !!(await nav.gpu?.requestAdapter().catch(() => null)) };
}
(window as unknown as { micro: typeof micro }).micro = micro;
document.body.dataset.ready = '1';
