#!/usr/bin/env node
// Flycam result-viewer bench driver (SPEC 116). See README.md in this folder.
//   withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs <data-dir> <out.json> [scenario... | quick]
// RUNS (default 3) fresh browsers per scenario, medians in <out.json>.summary; every run records its
// 1-minute load and waits while it is above 14. COUNT=1 adds one instrumented run per scenario that
// counts 2D/WebGL calls (kept out of the timed runs). TRACE_DIR=<dir> keeps raw traces.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadavg, tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const [dataDir, outFile = 'flycam-viewer-bench.json', ...pick] = process.argv.slice(2);
if (!dataDir || !existsSync(dataDir)) throw Error('usage: run.mjs <data-dir from make-data.py> [out.json] [scenario... | quick]');
const RUNS = Number(process.env.RUNS ?? 3);
const points = { moves: 30, wheels: 20 };
const raster = { zooms: 3, wheels: 20, drags: 20 };
const scenarios = {
  probe: { q: 'mode=probe' },
  'points-7k': { q: 'mode=points&n=7000', ...points },
  'points-14k': { q: 'mode=points&n=14000', ...points },
  'points-100k': { q: 'mode=points&n=100000', moves: 15, wheels: 10 },
  'ply-2m': { q: 'mode=ply&n=2000000', ...points },
  'ply-20m': { q: 'mode=ply&n=20000000', moves: 10, wheels: 5 },
  // SC-1164: cloud.las from 2 million points; PDAL=<pdal binary> adds pdal info on the download.
  'las-2m': { q: 'mode=las&n=2000000', las: true },
  'gl-1m': { q: 'mode=gl&finish=1&n=1000000', ...points },
  'ortho-tif': { q: 'mode=raster&pane=ortho&src=tif', ...raster },
  'ortho-png': { q: 'mode=raster&pane=ortho&src=png', ...raster },
  // What the web writes today: ortho.png next to a single-strip RGBA ortho.tif.
  'ortho-strip': { q: 'mode=raster&pane=ortho&src=strip', ...raster },
  'ortho-big': { q: 'mode=raster&pane=ortho&src=big', ...raster },
  'dsm-tif': { q: 'mode=raster&pane=dsm&src=tif', ...raster },
  // The audit's ortho case (3 zooms, 16 wheels, 3 zooms on the 8k PNG) to compare main with it.
  'ortho-audit': { q: 'mode=raster&pane=ortho&src=png', zooms: 3, wheels: 16 },
  'dsm-png': { q: 'mode=raster&pane=dsm&src=png', ...raster },
  'dsm-strip': { q: 'mode=raster&pane=dsm&src=strip', ...raster },
  // SC-1169: 176-photo import, then 16 PageDown flips of the docked Photos pane (about 12 photos a page).
  photos: { q: 'mode=photos&photos=176', flips: 16 },
  // The same with the thumbnails dropped, as an older autosave: `thumbs` counts those made again.
  'photos-old': { q: 'mode=photos&photos=176&old=1', flips: 16 },
  // SPEC 116 FR-1169: the same 176 photos saved as a web .ovfly and reopened, then the Photos pane.
  reopen: { q: 'mode=reopen&photos=176' },
};
// Quick mode (SC-1161, under 10 minutes on the i7): the SC-1162 and SC-1163 cases.
const quick = ['points-7k', 'points-14k', 'ply-2m', 'ortho-tif', 'ortho-png', 'ortho-strip', 'ortho-big', 'dsm-tif', 'dsm-png', 'dsm-strip'];
const chosen = !pick.length || pick[0] === 'quick' ? quick : pick;
for (const name of chosen) if (!scenarios[name]) throw Error('unknown scenario ' + name);

// Build into a fresh temp dir so nothing lands in the checkout.
const dist = mkdtempSync(join(tmpdir(), 'ovf-viewer-bench-'));
const { build } = await import(createRequire(join(web, 'package.json')).resolve('vite'));
await build({
  root: here,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  base: '/',
  esbuild: { jsx: 'automatic' },
  worker: { format: 'es' },
  // Profiling build so <Profiler onRender> counts commits in production mode.
  resolve: { alias: [{ find: /^react-dom\/client$/, replacement: 'react-dom/profiling' }] },
  build: { outDir: dist, emptyOutDir: true, chunkSizeWarningLimit: 1e5, rollupOptions: { input: join(here, 'index.html') } },
});

// Binary little-endian cloud.ply of n points from the same ground model as main.tsx, streamed so
// even 20 million points (540 MB) never touch the disk.
function* ply(n, seed = 2) {
  yield Buffer.from(
    `ply\nformat binary_little_endian 1.0\nelement vertex ${n}\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`,
  );
  const r = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const ground = (x, y) => 12 * Math.sin(x / 70) * Math.cos(y / 55) + 6 * Math.sin((x + y) / 23);
  for (let done = 0; done < n; ) {
    const k = Math.min(65536, n - done),
      b = Buffer.allocUnsafe(27 * k);
    for (let i = 0; i < k; i++) {
      const x = r() * 480,
        y = r() * 330,
        g = Math.round(90 + 60 * r()),
        o = 27 * i;
      b.writeDoubleLE(500000 + x, o);
      b.writeDoubleLE(1200000 - y, o + 8);
      b.writeDoubleLE(30 + ground(x, y) + (r() < 0.2 ? r() * 8 : 0), o + 16);
      b[o + 24] = Math.round(g * 0.8);
      b[o + 25] = g;
      b[o + 26] = Math.round(g * 0.6);
    }
    done += k;
    yield b;
  }
}

const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const cloud = p.match(/^\/ply\/(\d+)\.ply$/);
  if (cloud) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    for (const b of ply(Number(cloud[1]))) if (!res.write(b)) await new Promise((ok) => res.once('drain', ok));
    return res.end();
  }
  const file = p.startsWith('/data/') ? join(dataDir, p.slice(6)) : join(dist, p === '/' ? 'index.html' : p.slice(1));
  if (p.includes('..') || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' }[extname(file)];
  res.writeHead(200, type ? { 'Content-Type': type } : {});
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = 'http://127.0.0.1:' + server.address().port;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const median = (a) => {
  const v = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  return v.length ? v[(v.length - 1) >> 1] : null;
};
const pct = (a, p) => {
  const v = a.slice().sort((x, y) => x - y);
  return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : null;
};

// RSS in MiB of every Chromium process this driver started, by process type.
function memory() {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,args='])
    .toString()
    .trim()
    .split('\n')
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], rss: +m[3], args: m[4] }));
  const mine = new Set([process.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (!mine.has(r.pid) && mine.has(r.ppid)) mine.add(r.pid), (grew = true);
  }
  const out = { renderer: 0, gpu: 0, browser: 0, other: 0 };
  for (const r of rows) {
    if (!mine.has(r.pid) || r.pid === process.pid || !/chrom|headless/i.test(r.args)) continue;
    const t = /--type=renderer/.test(r.args) ? 'renderer' : /--type=gpu-process/.test(r.args) ? 'gpu' : /--type=/.test(r.args) ? 'other' : 'browser';
    out[t] += Math.round(r.rss / 1024);
  }
  return out;
}

// Busy and CPU ms per thread group and long tasks on the page main thread.
function analyse(events, from, to) {
  const names = new Map();
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(e.pid + ':' + e.tid, e.args.name);
  const page = events.find((e) => e.name === 'bench-ready')?.pid;
  const byThread = new Map();
  let decodedMs = 0;
  // SC-1169: every image decode in the window, wall and thread CPU ms.
  const decodes = [];
  for (const e of events) {
    if (e.ts < from || e.ts >= to || e.ph !== 'X' || !e.dur) continue;
    if (/^(ImageDecodeTask|Decode Image)$/.test(e.name)) decodedMs = Math.max(decodedMs, (e.ts + e.dur - from) / 1000);
    if (e.name === 'Decode Image') decodes.push([e.dur / 1000, (e.tdur ?? 0) / 1000]);
    const key = e.pid + ':' + e.tid;
    if (!byThread.has(key)) byThread.set(key, []);
    byThread.get(key).push(e);
  }
  const threads = {};
  const long = { n: 0, maxMs: 0, totalMs: 0 };
  for (const [key, list] of byThread) {
    const group = (key.split(':')[0] == page ? 'page.' : '') + (names.get(key) ?? 'unknown').replace(/\d+$/, '');
    list.sort((a, b) => a.ts - b.ts);
    let end = -Infinity,
      busy = 0,
      cpu = 0;
    for (const e of list) {
      if (e.ts < end) continue;
      end = e.ts + e.dur;
      busy += e.dur / 1000;
      cpu += (e.tdur ?? 0) / 1000;
      if (group === 'page.CrRendererMain' && e.dur > 50000) {
        long.n++;
        long.totalMs += e.dur / 1000;
        long.maxMs = Math.max(long.maxMs, e.dur / 1000);
      }
    }
    const g = (threads[group] ??= { busyMs: 0, cpuMs: 0 });
    g.busyMs += busy;
    g.cpuMs += cpu;
  }
  for (const k of Object.keys(threads)) if (threads[k].busyMs < 1) delete threads[k];
  const decode = { n: decodes.length, medianMs: median(decodes.map((d) => d[0])), cpuMs: decodes.reduce((s, d) => s + d[1], 0) };
  return { threads, long, decodedMs, decode };
}

const CATEGORIES = ['toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'gpu', 'viz'];

async function once(name, s, count) {
  while (loadavg()[0] > 14) await sleep(30000);
  const load = loadavg().map((v) => +v.toFixed(2));
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    if (!count) await browser.startTracing(page, { categories: CATEGORIES });
    const download = s.las ? page.waitForEvent('download', { timeout: 10 * 60e3 }) : undefined;
    await page.goto(origin + '/?' + s.q + (count ? '&count=1' : ''));
    await page.waitForFunction(() => window.__bench?.ready, null, { timeout: 30 * 60e3, polling: 100 });
    let pdal, lasBoundsMm;
    if (download) {
      const file = join(dist, 'cloud.las');
      await (await download).saveAs(file);
      // Header bounds against the exact bounds of the served cloud.ply, in millimetres.
      const head = readFileSync(file).subarray(0, 375),
        lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity];
      for (const chunk of [...ply(Number(new URLSearchParams(s.q).get('n')))].slice(1))
        for (let o = 0; o < chunk.length; o += 27)
          for (let k = 0; k < 3; k++) {
            const v = chunk.readDoubleLE(o + 8 * k);
            [lo[k], hi[k]] = [Math.min(lo[k], v), Math.max(hi[k], v)];
          }
      lasBoundsMm = Math.max(...[0, 1, 2].flatMap((k) => [Math.abs(head.readDoubleLE(179 + 16 * k) - hi[k]), Math.abs(head.readDoubleLE(187 + 16 * k) - lo[k])])) * 1000;
      if (process.env.PDAL) {
        const m = JSON.parse(execFileSync(process.env.PDAL, ['info', '--summary', file]).toString()).summary;
        pdal = { count: m.num_points, epsg: m.srs?.json?.id?.code, format: m.metadata?.dataformat_id, version: m.metadata?.major_version + '.' + m.metadata?.minor_version, scale: m.metadata?.scale_x };
      }
      rmSync(file);
    }
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      const m = (await cdp.send('Performance.getMetrics')).metrics;
      return Math.round(m.find((x) => x.name === 'JSHeapUsedSize').value / 2 ** 20);
    };
    // Chromium shuts the initial about:blank widget down 1 s after navigation and waits for the GPU
    // there (a 0.4 s stall of the page's main thread on SwiftShader seen in traces), so start inputs later.
    await page.waitForFunction(() => performance.now() > 1500, null, { polling: 50 });
    const ready = await page.evaluate(() => ({ commits: __bench.commits, calls: { ...__bench.calls }, long: __bench.long.length }));
    const view = { heapMiB: await heap(), rss: memory() };
    await page.evaluate(() => performance.mark('interact-start'));
    let k = 0;
    const input = async (fn) => {
      k++;
      await fn();
      await page.waitForFunction((k) => window.__bench.events.length >= k, k, { timeout: 30 * 60e3, polling: 20 });
    };
    const few = (v, m) => (count ? Math.min(m, v ?? 0) : v ?? 0);
    const centre = async (sel) => {
      const box = await page.locator(sel).first().boundingBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    const drag = async (x, y, moves) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= moves; i++) await input(() => page.mouse.move(x + 8 * i, y + 3 * i));
      await page.mouse.up();
    };
    if (s.moves) {
      const [x, y] = await centre('.fly-view canvas');
      await drag(x, y, few(s.moves, 2));
      await page.mouse.move(x, y);
      for (let i = 0; i < few(s.wheels, 1); i++) await input(() => page.mouse.wheel(0, i % 2 ? 100 : -150));
    }
    if (s.zooms) {
      const button = (n) => page.getByRole('button', { name: n, exact: true });
      for (let i = 0; i < few(s.zooms, 1); i++) await input(() => button('Phóng to').click());
      const [x, y] = await centre('.fly-raster');
      await page.mouse.move(x, y);
      for (let i = 0; i < few(s.wheels, 1); i++) await input(() => page.mouse.wheel(0, i % 2 ? 100 : -150));
      if (few(s.drags, 2)) await drag(x - 80, y - 30, few(s.drags, 2));
      for (let i = 0; i < few(s.zooms, 1); i++) await input(() => button('Thu nhỏ').click());
    }
    for (let i = 0; i < few(s.flips, 1); i++) await input(() => page.keyboard.press('PageDown'));
    // Let the last view complete so trailing work counts against the inputs.
    await page.waitForFunction(() => !window.__bench.open, null, { timeout: 60e3, polling: 20 });
    await page.evaluate(() => performance.mark('bench-end'));
    const end = { heapMiB: await heap(), rss: memory() };
    const B = await page.evaluate(() => JSON.parse(JSON.stringify(window.__bench)));
    let trace;
    if (!count) {
      const raw = await browser.stopTracing();
      if (process.env.TRACE_DIR) await writeFile(join(process.env.TRACE_DIR, name + '-' + Date.now() + '.json'), raw);
      const all = JSON.parse(raw.toString());
      const events = all.traceEvents ?? all;
      const at = (n) => events.find((e) => e.name === n)?.ts;
      trace = { view: analyse(events, at('view-start') ?? -Infinity, at('bench-ready')), interact: analyse(events, at('interact-start'), at('bench-end') ?? Infinity) };
    }
    const calls = Object.fromEntries(Object.entries(B.calls).map(([c, v]) => [c, v - (ready.calls[c] ?? 0)]));
    const byType = {};
    for (const e of B.events) (byType[e.type] ??= []).push(e);
    const inputs = Object.fromEntries(
      Object.entries(byType).map(([t, list]) => [
        t,
        {
          n: list.length,
          handlerMs: median(list.map((e) => e.handler)),
          frameMs: median(list.map((e) => e.frame)),
          frameP95Ms: pct(list.map((e) => e.frame), 0.95),
          settleMs: median(list.map((e) => e.settle)),
          settleP95Ms: pct(list.map((e) => e.settle), 0.95),
        },
      ]),
    );
    const all = B.events.map((e) => e.frame);
    return {
      name, load, errors, error: B.error, count: !!count,
      firstViewMs: B.firstViewMs, previewMs: B.previewMs, cloudMs: B.cloudMs, parseMs: B.parseMs, mountMs: B.mountMs, status: B.status,
      importMs: B.importMs, reopenMs: B.reopenMs, workers: B.workers, photoMiB: B.photoMiB, thumbKiB: B.thumbKiB, shown: B.shown, thumbs: B.thumbs,
      jsonMiB: B.jsonMiB, lasMs: B.lasMs, lasBoundsMm, pdal,
      probe: B.mode === 'probe' ? { fullDecodeMs: B.fullDecodeMs, tilesDecodeMs: B.tilesDecodeMs, webgl: B.webgl, maxTexture: B.maxTexture, webgpu: B.webgpu, deviceMemory: B.deviceMemory } : undefined,
      renderer: B.renderer,
      inputs, k, frameP95Ms: pct(all, 0.95), settleP95Ms: pct(B.events.map((e) => e.settle), 0.95),
      longTasks: { view: ready.long, interact: B.long.length - ready.long, maxMs: Math.max(0, ...B.long.map((l) => l[1])) },
      commits: { view: ready.commits, interact: B.commits - ready.commits },
      calls, callsPerInput: k ? Object.fromEntries(Object.entries(calls).map(([c, v]) => [c, Math.round(v / k)])) : undefined,
      view, end, trace,
      version: browser.version(),
    };
  } finally {
    await browser.close();
  }
}

const results = [];
try {
  for (const name of chosen) {
    const s = scenarios[name];
    for (let r = 0; r < RUNS; r++) {
      const res = await once(name, s, false);
      results.push(res);
      console.log(JSON.stringify({ name, run: r, load: res.load, firstViewMs: res.firstViewMs, inputs: res.inputs, error: res.error, errors: res.errors }));
      await writeFile(outFile, JSON.stringify({ results }, null, 1));
    }
    if (process.env.COUNT && (s.moves || s.zooms)) {
      const res = await once(name, s, true);
      results.push(res);
      console.log(JSON.stringify({ name, count: res.callsPerInput }));
    }
  }
} finally {
  server.close();
  rmSync(dist, { recursive: true, force: true });
}

const summary = {};
for (const name of chosen) {
  const rs = results.filter((r) => r.name === name && !r.count);
  const m = (f) => median(rs.map(f));
  const types = [...new Set(rs.flatMap((r) => Object.keys(r.inputs)))];
  const main = (r, phase, key) => r.trace?.[phase].threads['page.CrRendererMain']?.[key] ?? NaN;
  summary[name] = {
    runs: rs.length,
    load1: rs.map((r) => r.load[0]),
    firstViewMs: m((r) => r.firstViewMs), previewMs: m((r) => r.previewMs), cloudMs: m((r) => r.cloudMs), parseMs: m((r) => r.parseMs), mountMs: m((r) => r.mountMs),
    importMs: m((r) => r.importMs), reopenMs: m((r) => r.reopenMs), lasMs: m((r) => r.lasMs), lasBoundsMm: m((r) => r.lasBoundsMm), pdal: rs[0]?.pdal, decodedMs: m((r) => r.trace?.view.decodedMs),
    workers: rs[0]?.workers, photoMiB: rs[0]?.photoMiB, thumbKiB: rs[0]?.thumbKiB, thumbs: m((r) => r.thumbs),
    inputs: Object.fromEntries(types.map((t) => [t, {
      handlerMs: m((r) => r.inputs[t]?.handlerMs), frameMs: m((r) => r.inputs[t]?.frameMs),
      frameP95Ms: m((r) => r.inputs[t]?.frameP95Ms), settleMs: m((r) => r.inputs[t]?.settleMs), settleP95Ms: m((r) => r.inputs[t]?.settleP95Ms),
    }])),
    // SC-1169: image decodes while paging, and RSS growth from the first view to the end.
    decodesInteract: m((r) => r.trace?.interact.decode.n), decodeMedianMs: m((r) => r.trace?.interact.decode.medianMs),
    decodeCpuMsPerImage: m((r) => r.trace && r.trace.interact.decode.cpuMs / r.trace.interact.decode.n),
    rendererGrowMiB: m((r) => r.end.rss.renderer - r.view.rss.renderer), gpuGrowMiB: m((r) => r.end.rss.gpu - r.view.rss.gpu),
    frameP95Ms: m((r) => r.frameP95Ms), settleP95Ms: m((r) => r.settleP95Ms),
    mainCpuMsView: m((r) => main(r, 'view', 'cpuMs')),
    mainCpuMsPerInput: m((r) => main(r, 'interact', 'cpuMs') / r.k),
    mainBusyMsPerInput: m((r) => main(r, 'interact', 'busyMs') / r.k),
    // From the trace: page main-thread tasks over 50 ms from view-start to bench-ready.
    longView: m((r) => r.trace?.view.long.n), longViewMaxMs: m((r) => r.trace?.view.long.maxMs), longViewTotalMs: m((r) => r.trace?.view.long.totalMs),
    // From the page's PerformanceObserver (tasks of 50 ms or more).
    longTasksView: m((r) => r.longTasks.view), longTasksInteract: m((r) => r.longTasks.interact), longTaskMaxMs: m((r) => r.longTasks.maxMs),
    commitsView: m((r) => r.commits.view), commitsInteract: m((r) => r.commits.interact),
    heapViewMiB: m((r) => r.view.heapMiB), heapEndMiB: m((r) => r.end.heapMiB),
    rendererRssMiB: m((r) => r.end.rss.renderer), gpuRssMiB: m((r) => r.end.rss.gpu),
    callsPerInput: results.find((r) => r.name === name && r.count)?.callsPerInput,
    status: rs[0]?.status, errors: [...new Set(rs.flatMap((r) => [...r.errors, ...(r.error ? [r.error] : [])]))],
    probe: rs[0]?.probe, renderer: rs[0]?.renderer, version: rs[0]?.version,
  };
}
await writeFile(outFile, JSON.stringify({ summary, results }, null, 1));
console.log(JSON.stringify(summary, null, 1));
