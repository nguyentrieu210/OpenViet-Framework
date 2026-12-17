// SPEC 116 result viewer in Chromium: WebGL2 cloud.ply, the Canvas 2D view without WebGL2, a broken
// cloud.ply, WebGL context loss, DEM height readout, ramp and hillshade redraw time, measurements,
// cloud.las export and the report tables. The real Results components run in the bench harness page
// (apps/web/bench/flycam-viewer, mode=e2e) on a small generated result, so no pipeline run is needed.
//   node e2e/flycam.viewer.mjs [flycam dist: not used]
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const web = resolve('apps/web'),
  here = join(web, 'bench/flycam-viewer');
const dist = mkdtempSync(join(tmpdir(), 'ovf-viewer-e2e-'));
const { build } = await import(createRequire(join(web, 'package.json')).resolve('vite'));
await build({
  root: here,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  base: '/',
  esbuild: { jsx: 'automatic' },
  worker: { format: 'es' },
  build: { outDir: dist, emptyOutDir: true, chunkSizeWarningLimit: 1e5, rollupOptions: { input: join(here, 'index.html') } },
});

// 50000 points on a 150 x 100 m slope in UTM 48N, the report sample is the first 500.
let seed = 7;
const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const N = 50000;
const cloud = Array.from({ length: N }, () => {
  const x = rnd() * 150,
    y = rnd() * 100;
  return [500000 + x, 1200000 - y, 20 + 0.05 * x + 0.1 * y, 90 + Math.floor(rnd() * 60), 120, 80];
});
function ply(points) {
  const head = Buffer.from(
    `ply\nformat binary_little_endian 1.0\nelement vertex ${points.length}\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`,
  );
  const body = Buffer.alloc(27 * points.length);
  points.forEach((p, i) => {
    for (let k = 0; k < 3; k++) body.writeDoubleLE(p[k], 27 * i + 8 * k);
    body.set(p.slice(3), 27 * i + 24);
  });
  return Buffer.concat([head, body]);
}
const cloudPly = ply(cloud);

// DEM as the web writes it today (surface.ts): single strip, float32, pixel-is-area, NoData -9999.
const grid = { left: 500000, top: 1200000, gsd: 0.5, width: 300, height: 200 };
const height = (i, j) => (i < 4 && j < 4 ? -9999 : 20 + 0.025 * i + 0.05 * j + ((i * 7 + j * 3) % 10) * 0.01);
const z = new Float32Array(grid.width * grid.height);
for (let j = 0; j < grid.height; j++) for (let i = 0; i < grid.width; i++) z[j * grid.width + i] = height(i, j);
function tiff(g, epsg, values) {
  const head = Buffer.alloc(512);
  let pos = 10;
  const tag = (id, type, count, value) => {
    head.writeUInt16LE(id, pos);
    head.writeUInt16LE(type, pos + 2);
    head.writeUInt32LE(count, pos + 4);
    head.writeUInt32LE(value, pos + 8);
    pos += 12;
  };
  head.writeUInt16LE(0x4949, 0);
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(8, 4);
  for (const t of [
    [256, 4, 1, g.width], [257, 4, 1, g.height], [258, 3, 1, 32], [259, 3, 1, 1], [262, 3, 1, 1], [273, 4, 1, 512],
    [277, 3, 1, 1], [278, 4, 1, g.height], [279, 4, 1, values.byteLength], [284, 3, 1, 1], [339, 3, 1, 3],
    [33550, 12, 3, 264], [33922, 12, 6, 288], [34735, 3, 20, 336], [42113, 2, 6, 376],
  ])
    tag(...t);
  head.writeUInt16LE((pos - 10) / 12, 8);
  [g.gsd, g.gsd, 0, 0, 0, 0, g.left, g.top, 0].forEach((v, i) => head.writeDoubleLE(v, 264 + 8 * i));
  [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg, 3076, 0, 1, 9001].forEach((v, i) => head.writeUInt16LE(v, 336 + 2 * i));
  head.write('-9999\0', 376, 'latin1');
  return Buffer.concat([head, Buffer.from(values.buffer, values.byteOffset, values.byteLength)]);
}
const dsmTif = tiff(grid, 32648, z);

const sha = '0'.repeat(64);
const report = (files) =>
  JSON.stringify({
    version: 1, id: 'bench', project: 'bench', source: 'bench', status: 'complete', colmap: 'e2e',
    ties: 1234, error: 0.71, registered: 12, total: 12, unregistered: [], seconds: 45,
    config: { mode: 'web', memoryMiB: 4096, side: 1800, threads: 4, stage: 'full', pairs: 'all', focalSource: 'exif', pairing: 'gps', freeMiB: 9000 },
    fit: {
      mode: 'gps',
      epsg: 32648,
      markers: [
        { id: 'GCP1', role: 'control', dx: 0.012, dy: -0.02, dz: 0.031, rays: 5 },
        { id: 'CP1', role: 'check', dx: 0.03, dy: 0.04, dz: -0.05, rays: 4 },
      ],
      cameras: [
        { index: 0, dx: 0.5, dy: -0.4, dz: 1.2 },
        { index: 1, dx: -0.3, dy: 0.2, dz: -0.8 },
      ],
    },
    stages: [
      { name: 'matching', seconds: 20 },
      { name: 'dense', seconds: 15 },
      { name: 'dem', seconds: 7 },
    ],
    grid, orthoGrid: grid, dsmRange: [20, 37],
    warnings: [],
    points: cloud.slice(0, 500),
    cameras: Array.from({ length: 12 }, (_, i) => ({ index: i, center: [500010 + 12 * i, 1199950, 80] })),
    files: Object.fromEntries(files.map((f) => [f, sha])),
  });

let served = {};
const server = createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.startsWith('/e2e/')) {
    const body = served[p.slice(5)];
    return body === undefined ? res.writeHead(404).end() : res.writeHead(200).end(body);
  }
  const file = join(dist, p === '/' ? 'index.html' : p.slice(1));
  if (p.includes('..') || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' }[extname(file)];
  res.writeHead(200, type ? { 'Content-Type': type } : {}).end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = 'http://127.0.0.1:' + server.address().port;

const swiftshader = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ args: swiftshader });
const errors = [];
async function open(b, pane, files, block) {
  served = files;
  const page = await b.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(pane + ': ' + e.message));
  page.setDefaultTimeout(30000);
  if (block) await page.route(block, (r) => r.abort());
  await page.goto(origin + '/?mode=e2e&pane=' + pane);
  await page.waitForFunction(() => window.__bench?.ready);
  assert.equal(await page.evaluate(() => window.__bench.error), undefined);
  return page;
}
const idle = (page) => page.waitForFunction(() => !document.querySelector('[data-busy]'));
// Drawn (non-transparent) pixels of the 3D canvas; WebGL keeps its buffer, so it can be copied any time.
const painted = (page) =>
  page.evaluate(() => {
    const src = document.querySelector('canvas[aria-label="Mô hình điểm và camera"]');
    const c = document.createElement('canvas');
    [c.width, c.height] = [src.width, src.height];
    const x = c.getContext('2d');
    x.drawImage(src, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
    return n;
  });
async function turn(page) {
  const canvas = page.locator('canvas[aria-label="Mô hình điểm và camera"]');
  const b = await canvas.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 90, b.y + b.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  await page.mouse.wheel(0, -240);
  await canvas.focus();
  for (const key of ['ArrowLeft', 'ArrowUp', '+', '-']) await page.keyboard.press(key);
}
const f2 = (v) => v.toLocaleString('vi-VN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

try {
  // Whole binary cloud.ply in WebGL2, then drag, wheel and keys, then a lost and restored context.
  let page = await open(browser, 'model', { 'report.json': report(['cloud.ply']), 'cloud.ply': cloudPly });
  assert.equal(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), true);
  await expect(page.locator('.fly-hint')).toContainText('Hiển thị 50.000 / 50.000 điểm');
  await idle(page);
  assert.ok((await painted(page)) > 2000);
  // One canvas per pane (other flows locate it as `canvas`); camera numbers are SVG text.
  await expect(page.locator('canvas')).toHaveCount(1);
  await expect(page.locator('.fly-view svg text')).toHaveCount(12);
  await expect(page.locator('.fly-view svg text').first()).toHaveText('1');
  await turn(page);
  await idle(page);
  assert.ok((await painted(page)) > 2000);
  await page.evaluate(async () => {
    const gl = document.querySelector('canvas[aria-label="Mô hình điểm và camera"]').getContext('webgl2');
    const lose = gl.getExtension('WEBGL_lose_context');
    lose.loseContext();
    await new Promise((ok) => setTimeout(ok, 200));
    lose.restoreContext();
  });
  await expect.poll(() => painted(page), { timeout: 20000 }).toBeGreaterThan(2000);
  await page.close();

  // A truncated cloud.ply is refused with its reason; the report sample stays on screen.
  page = await open(browser, 'model', { 'report.json': report(['cloud.ply']), 'cloud.ply': cloudPly.subarray(0, -5) });
  await expect(page.locator('.fly-hint')).toContainText(
    'Hiển thị 500 điểm mẫu · cloud.ply không đọc được: PLY thiếu 5 byte so với 50000 điểm khai báo.',
  );
  await idle(page);
  assert.ok((await painted(page)) > 100);
  await page.close();

  // DEM: X, Y and the GeoTIFF value of the cell under the pointer.
  page = await open(browser, 'dem', { 'report.json': report(['dsm.tif', 'dsm.png']), 'dsm.tif': dsmTif, 'dsm.png': await pngOf(browser) });
  await idle(page);
  const bar = page.getByRole('toolbar', { name: 'Công cụ xem và đo' });
  await expect(bar).toContainText('GeoTIFF một dải');
  const raster = page.locator('canvas.fly-raster');
  // Home fits the whole grid to the canvas as it is now; cell centres follow from that view.
  await raster.focus();
  await page.keyboard.press('Home');
  const geometry = await raster.evaluate((el) => ({ w: el.width, h: el.height, left: el.getBoundingClientRect().left, top: el.getBoundingClientRect().top }));
  const scale = Math.min(geometry.w / grid.width, geometry.h / grid.height),
    vx = -(geometry.w / scale - grid.width) / 2,
    vy = -(geometry.h / scale - grid.height) / 2;
  const client = (i, j) => [geometry.left + (i + 0.5 - vx) * scale, geometry.top + (j + 0.5 - vy) * scale];
  await page.mouse.move(...client(10, 10));
  await expect(bar.locator('span[aria-live="off"]')).toContainText('Z ');
  const moved = await raster.evaluate((el) => el.getBoundingClientRect().top);
  assert.equal(moved, geometry.top, 'the readout must not move the canvas');
  const readout = bar.locator('span[aria-live="off"]');
  for (const [i, j] of [
    [123, 77],
    [250, 15],
  ]) {
    await page.mouse.move(...client(i, j));
    await expect(readout).toHaveText(
      `X ${f2(grid.left + (i + 0.5) * grid.gsd)} · Y ${f2(grid.top - (j + 0.5) * grid.gsd)} (EPSG:32648) · Z ${f2(z[j * grid.width + i])} m`,
    );
  }
  await page.mouse.move(...client(1, 1));
  await expect(readout).toContainText('Z không có');

  // A new ramp or hillshade redraws the visible tiles from the worker's raw tiles.
  const redraw = (what) =>
    page.evaluate(async (what) => {
      const root = document.querySelector('.fly-view');
      const pixel = () => [...root.querySelector('canvas').getContext('2d').getImageData(400, 300, 1, 1).data].join();
      const before = pixel();
      const t0 = performance.now();
      const done = new Promise((ok) => {
        let seen = false;
        new MutationObserver((_, mo) => {
          if (root.hasAttribute('data-busy')) seen = true;
          else if (seen) mo.disconnect(), ok();
        }).observe(root, { attributes: true, attributeFilter: ['data-busy'] });
      });
      if (what === 'ramp') {
        const select = root.querySelector('select[aria-label="Thang màu"]');
        select.value = 'Viridis';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else [...root.querySelectorAll('button')].find((b) => b.textContent === 'Bóng địa hình').click();
      await done;
      return { ms: performance.now() - t0, changed: pixel() !== before };
    }, what);
  for (const what of ['ramp', 'shade']) {
    const { ms, changed } = await redraw(what);
    console.log(`redraw after ${what}: ${ms.toFixed(1)} ms`);
    assert.ok(changed && ms <= 100, what + ' ' + ms);
  }

  // Surface length, profile CSV and volume against a typed base on the original grid.
  for (const [i, j] of [
    [60, 40],
    [220, 60],
    [150, 170],
  ])
    await page.mouse.click(...client(i, j));
  await expect(bar).toContainText(/theo bề mặt [\d.]+ m/);
  await page.getByRole('button', { name: 'Mặt cắt', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Mặt cắt dọc tuyến' })).toBeVisible();
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Tải CSV' }).click()]);
  const rows = readFileSync(await csv.path(), 'utf8').trim().split('\n');
  assert.equal(rows[0], 'khoang_cach_m,x,y,z');
  // A sample every half cell; clicks land within a fraction of a cell of the intended centres.
  assert.ok(rows.length > 1.9 * (Math.hypot(160, 20) + Math.hypot(70, 110)), String(rows.length));
  await page.getByLabel('Mặt đáy thể tích').selectOption('value');
  await page.getByLabel('Cao độ mặt đáy (m)').fill('25');
  await page.getByRole('button', { name: 'Thể tích', exact: true }).click();
  await expect(page.locator('p[role=status]')).toContainText(/^Mặt đáy 25,00 m · Đào [\d.,]+ m³ · Đắp [\d.,]+ m³ · Diện tích [\d.,]+ m²$/);
  await page.close();

  // A worker that cannot start (module script blocked) leaves an error, not a pane busy forever.
  for (const [pane, files, block, text] of [
    ['dem', { 'report.json': report(['dsm.tif', 'dsm.png']), 'dsm.tif': dsmTif, 'dsm.png': await pngOf(browser) }, /tiles\.worker/, 'Không hiển thị được dsm'],
    ['model', { 'report.json': report(['cloud.ply']), 'cloud.ply': cloudPly }, /cloud\.worker/, 'cloud.ply không đọc được'],
  ]) {
    served = files;
    page = await browser.newPage();
    await page.route(block, (r) => r.abort());
    await page.goto(origin + '/?mode=e2e&pane=' + pane);
    await expect(page.locator('.fly-view')).toContainText(text);
    await idle(page);
    await page.close();
  }

  // SPEC 116 FR-1169: photos inspected in workers show their thumbnails; tiles reused for photos
  // without one drop the old image and show the new photo. Also when photos.worker cannot load: it
  // fires `error` once and then never answers.
  for (const block of [undefined, /photos\.worker/]) {
    page = await open(browser, 'photos', {}, block);
    const tiles = () =>
      page.evaluate(() => {
        const list = document.querySelector('.ov-fly-list').getBoundingClientRect();
        return [...document.querySelectorAll('.ov-fly-list > button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { src: b.querySelector('img')?.src, shown: r.bottom > list.top && r.top < list.bottom };
        });
      });
    const old = (await tiles()).map((t) => t.src);
    assert.ok(old.length === 40 && old.every(Boolean), String(block));
    await page.evaluate(() => window.__bench.swap());
    await expect.poll(async () => (await tiles()).filter((t) => old.includes(t.src)).length).toBe(0);
    await expect.poll(async () => (await tiles()).filter((t) => t.shown && !t.src).length).toBe(0);
    await page.close();
  }

  // Report tables and the run settings.
  page = await open(browser, 'report', { 'report.json': report([]) });
  await expect(page.getByRole('table', { name: 'Thời gian từng bước' })).toContainText('Ghép điểm');
  await expect(page.getByRole('table', { name: 'Thời gian từng bước' }).locator('tfoot')).toContainText('42.0');
  await expect(page.getByRole('table', { name: 'Sai số mốc' })).toContainText('RMSE điểm kiểm (1)');
  await expect(page.locator('details summary')).toContainText('Sai số tâm chụp so với GPS (2 ảnh)');
  await expect(page.locator('.fly-report')).toContainText('Tiêu cự theo EXIF tiêu cự 35 mm');
  await page.close();

  // cloud.las from cloud.ply in a worker: LAS 1.4 PDRF 7, every point, bounds within 1 mm, UTM WKT.
  page = await open(browser, 'export', { 'report.json': report(['cloud.ply']), 'cloud.ply': cloudPly });
  const [las] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /cloud\.las/ }).click()]);
  assert.equal(las.suggestedFilename(), 'cloud.las');
  const b = readFileSync(await las.path());
  assert.equal(b.toString('latin1', 0, 4), 'LASF');
  assert.deepEqual([b[24], b[25], b[104], b.readUInt16LE(105)], [1, 4, 7, 36]);
  assert.equal(b.readBigUInt64LE(247), BigInt(N));
  assert.equal(b.length, b.readUInt32LE(96) + 36 * N);
  for (let k = 0; k < 3; k++) {
    const v = cloud.map((p) => p[k]);
    assert.ok(Math.abs(b.readDoubleLE(179 + 16 * k) - Math.max(...v)) <= 0.001);
    assert.ok(Math.abs(b.readDoubleLE(187 + 16 * k) - Math.min(...v)) <= 0.001);
  }
  assert.match(b.toString('latin1', 375 + 54, b.readUInt32LE(96)), /UTM zone 48N.*AUTHORITY\["EPSG","32648"\]\]/);
  await page.close();
  await browser.close();

  // Chromium without WebGL2: the Canvas 2D view with its reason, and it still turns.
  const flat = await chromium.launch({ args: ['--disable-webgl2'] });
  try {
    page = await open(flat, 'model', { 'report.json': report(['cloud.ply']), 'cloud.ply': cloudPly });
    assert.equal(await page.evaluate(() => document.createElement('canvas').getContext('webgl2')), null);
    await expect(page.locator('.fly-hint')).toContainText('Trình duyệt không có WebGL2 nên chỉ xem tối đa 14.000 điểm mẫu bằng Canvas 2D.');
    await expect.poll(() => painted(page)).toBeGreaterThan(100);
    await turn(page);
    await expect.poll(() => painted(page)).toBeGreaterThan(100);
  } finally {
    await flat.close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS Flycam viewer: WebGL2 cloud.ply, broken PLY, context loss, 2D without WebGL2, DEM readout and redraw, measurements, LAS, report tables, photo tiles');
} finally {
  await browser.close();
  server.close();
  rmSync(dist, { recursive: true, force: true });
}

/** Grey PNG preview the size of the grid, made by Chromium. */
async function pngOf(b) {
  const p = await b.newPage();
  const data = await p.evaluate(({ width, height }) => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [width, height];
    const x = c.getContext('2d');
    x.fillStyle = '#888';
    x.fillRect(0, 0, width, height);
    return c.toDataURL('image/png').split(',')[1];
  }, grid);
  await p.close();
  return Buffer.from(data, 'base64');
}
