// Flycam browser pipeline benchmark page. Runs processBrowser exactly as the
// hosted app does and records what the main thread sees. CPU and memory of
// every Chromium thread are sampled outside the page by e2e/flycam.bench.mjs.
import { processBrowser } from '../../apps/web/src/flycam/browser';
import { inspectPhoto, type Photo } from '../../apps/web/src/flycam/photos';
import { begin } from '../../apps/web/src/flycam/recovery';
import { defaults, type Params } from '../../apps/web/src/flycam/project';
import * as quality from '../../apps/web/src/flycam/quality';

type Event = { t: number; d: number; kind: string; bytes?: number; note?: string };
const marks: { t: number; label: string }[] = [];
const mark = (label: string) => marks.push({ t: performance.now(), label });
const events: Event[] = [];
const log = (kind: string, t: number, d: number, bytes?: number, note?: string) =>
  events.push({ t, d, kind, bytes, note });

new PerformanceObserver((list) => {
  for (const e of list.getEntries()) log('longtask', e.startTime, e.duration);
}).observe({ type: 'longtask', buffered: true });

// A 20 ms heartbeat. Any extra delay is time the page could not respond to input.
let beat = performance.now();
setInterval(() => {
  const now = performance.now();
  if (now - beat > 70) log('lag', beat, now - beat - 20);
  beat = now;
}, 20);

// Bytes the structured clone copies: typed arrays not in the transfer list,
// plain arrays at 8 bytes per number. Blobs and Files pass by reference.
function cloned(v: unknown, moved: Set<unknown>, depth = 0): number {
  if (v == null || depth > 6) return 0;
  if (typeof v === 'number') return 8;
  if (typeof v === 'string') return 2 * v.length;
  if (typeof v !== 'object' || v instanceof Blob) return 0;
  if (ArrayBuffer.isView(v)) return moved.has(v.buffer) ? 0 : v.byteLength;
  if (v instanceof ArrayBuffer) return moved.has(v) ? 0 : v.byteLength;
  let sum = 0;
  for (const x of v instanceof Map ? v.values() : Object.values(v)) sum += cloned(x, moved, depth + 1);
  return sum;
}
const post = Worker.prototype.postMessage;
Worker.prototype.postMessage = function (this: Worker, message: unknown, options?: unknown) {
  const list = (Array.isArray(options) ? options : (options as StructuredSerializeOptions)?.transfer) ?? [];
  const t = performance.now();
  const bytes = cloned(message, new Set(list));
  const r = post.call(this, message, options as Transferable[]);
  log('post', t, performance.now() - t, bytes);
  return r;
};
// Stage notices arrive after the first unit of work. Mark the true start when
// the stage's first worker is created, and log every worker's lifetime.
const Native = window.Worker;
window.Worker = class extends Native {
  name: string;
  born = performance.now();
  constructor(url: string | URL, options?: WorkerOptions) {
    super(url, options);
    this.name = String(url).split('/').pop()!.replace(/-[\w-]{8}\.js$/, '');
    const seen = (re: RegExp) => marks.some((m) => re.test(m.label));
    if (this.name === 'matcher.worker' && !seen(/^Ghép điểm/)) mark('Ghép điểm · bắt đầu');
    if (this.name === 'dense.worker' && !seen(/điểm dày/)) mark('Dựng điểm dày · bắt đầu');
    log('worker', this.born, 0, 0, this.name);
  }
  terminate() {
    log('worker-life', this.born, performance.now() - this.born, 0, this.name);
    super.terminate();
  }
};

// Main-thread image work in browser.ts, surface.ts and photos.ts.
const bitmap = globalThis.createImageBitmap.bind(globalThis) as (...a: unknown[]) => Promise<ImageBitmap>;
(globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap = async (...a: unknown[]) => {
  const t = performance.now();
  try {
    return await bitmap(...a);
  } finally {
    log('decode', t, performance.now() - t, (a[0] as Blob)?.size);
  }
};
const encode = OffscreenCanvas.prototype.convertToBlob;
OffscreenCanvas.prototype.convertToBlob = async function (this: OffscreenCanvas, o?: ImageEncodeOptions) {
  const t = performance.now();
  try {
    return await encode.call(this, o);
  } finally {
    log('encode', t, performance.now() - t, this.width * this.height);
  }
};
const ctx = OffscreenCanvasRenderingContext2D.prototype;
for (const name of ['drawImage', 'getImageData', 'putImageData'] as const) {
  const f = ctx[name] as (...a: unknown[]) => unknown;
  (ctx as unknown as Record<string, unknown>)[name] = function (this: unknown, ...a: unknown[]) {
    const t = performance.now();
    try {
      return f.apply(this, a);
    } finally {
      log(name, t, performance.now() - t);
    }
  };
}
// Autosave: every read-write IndexedDB transaction from creation to commit.
const transaction = IDBDatabase.prototype.transaction;
IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...a: Parameters<typeof transaction>) {
  const tx = transaction.apply(this, a);
  if (a[1] === 'readwrite') {
    const t = performance.now();
    tx.addEventListener('complete', () => log('idb-write', t, performance.now() - t));
  } else {
    const t = performance.now();
    tx.addEventListener('complete', () => log('idb-read', t, performance.now() - t));
  }
  return tx;
} as typeof transaction;

export type Options = {
  profile?: Partial<Params['profile']>;
  ref?: Partial<Params['ref']>;
  autosave?: boolean;
  phase?: 'auto' | 'align';
};
async function bench(o: Options) {
  marks.length = events.length = 0;
  const files = [...document.querySelector('input')!.files!];
  mark('Kiểm tra ảnh');
  // Same per-photo admission check as HostedFlycam when photos are added.
  const seen = new Map<string, number>(),
    photos: Photo[] = [];
  for (const [i, f] of files.entries()) photos.push(await inspectPhoto(f, seen, i));
  const params: Params = {
    ...defaults,
    name: 'bench',
    ref: { ...defaults.ref, mode: 'gps', ...o.ref },
    profile: { ...defaults.profile, ...o.profile },
  };
  const phase = o.phase ?? 'auto';
  let key;
  if (o.autosave) {
    mark('Lưu ảnh tự lưu');
    const id = crypto.randomUUID();
    const job = await begin('bench', phase, { photos, params }, id);
    key = { id, owner: 'bench', revision: job.revision };
  }
  mark('Tìm điểm · bắt đầu');
  const { run } = await processBrowser(
    photos,
    params,
    phase,
    undefined,
    new AbortController().signal,
    (p) => mark(p.label),
    undefined,
    key,
  );
  mark('END');
  const r = run.report;
  // Decoded DEM cells, comparable across the old single strip (main) and the tiled layout.
  const read = (quality as { readTiff?: (f: Blob) => Promise<{ z: Float32Array }> }).readTiff;
  const cells = async (f: Blob) => (read ? (await read(f)).z : new Float32Array(await f.slice(512).arrayBuffer()));
  const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (v) => v.toString(16).padStart(2, '0')).join('');
  const pixels: Record<string, string> = {};
  let ground: number | undefined;
  for (const name of ['dsm.tif', 'dtm.tif'])
    if (run.files.has(name)) {
      const z = await cells(run.files.get(name)!);
      pixels[name] = hex(await crypto.subtle.digest('SHA-256', z));
      if (name === 'dtm.tif') {
        // The synthetic ground plane lies at 50 m: the median DTM height checks the depth scale.
        const v = z.filter((h) => h > -9999).sort();
        ground = v[v.length >> 1];
      }
    }
  return {
    origin: performance.timeOrigin,
    cores: navigator.hardwareConcurrency,
    gpu: !!(await (navigator as Navigator & { gpu?: GPU }).gpu?.requestAdapter().catch(() => null)),
    marks,
    events,
    report: {
      registered: r.registered,
      total: r.total,
      ties: r.ties,
      error: r.error,
      dense: r.dense,
      densePairs: r.densePairs,
      denseEngines: r.denseEngines,
      grid: r.grid,
      orthoGrid: r.orthoGrid,
      coverage: r.coverage,
      // GPS or marker fit: camera residuals show how the block geometry changed.
      fit: r.fit,
      config: r.config,
      warnings: r.warnings,
      seconds: r.seconds,
      files: Object.fromEntries([...run.files].map(([k, f]) => [k, f.size])),
      // SHA-256 per product: equal PNG hashes mean equal pixels between two builds.
      hashes: r.files,
      stages: (r as { stages?: unknown }).stages,
      coverageBefore: (r as { coverageBefore?: number }).coverageBefore,
      pixels,
      ground,
    },
  };
}
(window as unknown as { bench: typeof bench }).bench = bench;
document.body.dataset.ready = '1';
