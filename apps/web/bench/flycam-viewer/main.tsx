// Flycam result-viewer bench page (SPEC 116). Mounts the real ModelView, OrthoView, DemView and
// PhotoPane from the app with a synthetic large result and records first-view time, per-input
// handler time, input-to-second-frame latency, time until the view is no longer busy, long tasks,
// React commits and 2D/WebGL call counts in window.__bench. Driven by run.mjs; see README.md.
// A view marks itself busy with [data-busy] while a worker still loads; views without it are
// ready after two frames, so the same page measures main and the branch.
import { Profiler, useState, type ProfilerOnRenderCallback, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { DemView, ExportPane, ModelView, OrthoView, Report } from '../../src/flycam/Results';
import * as Workspace from '../../src/flycam/Workspace';
import { parseResult, type Result, type Run } from '../../src/flycam/results';
import * as Photos from '../../src/flycam/photos';
import type { Photo } from '../../src/flycam/photos';
import { defaults, openProject } from '../../src/flycam/project';
import '../../src/flycam/flycam.css';
import { glScene } from './gl-points';

const q = new URLSearchParams(location.search);
const mode = q.get('mode') ?? 'points';
const n = Number(q.get('n') ?? 7000);
type Ev = { type: string; handler: number; frame: number; settle?: number };
const B: Record<string, any> = ((window as any).__bench = { mode, n, commits: 0, renderMs: 0, events: [] as Ev[], long: [], calls: {} });

if (q.get('count')) {
  const wrap = (proto: any, names: string[]) => {
    for (const k of names) {
      const f = proto[k];
      proto[k] = function (this: unknown, ...a: unknown[]) {
        B.calls[k] = (B.calls[k] ?? 0) + 1;
        return f.apply(this, a);
      };
    }
  };
  wrap(CanvasRenderingContext2D.prototype, ['fillRect', 'fillText', 'clearRect', 'drawImage', 'putImageData']);
  wrap(WebGL2RenderingContext.prototype, ['drawArrays', 'drawElements', 'bufferData', 'bufferSubData', 'texImage2D']);
}
new PerformanceObserver((l) => {
  for (const e of l.getEntries()) B.long.push([e.startTime, e.duration]);
}).observe({ type: 'longtask' });

const host = document.getElementById('root')!;
const twoFrames = () => new Promise<number>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(performance.now()))));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
// One observer wakes every waiter when no view is busy; polling per input would load the main thread itself.
let waiters: (() => void)[] = [];
new MutationObserver(() => {
  if (waiters.length && !host.querySelector('[data-busy]')) for (const ok of waiters.splice(0)) ok();
}).observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-busy'] });
// Until no view is busy (worker loads, tile fetches), then two frames; capped so a stuck view still reports.
async function settled(t0: number, cap = 120e3) {
  const t = await twoFrames();
  if (!host.querySelector('[data-busy]')) return t - t0;
  await Promise.race([new Promise<void>((ok) => waiters.push(ok)), sleep(Math.max(0, cap - (performance.now() - t0)))]);
  return (await twoFrames()) - t0;
}
let start = 0;
for (const type of ['pointermove', 'wheel', 'click', 'keydown']) {
  addEventListener(type, () => (start = performance.now()), { capture: true });
  addEventListener(type, (e) => {
    if (type === 'pointermove' && !(e as PointerEvent).buttons) return;
    const t0 = start;
    const flip = mode === 'photos' ? flipped(t0, e) : undefined;
    const handler = performance.now() - t0;
    // Inputs follow each other after their frames, like a user dragging; settle (until the view is
    // complete, no [data-busy]) is filled in later and may span later inputs.
    void twoFrames().then(async (t) => {
      const e: Ev = { type, handler, frame: t - t0 };
      B.events.push(e);
      B.open = (B.open ?? 0) + 1;
      e.settle = await (flip ?? settled(t0, 10e3));
      B.open--;
    });
  });
}
const count: ProfilerOnRenderCallback = (_id, _phase, actual) => {
  B.commits++;
  B.renderMs += actual;
};
const root = createRoot(host);
const mount = (view: ReactNode) =>
  flushSync(() =>
    root.render(
      <Profiler id="view" onRender={count}>
        <div className="ov-fly" style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
          {view}
        </div>
      </Profiler>,
    ),
  );

function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const ground = (x: number, y: number) => 12 * Math.sin(x / 70) * Math.cos(y / 55) + 6 * Math.sin((x + y) / 23);
const round = (v: number) => Math.round(v * 1e6) / 1e6;
// 480 x 330 m survey in UTM metres (EPSG:32648), 176 cameras on a 16 x 11 grid 80 m above ground.
// run.mjs serves cloud.ply from the same ground model.
function synth(count: number, side = 8192): Result & { version: 1 } {
  const r = random(1);
  const points: number[][] = new Array(count);
  for (let i = 0; i < count; i++) {
    const x = r() * 480,
      y = r() * 330,
      g = Math.round(90 + 60 * r());
    points[i] = [round(500000 + x), round(1200000 - y), round(30 + ground(x, y) + (r() < 0.2 ? r() * 8 : 0)), Math.round(g * 0.8), g, Math.round(g * 0.6)];
  }
  const cameras = Array.from({ length: 176 }, (_, i) => ({
    index: i,
    center: [500000 + 15 + 30 * (i % 16), 1200000 - 15 - 30 * Math.floor(i / 16), 110 + r()],
  }));
  const grid = { left: 500000, top: 1200000, gsd: 480 / side, width: side, height: side };
  return {
    version: 1, id: 'bench', project: 'bench', source: 'bench', status: 'complete', colmap: 'bench',
    ties: count, error: 0.7, registered: 176, total: 176, unregistered: [], seconds: 1,
    config: { mode: 'web', memoryMiB: 4096, side: 3200, threads: 8, stage: 'full', pairs: 'all' },
    fit: { mode: 'gps', epsg: 32648 },
    grid, orthoGrid: grid, dsmRange: [18, 56], dtmRange: [18, 56],
    warnings: [], points, cameras, files: {},
  };
}
const sha = '0'.repeat(64);
// Blob storage keeps big files out of the renderer like a File from disk or IndexedDB.
const fetchFile = async (url: string, name: string, type: string) => new File([await (await fetch(url)).blob()], name, { type });
const run = (report: Result, files: Map<string, File>): Run => {
  report.files = Object.fromEntries([...files.keys()].map((f) => [f, sha]));
  return { report, files, local: false, webOrtho: files.has('ortho.tif') };
};

// mode=points: report sample only (sparse 7000, dense sample 14000). mode=ply: 14000-point
// preview plus a binary cloud.ply of n points; main only ever shows the preview.
async function points(ply: boolean) {
  const files = new Map<string, File>();
  if (ply) files.set('cloud.ply', await fetchFile('/ply/' + n + '.ply', 'cloud.ply', 'application/octet-stream'));
  const json = JSON.stringify(synth(ply ? 14000 : n));
  B.jsonMiB = json.length / 2 ** 20;
  await twoFrames();
  performance.mark('view-start');
  const t0 = performance.now();
  const report = parseResult(json, { id: 'bench', source: 'bench' });
  B.parseMs = performance.now() - t0;
  // First frame from the whole cloud: two frames after the status reads "Hiển thị x / y điểm".
  let cloud: number | undefined;
  const status = new MutationObserver(() => {
    if (/ \/ /.test(host.querySelector('.fly-hint')?.textContent ?? '')) status.disconnect(), void twoFrames().then((t) => (cloud = t - t0));
  });
  status.observe(host, { subtree: true, childList: true, characterData: true });
  mount(<ModelView run={run(report, files)} />);
  B.mountMs = performance.now() - t0;
  B.previewMs = (await twoFrames()) - t0;
  B.firstViewMs = await settled(t0);
  status.disconnect();
  B.cloudMs = cloud;
  B.status = host.querySelector('.fly-view')?.textContent?.slice(0, 300);
}

// mode=raster&pane=ortho|dsm&src=tif|png|strip|big. Every case also carries the PNG preview
// because the app opens the Ortho and DEM panes only when one exists.
async function raster() {
  const pane = q.get('pane') ?? 'ortho',
    src = q.get('src') ?? 'tif';
  const report = synth(7000);
  if (src === 'big') report.orthoGrid = { left: 500000, top: 1200000, gsd: 0.048, width: 10000, height: 9000 };
  const files = new Map<string, File>();
  const add = async (data: string, name: string) => files.set(name, await fetchFile('/data/' + data, name, name.endsWith('.png') ? 'image/png' : 'image/tiff'));
  if (src === 'big') await add('big.png', 'ortho.png');
  else if (pane === 'ortho') {
    await add('ortho.png', 'ortho.png');
    if (src !== 'png') await add(src === 'strip' ? 'ortho-strip.tif' : 'ortho.tif', 'ortho.tif');
  } else {
    await add('dsm.png', 'dsm.png');
    if (src !== 'png') await add(src === 'strip' ? 'dsm-strip.tif' : 'dsm.tif', 'dsm.tif');
  }
  await twoFrames();
  performance.mark('view-start');
  const t0 = performance.now();
  const r = run(report, files);
  mount(pane === 'ortho' ? <OrthoView run={r} /> : <DemView run={r} />);
  B.mountMs = performance.now() - t0;
  // main shows one <img> once an effect has set its URL; tiled views mark themselves [data-raster].
  while (!host.querySelector('[data-raster]') && !host.querySelector<HTMLImageElement>('.fly-raster img')?.complete) await sleep(5);
  B.firstViewMs = await settled(t0);
}

function Pane({ photos }: { photos: Photo[] }) {
  const [selected, select] = useState(0);
  const [filter, setFilter] = useState('Tất cả');
  // The default Dockview layout docks Photos at the bottom: 60% of the width, at most 300 px high.
  return (
    <div style={{ width: 864, height: 280 }}>
      <Workspace.PhotoPane photos={photos} visible={photos.map((_, i) => i)} selected={selected} select={select} filter={filter} setFilter={setFilter} summary={photos.length + ' ảnh'} />
    </div>
  );
}
// SPEC 116 FR-1169: PageDown flips the Photos grid by one page by script; the flip is done when
// every thumbnail in view has decoded, then two frames. It starts at the input: img.decode()
// resolves a frame after the request even for an image that is ready.
async function flipped(t0: number, e: Event) {
  const list = host.querySelector('.ov-fly-list')!;
  e.preventDefault();
  list.scrollTop += list.clientHeight;
  const box = list.getBoundingClientRect();
  const shown = [...list.querySelectorAll<HTMLImageElement>('img')].filter((i) => {
    const r = i.getBoundingClientRect();
    return r.bottom > box.top && r.top < box.bottom;
  });
  B.shown = (B.shown ?? 0) + shown.length;
  await Promise.race([Promise.all(shown.map((i) => i.decode().catch(() => {}))), sleep(10e3)]);
  B.thumbs = imported.filter((p) => (p as { thumb?: Blob }).thumb).length;
  return (await twoFrames()) - t0;
}
let imported: Photo[] = [];
// A spread namespace: main has neither export, and Rollup rejects a missing one read directly.
const { inspectPhotos, photoWorker } = { ...Photos, ...Workspace } as Record<string, any>;
// The 16 photo<i>.jpg made into `photos` files. Distinct trailing bytes after EOI keep every
// SHA-256 unique, like a real flight.
async function flight() {
  const total = Number(q.get('photos') ?? 176);
  const unique = await Promise.all(Array.from({ length: 16 }, async (_, i) => (await fetch('/data/photo' + i + '.jpg')).arrayBuffer()));
  return Array.from(
    { length: total },
    (_, i) => new File([unique[i % 16], new Uint8Array([i & 255, i >> 8])], 'DJI_' + String(i).padStart(4, '0') + '.JPG', { type: 'image/jpeg' }),
  );
}
// mode=photos: import as HostedFlycam.add (inspectPhotos in workers where the code has it, else
// inspectPhoto one by one as on main 6874b3f), then the Photos pane grid.
async function photos() {
  const files = await flight();
  const seen = new Map<string, number>();
  B.workers = inspectPhotos ? Math.max(2, Math.min(4, navigator.hardwareConcurrency - 1)) : 0;
  performance.mark('view-start');
  const t0 = performance.now();
  let list: Photo[] = [];
  if (inspectPhotos) list = await inspectPhotos(files, seen, 0, photoWorker);
  else for (const [i, f] of files.entries()) list.push(await Photos.inspectPhoto(f, seen, i));
  B.importMs = performance.now() - t0;
  B.photoMiB = files.reduce((s, f) => s + f.size, 0) / 2 ** 20;
  B.thumbKiB = list.reduce((s, p) => s + ((p as { thumb?: Blob }).thumb?.size ?? 0), 0) / 1024;
  // old=1: an autosave from before thumbnails; the pane makes them in a worker as tiles come near.
  if (q.get('old')) for (const p of list) delete (p as { thumb?: Blob }).thumb;
  imported = list;
  const t1 = performance.now();
  mount(<Pane photos={list} />);
  const loaded = () => [...host.querySelectorAll<HTMLImageElement>('.ov-fly-list img')].filter((i) => i.getBoundingClientRect().top < innerHeight);
  while (!loaded().every((i) => i.complete)) await sleep(5);
  B.firstViewMs = (await twoFrames()) - t1;
}

// mode=reopen (SPEC 116 FR-1169): the same photos saved as a web .ovfly (project.json and
// images/<i>.jpg) and reopened as HostedFlycam.load does. openProject gets photoWorker; main 010b7e6
// ignores it and inspects one by one on the page. Then the Photos pane: the first view waits for
// the tiles' images to exist and load.
async function reopen() {
  const files = await flight();
  const picked = (f: File, path: string) => Object.defineProperty(f, 'webkitRelativePath', { value: 'bench.ovfly/' + path });
  const photos = await Promise.all(files.map(async (f) => ({ sha256: await Photos.hash(f), name: f.name })));
  const json = JSON.stringify({ ...defaults, id: crypto.randomUUID(), version: 1, photos });
  const tree = [picked(new File([json], 'project.json'), 'project.json'), ...files.map((f, i) => picked(f, 'images/' + i + '.jpg'))];
  let spawned = 0;
  await twoFrames();
  performance.mark('view-start');
  const t0 = performance.now();
  const opened = await openProject(tree, () => {}, () => (spawned++, photoWorker()));
  B.reopenMs = performance.now() - t0;
  B.workers = spawned;
  B.photoMiB = files.reduce((s, f) => s + f.size, 0) / 2 ** 20;
  B.thumbKiB = opened.photos.reduce((s, p) => s + (p.thumb?.size ?? 0), 0) / 1024;
  imported = opened.photos;
  const t1 = performance.now();
  mount(<Pane photos={opened.photos} />);
  const loaded = () => [...host.querySelectorAll<HTMLImageElement>('.ov-fly-list img')].filter((i) => i.getBoundingClientRect().top < innerHeight);
  for (let l = loaded(); !l.length || !l.every((i) => i.complete); l = loaded()) await sleep(5);
  B.firstViewMs = (await twoFrames()) - t1;
  B.shown = loaded().length;
}

async function gl() {
  const report = synth(n);
  host.innerHTML =
    '<div class="ov-fly" style="height:100vh;display:flex;flex-direction:column"><div class="fly-view"><canvas></canvas></div></div>';
  await twoFrames();
  performance.mark('view-start');
  const t0 = performance.now();
  const all = [...report.points, ...report.cameras.map((c) => c.center)];
  const c = [0, 1, 2].map((k) => all.reduce((s, v) => s + v[k], 0) / all.length);
  const pos = new Float32Array(3 * n),
    rgb = new Uint8Array(3 * n),
    cams = new Float32Array(3 * report.cameras.length);
  report.points.forEach((p, i) => {
    for (let k = 0; k < 3; k++) {
      pos[3 * i + k] = p[k] - c[k];
      rgb[3 * i + k] = p[3 + k];
    }
  });
  report.cameras.forEach((v, i) => v.center.forEach((x, k) => (cams[3 * i + k] = x - c[k])));
  B.parseMs = performance.now() - t0;
  B.renderer = glScene(host.querySelector('canvas')!, pos, rgb, cams, !!q.get('finish'));
  B.mountMs = performance.now() - t0;
  B.firstViewMs = (await twoFrames()) - t0;
}

// mode=las&n=: cloud.las from an n-point cloud.ply through the export pane, timed until the download
// link is clicked; run.mjs saves the file and reads it with pdal when PDAL is set.
async function las() {
  const files = new Map([['cloud.ply', await fetchFile('/ply/' + n + '.ply', 'cloud.ply', 'application/octet-stream')]]);
  mount(<ExportPane run={run(synth(1000), files)} busy={false} start={() => {}} done={(s) => (B.done = s)} publishWeb={(() => {}) as never} />);
  const linked = new Promise<number>((ok) => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      if (this.download === 'cloud.las') ok(performance.now());
      return click.call(this);
    };
  });
  await twoFrames();
  performance.mark('view-start');
  const t0 = performance.now();
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('cloud.las'))!.click();
  B.lasMs = (await linked) - t0;
}

// mode=e2e&pane=photos: 40 small JPEGs inspected as HostedFlycam.add does, in the Photos pane;
// __bench.swap() then puts 40 other photos without thumbnails in the same tiles (an opened project).
async function photoTiles() {
  const jpeg = async (fill: string) => {
    const c = new OffscreenCanvas(64, 48),
      g = c.getContext('2d')!;
    g.fillStyle = fill;
    g.fillRect(0, 0, 64, 48);
    return c.convertToBlob({ type: 'image/jpeg' });
  };
  const [red, green] = await Promise.all([jpeg('#f00'), jpeg('#0f0')]);
  const files = Array.from({ length: 40 }, (_, i) => new File([red, new Uint8Array([i])], 'a' + i + '.jpg', { type: 'image/jpeg' }));
  mount(<Pane photos={await inspectPhotos(files, new Map(), 0, photoWorker)} />);
  B.swap = () => mount(<Pane photos={files.map((_, i) => ({ file: new File([green], 'b' + i + '.jpg', { type: 'image/jpeg' }) }))} />);
}

// mode=e2e&pane=model|dem|report|export: the small result e2e/flycam.viewer.mjs serves under /e2e/.
async function e2e() {
  if (q.get('pane') === 'photos') return photoTiles();
  const report = parseResult(await (await fetch('/e2e/report.json')).text(), { id: 'bench', source: 'bench' });
  const files = new Map<string, File>();
  for (const name of Object.keys(report.files)) files.set(name, await fetchFile('/e2e/' + name, name, 'application/octet-stream'));
  const r: Run = { report, files, local: false, webOrtho: false };
  const pane = q.get('pane');
  const done = (s: string) => (B.done = s);
  mount(
    pane === 'model' ? <ModelView run={r} /> : pane === 'dem' ? <DemView run={r} /> : pane === 'report' ? <Report run={r} /> : (
      <ExportPane run={r} busy={false} start={() => {}} done={done} publishWeb={(() => {}) as never} />
    ),
  );
}

async function probe() {
  // Floor cost of decoding the whole 8k ortho versus the ~24 WebP tiles that cover one view.
  const png = await fetchFile('/data/ortho.png', 'ortho.png', 'image/png');
  performance.mark('view-start');
  let t = performance.now();
  const full = await createImageBitmap(png);
  B.fullDecodeMs = performance.now() - t;
  full.close();
  const tiles = await Promise.all(Array.from({ length: 24 }, (_, i) => fetchFile('/data/tile' + i + '.webp', 't.webp', 'image/webp')));
  t = performance.now();
  for (const b of await Promise.all(tiles.map((f) => createImageBitmap(f)))) b.close();
  B.tilesDecodeMs = performance.now() - t;
  const gl2 = document.createElement('canvas').getContext('webgl2');
  const info = gl2?.getExtension('WEBGL_debug_renderer_info');
  B.webgl = info ? gl2!.getParameter(info.UNMASKED_RENDERER_WEBGL) : String(!!gl2);
  B.maxTexture = gl2?.getParameter(gl2.MAX_TEXTURE_SIZE);
  const gpu = (navigator as any).gpu;
  B.webgpu = gpu ? String(!!(await gpu.requestAdapter().catch(() => null))) : 'no navigator.gpu';
  B.deviceMemory = (navigator as any).deviceMemory;
}

const modes: Record<string, () => Promise<void>> = { points: () => points(false), ply: () => points(true), raster, photos, reopen, gl, probe, e2e, las };
modes[mode]().then(
  () => {
    performance.mark('bench-ready');
    B.ready = true;
  },
  (e) => {
    B.error = String(e?.stack ?? e);
    B.ready = true;
  },
);
