// Time the Flycam browser pipeline per stage on a photo folder: wall time,
// CPU of every Chromium thread (main thread, workers, GPU process), PSS memory,
// main-thread long tasks and input lag, structured-clone bytes, IndexedDB writes.
//
//   node tools/flycam/bench_set.py OUT                       # synthetic GPS set, see that file
//   withchrome node e2e/flycam.bench.mjs --set OUT [--runs 3] [--count N] [--autosave]
//   Quick mode (SPEC 116): 24 photos by default, 12 with --autosave; compare it with --count 12.
//     [--phase auto|align] [--profile '{"pairs":"all"}'] [--ref '{"focal":3600}']
//     [--webgpu] [--skip-build] [--out result.json] [--label name] [--tmp DIR] [--max-load 14]
//
// The page (e2e/flycam-bench) calls processBrowser like HostedFlycam does. Run from
// the repository root. Linux only: CPU and memory come from /proc.
import { chromium } from '@playwright/test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { loadavg, cpus, tmpdir } from 'node:os';
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({
  options: {
    set: { type: 'string' },
    runs: { type: 'string', default: '3' },
    count: { type: 'string' },
    autosave: { type: 'boolean', default: false },
    phase: { type: 'string', default: 'auto' },
    profile: { type: 'string', default: '{}' },
    ref: { type: 'string', default: '{"focal":3600}' },
    webgpu: { type: 'boolean', default: false },
    'skip-build': { type: 'boolean', default: false },
    out: { type: 'string' },
    label: { type: 'string', default: 'run' },
    tmp: { type: 'string', default: tmpdir() },
    'max-load': { type: 'string', default: '14' },
  },
});
if (!o.set) throw Error('--set DIR is required');
const files = readdirSync(o.set)
  .filter((f) => /\.jpe?g$/i.test(f))
  .sort()
  .slice(0, o.count ? +o.count : o.autosave ? 12 : 24)
  .map((f) => resolve(o.set, f));
const dist = resolve(o.tmp, 'flycam-bench-dist');
if (!o['skip-build']) {
  const web = createRequire(resolve('apps/web/package.json'));
  const { build } = await import(web.resolve('vite'));
  await build({
    configFile: false,
    root: resolve('e2e/flycam-bench'),
    base: './',
    publicDir: false,
    logLevel: 'warn',
    worker: { format: 'es' },
    build: { outDir: dist, emptyOutDir: true },
  });
}
const types = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html', '.css': 'text/css' };
const server = createServer((req, res) => {
  try {
    const path = new URL(req.url, 'http://x').pathname;
    const data = readFileSync(join(dist, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

// ---- /proc sampling -------------------------------------------------------
const HZ = 100;
function stat(path) {
  const s = readFileSync(path, 'utf8'),
    close = s.lastIndexOf(')'),
    f = s.slice(close + 2).split(' ');
  return { comm: s.slice(s.indexOf('(') + 1, close), ppid: +f[1], cpu: (+f[11] + +f[12]) / HZ };
}
function host() {
  const [, ...v] = readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).map(Number);
  return { busy: (v.reduce((a, b) => a + b, 0) - v[3] - v[4]) / HZ };
}
function tree(udd) {
  const all = new Map();
  for (const d of readdirSync('/proc'))
    if (/^\d+$/.test(d))
      try {
        all.set(+d, { ...stat('/proc/' + d + '/stat'), cmd: readFileSync('/proc/' + d + '/cmdline', 'utf8') });
      } catch {
        /* exited */
      }
  const set = new Set([...all].filter(([, p]) => p.cmd.includes(udd) && !p.cmd.includes('--type=')).map(([k]) => k));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, p] of all)
      if (!set.has(pid) && set.has(p.ppid)) {
        set.add(pid);
        grew = true;
      }
  }
  return [...set].map((pid) => ({ pid, type: /--type=([a-z-]+)/.exec(all.get(pid).cmd)?.[1] ?? 'browser' }));
}
function sampler(udd) {
  const samples = [];
  const take = () => {
    const t = Date.now(),
      procs = [],
      threads = [];
    for (const { pid, type } of tree(udd))
      try {
        const pss = +(/Pss:\s+(\d+)/.exec(readFileSync('/proc/' + pid + '/smaps_rollup', 'utf8'))?.[1] ?? 0) / 1024;
        const io = +(/write_bytes:\s+(\d+)/.exec(readFileSync('/proc/' + pid + '/io', 'utf8'))?.[1] ?? 0) / 1048576;
        procs.push({ pid, type, cpu: stat('/proc/' + pid + '/stat').cpu, pss, io });
        if (type === 'renderer' || type === 'gpu-process')
          for (const tid of readdirSync('/proc/' + pid + '/task'))
            try {
              const s = stat('/proc/' + pid + '/task/' + tid + '/stat');
              // Run-queue wait: runnable but not running, i.e. starved by other load.
              const wait = +readFileSync('/proc/' + pid + '/task/' + tid + '/schedstat', 'utf8').split(' ')[1] / 1e9;
              threads.push({ key: pid + ':' + tid, type, comm: s.comm, cpu: s.cpu, wait, main: +tid === pid });
            } catch {
              /* exited */
            }
      } catch {
        /* exited */
      }
    samples.push({ t, procs, threads, host: host().busy });
  };
  take();
  const timer = setInterval(take, 500);
  return () => {
    clearInterval(timer);
    take();
    return samples;
  };
}

// ---- per stage summary ---------------------------------------------------
const stageOf = [
  [/^Kiểm tra ảnh/, 'inspect'],
  [/^Lưu ảnh tự lưu/, 'autosave-input'],
  [/^(Tìm điểm|Đã đọc điểm)/, 'features'],
  [/^Ghép điểm/, 'matching'],
  [/^Căn ảnh và bình sai/, 'align'],
  [/^(Dựng|Khôi phục) điểm dày/, 'dense'],
  [/^(Tạo DEM|Dùng lại DEM)/, 'dem'],
  [/^(Tạo|Khôi phục) Ortho/, 'ortho'],
  [/^Xác minh tệp/, 'finalize'],
  [/^END$/, 'END'],
];
function stages(marks, origin) {
  const out = [];
  for (const m of marks) {
    const name = stageOf.find(([re]) => re.test(m.label))?.[1];
    if (!name || name === out.at(-1)?.name) continue;
    if (out.length) out.at(-1).end = origin + m.t;
    if (name !== 'END') out.push({ name, start: origin + m.t });
  }
  return out;
}
// Step function: the last sampled value at or before t.
function at(series, t) {
  let v = 0;
  for (const s of series) if (s.t <= t) v = s.v;
  return v;
}
const sum = (a) => a.reduce((x, y) => x + y, 0);
function summarise(result, samples, cores) {
  const procSeries = new Map(),
    threadSeries = new Map();
  for (const s of samples) {
    for (const p of s.procs) {
      const k = p.pid + '';
      if (!procSeries.has(k)) procSeries.set(k, { type: p.type, s: [], io: [] });
      procSeries.get(k).s.push({ t: s.t, v: p.cpu });
      procSeries.get(k).io.push({ t: s.t, v: p.io });
    }
    for (const th of s.threads) {
      if (!threadSeries.has(th.key)) threadSeries.set(th.key, { ...th, s: [], w: [] });
      threadSeries.get(th.key).s.push({ t: s.t, v: th.cpu });
      threadSeries.get(th.key).w.push({ t: s.t, v: th.wait });
    }
  }
  const delta = (series, a, b) => Math.max(0, at(series, b) - at(series, a));
  const hostSeries = samples.map((s) => ({ t: s.t, v: s.host }));
  const rows = [];
  const list = stages(result.marks, result.origin);
  list.push({ name: 'TOTAL', start: list[0].start, end: list.at(-1).end });
  for (const st of list) {
    const wall = (st.end - st.start) / 1000;
    const byType = {};
    for (const { type, s } of procSeries.values()) byType[type] = (byType[type] ?? 0) + delta(s, st.start, st.end);
    const threads = [...threadSeries.values()]
      .map((th) => ({
        name: (th.main ? 'MAIN ' : '') + th.type.replace('-process', '') + ':' + th.comm,
        cpu: delta(th.s, st.start, st.end),
        wait: delta(th.w, st.start, st.end),
      }))
      .filter((x) => x.cpu > 0.05)
      .sort((a, b) => b.cpu - a.cpu);
    const main = sum(threads.filter((x) => x.name.startsWith('MAIN renderer')).map((x) => x.cpu));
    const workers = threads.filter((x) => x.name.includes('DedicatedWorker'));
    const cpu = sum(Object.values(byType));
    const ev = result.events.filter((e) => result.origin + e.t >= st.start && result.origin + e.t < st.end);
    const pick = (k) => ev.filter((e) => e.kind === k);
    const pss = samples.filter((s) => s.t >= st.start - 500 && s.t <= st.end + 500).map((s) => sum(s.procs.map((p) => p.pss)));
    const hostBusy = delta(hostSeries, st.start, st.end);
    rows.push({
      stage: st.name,
      wall,
      cpu,
      cores: cpu / wall,
      util: (100 * cpu) / wall / cores,
      mainCpu: main,
      mainBusy: (100 * main) / wall,
      workerCpu: sum(workers.map((x) => x.cpu)),
      workerWait: sum(workers.map((x) => x.wait)),
      mainWait: sum(threads.filter((x) => x.name.startsWith('MAIN renderer')).map((x) => x.wait)),
      workerThreads: workers.length,
      gpuCpu: byType['gpu-process'] ?? 0,
      otherHost: Math.max(0, hostBusy - cpu) / wall,
      peakPss: Math.max(0, ...pss),
      diskMB: sum([...procSeries.values()].map(({ io }) => delta(io, st.start, st.end))),
      longtasks: pick('longtask').length,
      longtaskSec: sum(pick('longtask').map((e) => e.d)) / 1000,
      longtaskMax: Math.max(0, ...pick('longtask').map((e) => e.d)),
      lagMax: Math.max(0, ...pick('lag').map((e) => e.d)),
      cloneMB: sum(pick('post').map((e) => e.bytes ?? 0)) / 1048576,
      posts: pick('post').length,
      postSec: sum(pick('post').map((e) => e.d)) / 1000,
      workersCreated: pick('worker').length,
      decodeSec: sum(pick('decode').map((e) => e.d)) / 1000,
      decodes: pick('decode').length,
      encodeSec: sum(pick('encode').map((e) => e.d)) / 1000,
      canvasSec: sum(['drawImage', 'getImageData', 'putImageData'].flatMap((k) => pick(k).map((e) => e.d))) / 1000,
      idbWrites: pick('idb-write').length,
      idbWriteSec: sum(pick('idb-write').map((e) => e.d)) / 1000,
      idbReads: pick('idb-read').length,
      idbReadSec: sum(pick('idb-read').map((e) => e.d)) / 1000,
      top: threads.slice(0, 8).map((x) => x.name + ' ' + x.cpu.toFixed(1)),
      lives: Object.entries(
        Object.groupBy(pick('worker-life'), (e) => e.note),
      ).map(([k, v]) => k + ' ×' + v.length + ' ' + (sum(v.map((e) => e.d)) / 1000).toFixed(1) + 's'),
    });
  }
  return rows;
}
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

// ---- runs -----------------------------------------------------------------
const args = o.webgpu
  ? ['--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--disable-gpu'];
const options = { autosave: o.autosave, phase: o.phase, profile: JSON.parse(o.profile), ref: JSON.parse(o.ref) };
const runs = [];
mkdirSync(o.tmp, { recursive: true });
try {
  for (let k = 0; k < +o.runs; k++) {
    // Shared host: wait for the 1-minute load to drop before each measured run.
    for (let waited = 0; loadavg()[0] > +o['max-load'] && waited < 1200; waited += 15) {
      if (!waited) console.log('waiting for load', loadavg()[0].toFixed(1), '>', o['max-load']);
      await new Promise((r) => setTimeout(r, 15000));
    }
    const udd = mkdtempSync(join(o.tmp, 'flycam-bench-udd-'));
    const context = await chromium.launchPersistentContext(udd, { headless: true, args });
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text().slice(0, 200)));
      await page.goto(origin + '/index.html');
      await page.waitForSelector('body[data-ready]');
      await page.locator('input').setInputFiles(files);
      const load = loadavg()[0];
      const stop = sampler(udd);
      const result = await page.evaluate((x) => window.bench(x), options);
      const samples = stop();
      const rows = summarise(result, samples, result.cores);
      // Long tasks as [start ms, duration ms] on the marks clock, to find what held the page.
      const longtasks = result.events.filter((e) => e.kind === 'longtask').map((e) => [Math.round(e.t), Math.round(e.d)]);
      runs.push({ load, loadAfter: loadavg()[0], report: result.report, gpu: result.gpu, rows, errors, marks: result.marks, longtasks });
      const total = rows.at(-1);
      console.log(
        `run ${k + 1}: ${total.wall.toFixed(1)} s, load ${load.toFixed(1)} -> ${loadavg()[0].toFixed(1)}, ` +
          `registered ${result.report.registered}/${result.report.total}, ties ${result.report.ties}, ` +
          `dense ${result.report.dense ?? '-'} (${result.report.densePairs ?? '-'} pairs, ${result.report.denseEngines ?? '-'}), ` +
          `matching ${result.report.config.acceleration?.matching}, WebGPU adapter ${result.gpu}`,
      );
    } finally {
      await context.close();
      rmSync(udd, { recursive: true, force: true });
    }
  }
} finally {
  server.close();
}
const names = runs[0].rows.map((r) => r.stage);
const keys = Object.keys(runs[0].rows[0]).filter((k) => typeof runs[0].rows[0][k] === 'number');
const summary = names.map((stage) => {
  const all = runs.map((r) => r.rows.find((x) => x.stage === stage)).filter(Boolean);
  return Object.fromEntries([['stage', stage], ...keys.map((k) => [k, median(all.map((x) => x[k]))])]);
});
const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '-');
console.log(
  `\n${o.label}: ${files.length} photos, ${runs.length} runs, median per stage, ${cpus().length} cores\n` +
    'stage            wall s  cpu s  cores util%  main%  wrk-thr peakMB  longtask n/s/max-ms  lag-ms clone-MB  idb-w n/s  decode s  runq-wait s wrk/main  disk-MB',
);
for (const r of summary)
  console.log(
    [
      r.stage.padEnd(15),
      f(r.wall).padStart(7),
      f(r.cpu).padStart(6),
      f(r.cores, 2).padStart(5),
      f(r.util, 0).padStart(5),
      f(r.mainBusy, 0).padStart(6),
      f(r.workerThreads, 0).padStart(7),
      f(r.peakPss, 0).padStart(7),
      (f(r.longtasks, 0) + '/' + f(r.longtaskSec) + '/' + f(r.longtaskMax, 0)).padStart(20),
      f(r.lagMax, 0).padStart(7),
      f(r.cloneMB).padStart(8),
      (f(r.idbWrites, 0) + '/' + f(r.idbWriteSec)).padStart(10),
      f(r.decodeSec).padStart(9),
      (f(r.workerWait) + '/' + f(r.mainWait)).padStart(12),
      f(r.diskMB, 0).padStart(8),
    ].join(' '),
  );
for (const r of runs[Math.floor(runs.length / 2)].rows)
  console.log(r.stage.padEnd(15), r.top.join(' | '), r.lives.length ? '|| workers: ' + r.lives.join(', ') : '');
if (o.out) writeFileSync(o.out, JSON.stringify({ label: o.label, photos: files.length, options, args, runs, summary }, null, 1));
