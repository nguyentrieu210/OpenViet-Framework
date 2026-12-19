import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { loadavg } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// SPEC 118 FR-1186: Ortho quality, time and page memory on a real flight (SC-1181 to SC-1185).
//   node e2e/flycam.ortho.mjs <dist> <photo folder> <out folder> <low|high> [runs=3] [like.json]
// One profile per call; it is heavy, so serialize calls with flock. The photos come in through the
// folder input, which reads them where they are (an OPFS copy would double 2.4 GB of RAM on the dev
// host). Chạy tự động runs once with the default quality and no autosave, so the alignment and DEM
// stay in the page; then Tạo Ortho runs `runs` times on them, each after a minute's rest so the
// 1-minute load shows the rest of the host. Each run saves ortho.tif and report.json in <out>; after
// the timed runs tools/flycam/ortho_quality.py measures them (on the windows of like.json if given,
// else of the first run). With like.json the base's <profile>.json must sit next to it: the DEM grid
// and coverage must match it, or main and branch orthos would rest on different alignments. Writes
// <out>/<profile>.json and prints it. The page opens with ?orthoLabels: a build that labels blocks (SPEC 118
// FR-1185) leaves them on window.flycamOrthoLabels, saved as <profile>-<run>-labels.json and measured as a
// label GeoTIFF with --labels for the seam step (SC-1184); a build without them is measured without.
const [dist, photos, out, profile, runs = '3', like] = process.argv.slice(2);
// SPEC 116 measured 8 threads as custom 1800 px, 8 threads, 8 GiB, tile 768; the user's run was Tiết kiệm with 2 GiB.
// colmap-wasm defaultWorkers() caps the pool at 6, so the high report reads 6 threads.
const settings = { low: [960, 2, 2, 480], high: [1800, 8, 8, 768] }[profile];
assert.ok(dist && photos && out && settings, 'usage: flycam.ortho.mjs <dist> <photos> <out> <low|high> [runs] [like.json]');
assert.ok(Number.isInteger(+runs) && +runs >= 1, 'runs must be a whole number from 1, not ' + runs);
const count = readdirSync(photos).filter((f) => /\.jpe?g$/i.test(f)).length;
const baseRun = like && JSON.parse(readFileSync(join(dirname(like), profile + '.json'), 'utf8'));
await mkdir(out, { recursive: true });

const files = /^\/(flycam\.html|assets\/[a-zA-Z0-9_.-]+)$/;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
// A real server: Playwright does not route requests from a worker's own workers (dense → pair).
const app = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  try {
    if (!files.test(path)) throw Error();
    const body = await readFile(join(resolve(dist), path.slice(1)));
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => app.listen(0, '127.0.0.1', ok));
const origin = 'http://127.0.0.1:' + app.address().port;
const browser = await chromium.launch({ args: ['--disable-gpu'], downloadsPath: join(out, 'downloads') });

// Renderer processes of this browser, a child of this node process (dedicated workers run inside them).
// A Chromium child can exit between listing /proc and reading it: skip it, fail on anything else.
const gone = (e) => {
  if (e.code !== 'ENOENT' && e.code !== 'ESRCH') throw e;
};
const proc = (pid, file) => {
  try {
    return readFileSync('/proc/' + pid + '/' + file, 'utf8');
  } catch (e) {
    gone(e);
    return '';
  }
};
const renderers = () => {
  const parent = new Map();
  for (const d of readdirSync('/proc').filter((d) => /^\d+$/.test(d)))
    try {
      const stat = proc(d, 'stat');
      parent.set(+d, +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    } catch {}
  const mine = (pid) => pid > 1 && (pid === process.pid || mine(parent.get(pid)));
  return [...parent.keys()].filter((pid) => mine(pid) && proc(pid, 'cmdline').includes('--type=renderer'));
};
// 0 for a gone pid or a zombie, which has no Vm* lines.
const mib = (pid, key) => Math.round(+(new RegExp(key + ':\\s+(\\d+)').exec(proc(pid, 'status'))?.[1] ?? 0) / 1024);
// SC-1181: the peak of a step, after resetting each renderer's high-water mark to its current RSS.
const resetPeak = () =>
  renderers().forEach((pid) => {
    try {
      writeFileSync('/proc/' + pid + '/clear_refs', '5');
    } catch (e) {
      gone(e);
    }
  });
const peak = () => Math.max(...renderers().map((pid) => mib(pid, 'VmHWM')));
const rss = () => Math.max(...renderers().map((pid) => mib(pid, 'VmRSS')));

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// SPEC 118 T039: with Tự lưu off, Tạo Ortho over the shown Ortho asks first; the measured runs go on.
page.on('dialog', (d) => d.accept());
const button = (name) => page.getByRole('button', { name, exact: true });
const inDialog = (name) => page.getByRole('dialog').getByRole('button', { name, exact: true });
const status = page.locator('.fly-status');
const hours = 4 * 3600000;
const finished = async () => {
  await expect(status).toHaveAttribute('data-busy', 'true');
  await expect(status).toHaveAttribute('data-busy', 'false', { timeout: hours });
};
const download = async (name, as) => {
  if (!(await button('↓ ' + name).isVisible())) await button('Xuất…').click();
  const wait = page.waitForEvent('download', { timeout: 600000 });
  await button('↓ ' + name).click();
  const file = await wait;
  await file.saveAs(join(out, as));
  await file.delete();
  return join(out, as);
};
const pick = (r) => ({
  config: Object.fromEntries(['mode', 'threads', 'memoryMiB', 'side', 'quality', 'alignmentPixels', 'densePixels', 'orthoPixels'].map((k) => [k, r.config[k]])),
  grid: r.grid,
  orthoGrid: r.orthoGrid,
  coverage: r.coverage,
  registered: r.registered,
  dense: r.dense,
  stages: r.stages,
  seconds: r.seconds,
  warnings: r.warnings,
});
const result = { profile, settings, photos: count, load: loadavg()[0], runs: [] };
// SC-1184: block labels as a label GeoTIFF on the ortho.tif grid, each label over its block × block cells, 0 none.
const LABELS = `
import json, sys
import numpy as np, rasterio
tif, js, out = sys.argv[1:]
d = json.load(open(js))
with rasterio.open(tif) as src:
    prof = dict(driver='GTiff', width=src.width, height=src.height, count=1, dtype='uint16', crs=src.crs,
                transform=src.transform, compress='deflate', tiled=True, blockxsize=256, blockysize=256)
assert (d['width'], d['height']) == (prof['width'], prof['height']), 'labels do not match the ortho grid'
b = d['block']
lab = np.array(d['labels'], np.uint16).reshape(-1, d['columns'])
with rasterio.open(out, 'w', **prof) as dst:
    dst.write(np.repeat(np.repeat(lab, b, 0), b, 1)[: prof['height'], : prof['width']], 1)
`;
try {
  await page.goto(origin + '/flycam.html?orthoLabels');
  // Math.max() over no renderer is -Infinity, which JSON writes as null.
  assert.ok(renderers().length > 0, 'no renderer process of this browser in /proc');
  await page.getByLabel('Thư mục ảnh', { exact: true }).setInputFiles(photos);
  await expect(page.locator('.fly-tree')).toContainText('Ảnh (' + count + ')', { timeout: 600000 });
  await expect(status).toHaveAttribute('data-busy', 'false', { timeout: 600000 });
  await page.getByLabel('Tự lưu trên máy').uncheck();
  await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Căn ảnh' });
  await dialog.getByRole('button', { name: 'Tùy chỉnh', exact: true }).click();
  for (const [i, label] of ['Cạnh ảnh (px)', 'Luồng CPU', 'RAM dự kiến (GiB)', 'Cạnh ô xử lý (px)'].entries())
    await dialog.getByLabel(label).fill(String(settings[i]));
  await dialog.getByLabel('Sản phẩm khi chạy tự động').selectOption('gps');
  // The chain alone: the photo import and page load before it, the checks and download after it, are not part of it.
  resetPeak();
  const start = Date.now();
  await inDialog('Chạy tự động').click();
  await finished();
  const wall = (Date.now() - start) / 1000;
  const fullPeak = peak();
  await expect(button('Bình đồ')).toBeEnabled();
  let report = JSON.parse(await readFile(await download('report.json', profile + '-full.json'), 'utf8'));
  result.full = { wall, rssPeakMiB: fullPeak, ...pick(report) };
  console.log('Full', JSON.stringify(result.full));
  const tifs = [];
  for (let i = 1; i <= +runs; i++) {
    // The load average forgets this script's previous step in about a minute.
    await sleep(60000);
    const load = loadavg()[0];
    resetPeak();
    const before = rss();
    await button('Tạo Ortho…').click();
    await inDialog('Tạo Ortho').click();
    await finished();
    const rssPeakMiB = peak();
    const next = JSON.parse(await readFile(await download('report.json', profile + '-' + i + '.json'), 'utf8'));
    // Only Ortho ran again: the DEM is reused and this is a new result.
    assert.ok(next.id !== report.id && next.demResumed && next.status === 'complete', JSON.stringify(next.stages));
    report = next;
    tifs.push(await download('ortho.tif', profile + '-' + i + '.tif'));
    const labels = await page.evaluate(() => {
      const l = window.flycamOrthoLabels;
      return l && { ...l, labels: Array.from(l.labels) };
    });
    // Labels left in <out> by an earlier call must not stand for this run's.
    for (const ext of ['json', 'tif']) rmSync(join(out, profile + '-' + i + '-labels.' + ext), { force: true });
    if (labels) writeFileSync(join(out, profile + '-' + i + '-labels.json'), JSON.stringify(labels));
    const run = { load, orthoSeconds: report.stages.find((s) => s.name === 'ortho')?.seconds, rssBeforeMiB: before, rssPeakMiB, ...pick(report) };
    result.runs.push(run);
    console.log('Ortho', i, JSON.stringify({ load, orthoSeconds: run.orthoSeconds, rssPeakMiB, orthoGrid: report.orthoGrid }));
  }
  // Measured after the timed runs, so ortho_quality.py does not load the host while they run.
  for (const [n, run] of result.runs.entries()) {
    const q = join(out, profile + '-' + (n + 1) + '-quality.json');
    const base = like ?? (n ? join(out, profile + '-1-quality.json') : undefined);
    const labels = join(out, profile + '-' + (n + 1) + '-labels.json'),
      raster = labels.replace(/json$/, 'tif');
    // A failed measurement must not lose the timed runs: it is kept and fails the check at the end.
    try {
      const seams = existsSync(labels);
      if (seams) execFileSync('python', ['-c', LABELS, tifs[n], labels, raster], { stdio: 'inherit' });
      execFileSync('python', ['tools/flycam/ortho_quality.py', tifs[n], photos, '--out', q, '--crops', join(out, profile + '-' + (n + 1) + '-crops'), ...(base ? ['--like', base] : []), ...(seams ? ['--labels', raster] : [])], { stdio: 'inherit' });
      const measured = JSON.parse(await readFile(q, 'utf8'));
      const was = base ? JSON.parse(await readFile(base, 'utf8')) : { photos: [], crops: [] };
      run.quality = measured.summary;
      // A photo whose measurement broke (a bug of ours too) is replaced by the next one: on run 1 that
      // silently changes the base. Fail on it in every run.
      run.failed = measured.photos.filter((p) => p.reason?.startsWith('measurement failed')).map((p) => p.name + ': ' + p.reason);
      // A photo unreadable here and readable in the base, or the other way, changes what is compared.
      const unreadable = (reason) => /^(photo unreadable|bad EXIF|bad GPS)/.test(reason ?? '');
      const before = new Map(was.photos.map((p) => [p.name, unreadable(p.reason)]));
      run.changed = measured.photos.filter((p) => before.has(p.name) && before.get(p.name) !== unreadable(p.reason)).map((p) => p.name);
      // SC-1183 evidence: every crop has its PNG, unless it lies outside this ortho and had none in the base.
      const had = new Set(was.crops.filter((c) => c.png).map((c) => c.name));
      run.unwritten = measured.crops.filter((c) => c.skipped && (c.skipped !== 'outside the ortho' || had.has(c.name))).map((c) => c.name + ': ' + c.skipped);
    } catch (e) {
      run.quality = { error: String(e.message).slice(0, 300) };
    }
    console.log('Quality', n + 1, JSON.stringify(run.quality));
  }
  writeFileSync(join(out, profile + '.json'), JSON.stringify(result, null, 1));
  assert.deepEqual(errors, []);
  if (baseRun) assert.deepEqual([result.full.grid, result.full.coverage], [baseRun.full.grid, baseRun.full.coverage], 'the DEM differs from the base run');
  assert.equal(result.runs.length, +runs);
  const mibs = [result.full.rssPeakMiB, ...result.runs.flatMap((r) => [r.rssBeforeMiB, r.rssPeakMiB])];
  assert.ok(mibs.every((v) => Number.isFinite(v) && v > 0), 'page RSS not read: ' + JSON.stringify(mibs));
  // JSON drops an undefined time: a report without the ortho stage would lose SC-1181's number unseen.
  assert.ok(result.runs.every((r) => r.orthoSeconds > 0), 'report.json has no ortho stage time: ' + JSON.stringify(result.runs.map((r) => r.stages)));
  // SC-1182 counts a sharpness median on at least 12 windows, on every run: run 1 without like.json is the others' base.
  const MIN_WINDOWS = 12;
  assert.ok(result.runs.every((r) => r.quality.windows >= MIN_WINDOWS && !r.quality.missing?.length), 'ortho_quality measured fewer than ' + MIN_WINDOWS + ' windows (SC-1182), or lost windows the base measured: ' + JSON.stringify(result.runs.map((r) => [r.quality.windows, r.quality.missing?.length ?? 0])));
  assert.ok(result.runs.every((r) => !r.failed.length && !r.changed.length), 'photos whose measurement failed, or unreadable unlike the base: ' + JSON.stringify(result.runs.map((r) => [r.failed, r.changed])));
  assert.ok(result.runs.every((r) => !r.unwritten.length), 'crop PNGs not written: ' + JSON.stringify(result.runs.map((r) => r.unwritten)));
  console.log('PASS Flycam Ortho', profile, JSON.stringify(result.runs.map((r) => [r.orthoSeconds, r.rssPeakMiB, r.quality.sharpness_median, r.quality.patch_m2, r.quality.seam_step_median])));
} catch (e) {
  console.log(await status.innerText().catch(() => ''), errors);
  throw e;
} finally {
  await browser.close();
  app.closeAllConnections();
  app.close();
}
