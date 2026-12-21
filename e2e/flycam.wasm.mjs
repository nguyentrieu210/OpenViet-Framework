import { checkCompute } from './flycam.compute.mjs';
import { checkResume, stopAlignment } from './flycam.resume.mjs';
import { createServer } from 'node:http';
import { checkS3, testPin } from './flycam.s3.mjs';
import { chromium, expect } from '@playwright/test';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import assert from 'node:assert/strict';
await checkCompute();
const root = await mkdtemp(join(tmpdir(), 'ovf-wasm-')),
  src = join(root, 'survey.ovfly');
const browser = await chromium.launch({
  args: ['--disable-gpu', '--ignore-certificate-errors-spki-list=' + (await testPin(root))],
});
const page = await browser.newPage({ ignoreHTTPSErrors: false, viewport: { width: 1440, height: 900 } });
const blocked = [],
  errors = [];
let wasm = 0;
let allowed = '';
const app = createServer(async (req, res) => {
  const path = req.url;
  if (req.method !== 'GET' || !/^[/](flycam[.]html|assets[/](?:websfm-192[/](?:assets[/])?)?[a-zA-Z0-9_.-]+)$/.test(path)) {
    blocked.push(path);
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(join(resolve(process.argv[2]), path.slice(1)));
    if (path.endsWith('.wasm')) wasm++;
    const type = path.endsWith('.js')
      ? 'text/javascript'
      : path.endsWith('.wasm')
        ? 'application/wasm'
        : path.endsWith('.css')
          ? 'text/css'
          : 'text/html; charset=utf-8';
    const csp = path.includes('/s3.worker-')
      ? "default-src 'none';connect-src https:"
      : "default-src 'self';connect-src 'self' blob:;script-src 'self' 'wasm-unsafe-eval';img-src 'self' data: blob:;style-src 'self' 'unsafe-inline';worker-src 'self'";
    res.writeHead(200, { 'Content-Type': type, 'Content-Security-Policy': csp }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + app.address().port;
try {
  execFileSync('python', ['tools/flycam/fixture.py', src]);
  const path = join(src, 'project.json'),
    project = JSON.parse(await readFile(path, 'utf8'));
  project.profile.accelerator = 'cpu';
  await writeFile(path, JSON.stringify(project));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 160));
  });
  let photoWorkers = 0,
    viewWorkers = 0;
  page.on('worker', (w) => {
    if (/photos\.worker/.test(w.url())) photoWorkers++;
    // SPEC 118 T044: the model pane reads cloud.ply in cloud.worker, DEM and Ortho panes open tiles in tiles.worker.
    if (/(cloud|tiles)\.worker/.test(w.url())) viewWorkers++;
  });
  page.context().on('request', (r) => {
    const u = new URL(r.url());
    if (/^https?:$/.test(u.protocol) && u.origin !== origin && u.origin !== allowed) blocked.push(u.origin);
  });
  await page.goto(origin + '/flycam.html');
  const button = (name) => page.getByRole('button', { name, exact: true });
  // SPEC 117: Căn ảnh… moved to the Quy trình menu, and the toolbar's run-now buttons share the dialog buttons' names.
  const alignSettings = async () => {
    await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  };
  const inDialog = (name) => page.getByRole('dialog').getByRole('button', { name, exact: true });
  // Quy trình steps open a settings dialog; its primary button runs the step.
  const step = async (name) => {
    await (name === 'Căn ảnh' ? alignSettings() : button(name + '…').click());
    await inDialog(name).click();
  };
  const download = async (name) => {
    if (!(await button('↓ ' + name).isVisible())) await button('Xuất…').click();
    const wait = page.waitForEvent('download');
    await button('↓ ' + name).click();
    await (await wait).saveAs(join(root, name));
  };
  const open = async () => {
    const before = photoWorkers;
    await page.getByLabel('Thư mục dự án').setInputFiles(src);
    // SPEC 116 FR-1169: the reopen inspects the photos in photos.worker and keeps their thumbnails.
    await expect.poll(() => photoWorkers, { message: 'reopen without photos.worker' }).toBeGreaterThan(before);
    await expect(page.locator('.ov-fly-list button')).toHaveCount(8);
    await expect(page.locator('.ov-fly-list img').first()).toHaveJSProperty('naturalWidth', 128);
    await alignSettings();
  };
  await open();
  await inDialog('Căn ảnh').click();
  await button('Dừng').click();
  await expect(page.locator('.fly-status')).toContainText('Đã dừng');
  await step('Căn ảnh');
  await expect(page.locator('canvas')).toBeVisible({ timeout: 210000 });
  await download('report.json');
  const report = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  console.log('WASM', wasm, report.registered, report.ties, report.error, report.fit);
  assert.ok(wasm > 0 && report.registered >= 6 && report.ties >= 100);
  assert.equal(report.status, 'complete');
  assert.equal(report.config.acceleration.extraction, 'WASM');
  // SPEC 116 FR-1168: stage times, residual tables, focal source and pairing.
  const timed = (r) => {
    const sum = r.stages.reduce((s, t) => s + t.seconds, 0);
    assert.ok(r.stages.every((t) => t.name && t.seconds >= 0) && Math.abs(sum - r.seconds) <= 0.05 * r.seconds + 0.05);
    assert.ok(['user', 'exif', 'estimated'].includes(r.config.focalSource));
    assert.ok(['sequence', 'gps', 'all'].includes(r.config.pairing));
  };
  const rms = (rows) => Math.sqrt(rows.reduce((s, m) => s + m.dx ** 2 + m.dy ** 2, 0) / rows.length);
  timed(report);
  assert.deepEqual(report.stages.map((t) => t.name).slice(0, 3), ['features', 'matching', 'align']);
  const checks = report.fit.markers.filter((m) => m.role === 'check');
  assert.ok(checks.length && report.fit.markers.every((m) => m.rays >= 2 && Number.isFinite(m.dz)));
  assert.ok(Math.abs(rms(checks) - report.fit.xy) < 1e-6, JSON.stringify(report.fit.markers));
  await download('sparse.zip');
  await download('cloud.ply');
  await copyFile(join(root, 'cloud.ply'), join(root, 'original.ply'));
  const savedIds = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const db = indexedDB.open('openviet-flycam-resume-v1');
          db.onerror = () => reject(db.error);
          db.onsuccess = () => {
            const jobs = db.result.transaction('jobs').objectStore('jobs').getAllKeys();
            jobs.onsuccess = () => resolve(jobs.result);
            jobs.onerror = () => reject(jobs.error);
            db.result.close();
          };
        }),
    );
  const alignmentIds = await savedIds();
  assert.ok(alignmentIds.length);
  const incoming = await mkdtemp(join(root, 'incoming-'));
  const loadResult = () => page.getByLabel('Thư mục kết quả').setInputFiles(incoming);
  for (const f of ['report.json', 'sparse.zip']) await copyFile(join(root, f), join(incoming, f));
  // A failed import must leave the alignment and its checkpoint usable.
  for (const invalid of ['missing', 'corrupt']) {
    if (invalid === 'corrupt') await writeFile(join(incoming, 'cloud.ply'), 'truncated');
    await loadResult();
    await expect(page.locator('.fly-status')).toContainText('Thiếu hoặc sai tệp cloud.ply');
    await expect(button('Dựng điểm dày…')).toBeEnabled();
    await expect(button('Mô hình 3D')).toHaveAttribute('aria-pressed', 'true');
  }
  await step('Dựng điểm dày');
  await expect(page.locator('.fly-status')).toContainText('Dựng điểm dày', { timeout: 30000 });
  await button('Dừng').click();
  await expect(page.locator('.fly-status')).toContainText('Đã dừng');
  await step('Dựng điểm dày');
  await expect(button('Tạo DEM…')).toBeEnabled({ timeout: 150000 });
  await expect(button('↓ dsm.tif')).toHaveCount(0);
  await expect(button('Tạo Ortho…')).toBeDisabled();
  await step('Tạo DEM');
  await expect(button('Tạo Ortho…')).toBeEnabled({ timeout: 150000 });
  assert.deepEqual(await savedIds(), alignmentIds);
  await expect(button('Bình đồ')).toBeDisabled();
  await step('Tạo Ortho');
  await expect(button('Bình đồ')).toHaveAttribute('aria-pressed', 'true', { timeout: 150000 });
  await button('Xuất…').click();
  for (const f of ['report.json', 'cloud.ply', 'dsm.tif', 'dtm.tif', 'ortho.tif', 'ortho.png']) await download(f);
  await download('chm.tif');
  await download('classes.tif');
  await download('ortho.sources');
  const full = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  assert.equal(full.resumed, true);
  assert.ok(full.dense > 1000 && full.densePairs >= 2 && full.denseResumed);
  assert.ok(full.denseEngines.some((name) => name.startsWith('WASM SIMD')));
  console.log('Dense', full.dense, full.densePairs, full.coverage, full.grid, full.dsmRange, full.dtmRange);
  assert.ok(full.coverage > 0.3);
  assert.ok(full.dsmRange[0] > 48 && full.dsmRange[1] < 57 && full.dtmRange[0] > 48);
  assert.equal(full.status, 'complete');
  // SPEC 118 FR-1181: Ortho options scale the native photo cell, not the DEM cell.
  const native = (r, k) => Math.abs(r.orthoGrid.gsd - k * r.config.nativeGsd) < 1e-9 * r.orthoGrid.gsd;
  assert.ok(native(full, 1), JSON.stringify([full.grid, full.orthoGrid, full.config.nativeGsd]));
  execFileSync(
    'python',
    [
      '-c',
      [
        'import rasterio,zipfile,numpy as np',
        'with zipfile.ZipFile("sparse.zip") as z: assert {"websfm.json"}<=set(z.namelist())',
        'import json',
        'data=open("cloud.ply","rb").read()',
        'head,body=data.split(b"end_header\\n",1)',
        'count=json.load(open("report.json"))["dense"]',
        'assert b"binary_little_endian" in head and len(body)==27*count',
        'points=np.frombuffer(body,dtype=[("xyz","<f8",3),("rgb","u1",3)])',
        'assert np.isfinite(points["xyz"]).all() and points["rgb"].std()>1',
        'with rasterio.open("dtm.tif") as dtm, rasterio.open("dsm.tif") as dsm:',
        ' a=dtm.read(1,masked=True); b=dsm.read(1,masked=True)',
        ' assert dtm.transform==dsm.transform and dtm.crs==dsm.crs and (a<=b).all()',
        ' assert np.percentile(b.compressed(),99)-np.percentile(b.compressed(),10)>2',
        ' for x,y,z in [(-13,-6,53),(9,6,55),(-9,8,50),(7,-10,52)]:',
        '  i,j=dsm.index(500000+x,1200000+y); win=b[i-4:i+5,j-4:j+5]',
        '  assert win.count()>15 and abs(np.ma.median(win)-z)<0.6,(x,y,z,win.count(),np.ma.median(win))',
        'with rasterio.open("dsm.tif") as a,rasterio.open("dtm.tif") as b,rasterio.open("chm.tif") as c,rasterio.open("classes.tif") as d:',
        ' assert a.transform==b.transform==c.transform==d.transform and a.crs==c.crs==d.crs',
        ' z,g=a.read(1),b.read(1); ok=(z!=-9999)&(g!=-9999); h=np.maximum(0,z-g)',
        ' assert np.array_equal(c.read(1),np.where(ok,h,-9999))',
        ' assert np.array_equal(d.read(1),np.where(ok,np.where(h<=.25,2,np.where(h<2,3,5)),-9999))',
        'with rasterio.open("dsm.tif") as a, rasterio.open("ortho.tif") as b:',
        ' assert a.crs.to_epsg()==b.crs.to_epsg()==32648 and (a.transform.c,a.transform.f)==(b.transform.c,b.transform.f)',
        ' assert abs(b.transform.a-' + full.orthoGrid.gsd + ')<1e-9 and b.transform.e==-b.transform.a and b.width==' + full.orthoGrid.width,
        ' assert a.nodata==-9999 and a.read(1,masked=True).count()>100 and np.std(b.read(1))>1 and b.count==4',
        // SPEC 116 FR-1168: 256 px tiles, overviews down to 512 px, same pixels as the PNG.
        ' for f in (a,b):',
        '  n,w,h=0,f.width,f.height',
        '  while max(w,h)>512: n,w,h=n+1,(w+1)//2,(h+1)//2',
        '  assert set(f.block_shapes)=={(256,256)} and len(f.overviews(1))==n>0,(f.block_shapes,f.overviews(1))',
        // SPEC 118 FR-1181: the ortho is Deflate compressed, the DSM stays raw.
        '  assert f.profile["tiled"] and f.compression == (None if f is a else rasterio.enums.Compression.deflate), f.compression',
        ' from PIL import Image',
        ' png=np.asarray(Image.open("ortho.png").convert("RGBA")).transpose(2,0,1); tif=b.read(); seen=tif[3]>0',
        ' assert (tif[3]==png[3]).all() and (tif[:3,seen]==png[:3,seen]).all()',
        ' small=b.read(out_shape=(4,(b.height+1)//2,(b.width+1)//2)); assert small.shape[0]==4 and small[3].any()',
      ].join('\n'),
    ],
    { cwd: root },
  );
  console.log('PASS web DEM Ortho GeoTIFF and PLY', full.coverageBefore, '->', full.coverage);
  assert.ok(full.coverageBefore <= full.coverage);
  await checkResume(origin, root, src, full);
  await checkS3(page, browser, root, origin, (url) => {
    allowed = url;
  });
  // A stray preview from another run must never enable a map or measurement.
  await copyFile(join(root, 'ortho.tif'), join(incoming, 'ortho.png'));
  await copyFile(join(root, 'original.ply'), join(incoming, 'cloud.ply'));
  await loadResult();
  await button('Xuất…').click();
  await expect(button('↓ sparse.zip')).toBeVisible();
  await expect(button('Mô hình 3D')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Bình đồ')).toBeDisabled();
  await expect(button('↓ ortho.png')).toHaveCount(0);
  await expect(button('↓ dsm.tif')).toHaveCount(0);
  console.log('PASS failed result import preserves DEM workflow, unlisted preview ignored');
  await button('Ảnh chụp').click();
  project.marks.find((m) => m.role === 'check').xyz[0] += 5;
  await writeFile(path, JSON.stringify(project));
  await open();
  await inDialog('Chạy tự động').click();
  await expect(page.getByText('Điểm kiểm không đạt', { exact: true })).toBeVisible({ timeout: 210000 });
  await expect(button('↓ ortho.tif')).toHaveCount(0);
  await expect(button('WebP và S3')).toHaveCount(0);
  await expect(button('Tạo DEM…')).toBeDisabled();
  await page.goto(origin + '/flycam.html');
  execFileSync(
    'python',
    [
      '-c',
      [
        'from pathlib import Path',
        'from PIL import Image, TiffImagePlugin',
        'r=TiffImagePlugin.IFDRational',
        'for i,(x,y) in enumerate([(-8,-5),(0,-5),(8,-5),(8,4),(0,4),(-8,4),(-5,0),(5,0)]):',
        ' im=Image.open("images/%d.jpg"%i)',
        ' exif=Image.Exif()',
        ' exif[0x8825]={1:"N",2:(r(10),r(30),r(1000+y*3,100)),3:"E",4:(r(105),r(0),r(1000+x*3,100)),5:0,6:r(900+13*(i%3),10)}',
        ' im.save("gps%d.jpg"%i,exif=exif,quality=98)',
      ].join('\n'),
    ],
    { cwd: src },
  );
  await page
    .getByLabel('Chọn ảnh JPEG')
    .setInputFiles(Array.from({ length: 8 }, (_, i) => join(src, 'gps' + i + '.jpg')));
  // SPEC 117 FR-1172: photos from the file input are copied only on request; the reload below needs them.
  await page.getByLabel('Chép ảnh vào trình duyệt').check();
  await alignSettings();
  await expect(page.getByLabel('Sản phẩm khi chạy tự động')).toHaveValue('gps');
  await button('Tiết kiệm').click();
  // SPEC 123: the first output TIFF exists but Chromium refuses its first read.
  await page.evaluate(() => {
    const slice = File.prototype.slice;
    File.prototype.slice = function (...args) {
      if (this.name === 'ortho.tif' && args[0] === 0 && args[1] === 1) {
        delete File.prototype.slice;
        throw new DOMException('Blob quota', 'NotReadableError');
      }
      return slice.apply(this, args);
    };
  });
  await inDialog('Chạy tự động').click();
  await expect(button('Bình đồ')).toBeEnabled({ timeout: 210000 });
  await download('report.json');
  const gps = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  assert.equal(gps.fit.epsg, 32648);
  timed(gps);
  assert.ok(native(gps, 2) && gps.config.quality.ortho === 2 && gps.demResumed);
  assert.ok(gps.warnings.some((w) => w.includes('ô ×2')));
  console.log('PASS Ortho memory retry preserves DEM');
  // GPS fit: one residual per registered camera, the same RMS as fit.xy; no EXIF 35 mm focal here.
  assert.equal(gps.fit.cameras.length, gps.registered);
  assert.ok(Math.abs(rms(gps.fit.cameras) - gps.fit.xy) < 1e-6);
  assert.equal(gps.config.focalSource, 'estimated');
  assert.ok(gps.warnings.some((w) => /^Căn ảnh · tiêu cự tự tính \d+ px\.$/.test(w)));
  console.log('Stages', JSON.stringify(gps.stages), gps.config.pairing, gps.coverageBefore, '->', gps.coverage, gps.warnings[0]);
  assert.ok(gps.dense > 1000 && gps.files['dtm.tif']);
  assert.ok(gps.files['ortho.tif'] && gps.files['dsm.tif']);
  console.log(
    'PASS GPS JPEG without project or installation',
    gps.registered,
    gps.ties,
    gps.config.acceleration,
  );
  await alignSettings();
  await expect(page.getByLabel('Ghép ưu tiên chi tiết (thử nghiệm)')).not.toBeChecked();
  const wantedOrtho=await page.getByLabel('Độ phân giải Ortho').inputValue();
  assert.equal(wantedOrtho,'1'); // temporary quota fallback does not change the preference
  await page.getByLabel('Độ phân giải Ortho').selectOption('4');
  await inDialog('Đóng').click();
  await expect(button('Bình đồ')).toBeEnabled();
  await alignSettings();
  await expect(page.getByLabel('Độ phân giải Ortho')).toHaveValue(wantedOrtho);
  await inDialog('Đóng').click();
  // Change each later step independently, including after restoring from disk.
  const readReport = async () => {
    await download('report.json');
    return JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  };
  await button('Tạo DEM…').click();
  await page.getByLabel('Độ phân giải DEM').selectOption('2');
  await button('Tạo DEM').click();
  await expect(button('Tạo Ortho…')).toBeEnabled({ timeout: 90000 });
  const half = await readReport();
  assert.equal(half.grid.gsd, gps.grid.gsd * 2);
  assert.equal(half.files['cloud.ply'], gps.files['cloud.ply']);
  assert.equal(half.files['ortho.tif'], undefined);
  assert.ok(half.denseResumed && half.resumed);
  await button('Tạo Ortho…').click();
  await page.getByLabel('Độ phân giải Ortho').selectOption('4');
  await button('Tạo Ortho').click();
  await expect(button('Bình đồ')).toHaveAttribute('aria-pressed', 'true', { timeout: 90000 });

  const coarse = await readReport();
  assert.ok(native(coarse, 4) && coarse.config.orthoPixels === 800, JSON.stringify([coarse.orthoGrid, coarse.config]));
  assert.equal(coarse.files['dsm.tif'], half.files['dsm.tif']);
  assert.ok(coarse.demResumed);
  await download('dsm.tif');
  await download('ortho.tif');
  for (const layer of ['dtm.tif','chm.tif','classes.tif']) await download(layer);
  execFileSync(
    'python',
    [
      '-c',
      [
        'import rasterio, numpy as np',
        'with rasterio.open("dsm.tif") as a,rasterio.open("dtm.tif") as b,rasterio.open("chm.tif") as c,rasterio.open("classes.tif") as d:',
        ' assert a.transform==b.transform==c.transform==d.transform and a.crs==c.crs==d.crs',
        ' z,g=a.read(1),b.read(1); ok=(z!=-9999)&(g!=-9999); h=np.maximum(0,z-g)',
        ' assert np.array_equal(c.read(1),np.where(ok,h,-9999))',
        ' assert np.array_equal(d.read(1),np.where(ok,np.where(h<=.25,2,np.where(h<2,3,5)),-9999))',
        'with rasterio.open("dsm.tif") as a, rasterio.open("ortho.tif") as b:',
        ' assert a.crs == b.crs and a.transform.c == b.transform.c and a.transform.f == b.transform.f',
        ' assert abs(b.transform.a - ' + coarse.orthoGrid.gsd + ') < 1e-9 and b.width == ' + coarse.orthoGrid.width,
        ' assert b.read(4).max() == 255',
      ].join('\n'),
    ],
    { cwd: root },
  );
  await page.reload();
  await page
    .locator('.fly-recovery article')
    .filter({ hasText: 'Chuyến bay mới' })
    .getByRole('button', { name: 'Mở kết quả đã lưu' })
    .click();
  await expect(button('Bình đồ')).toBeEnabled({ timeout: 30000 });
  // SPEC 118 T039: a run that builds a new Ortho over the shown one asks first, unless its autosave holds the shown
  // run at the same quality. Answers are queued; any other dialog is dismissed, as Playwright does by default.
  const asked = [],
    answers = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    return answers.shift() ? d.accept() : d.dismiss();
  });
  // SPEC 118 T032: Tạo Ortho again at the same quality lets the shown Ortho go first, so Bình đồ closes while it
  // runs. Kept, old and new can pass the 2 GiB of Blobs Chrome holds in memory where it cannot page them to disk.
  await page.evaluate(() => {
    const view = () => document.querySelector('[data-command="flycam:view.ortho"]');
    globalThis.orthoLetGo = false;
    new MutationObserver(() => {
      if (globalThis.orthoLetGo || view()?.getAttribute('aria-disabled') !== 'true') return;
      globalThis.orthoLetGo = true;
      // T038: the Ortho stage of this flight takes under a second, so Dừng goes from here as Bình đồ closes.
      if (globalThis.stopOnLetGo) [...document.querySelectorAll('.fly-status button')].find((b) => b.textContent === 'Dừng')?.click();
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-disabled'] });
  });
  await button('Tạo Ortho…').click();
  await button('Tạo Ortho').click();
  await expect(button('Xuất…')).toBeEnabled({ timeout: 90000 });
  await expect(button('Bình đồ')).toBeEnabled();
  assert.ok(await page.evaluate(() => globalThis.orthoLetGo), 'Bình đồ stayed open while Tạo Ortho ran again');
  assert.deepEqual(asked, [], 'asked although the autosave holds the shown Ortho at the same quality');
  // SPEC 118 T037, T038: Tự lưu turned off and on drops the checkpoint, so Tạo Ortho reuses nothing shown and runs the
  // whole chain. Stopped while it aligns, the shown Ortho stays: it goes only as the new one starts.
  const autosaveAgain = async () => {
    await page.getByLabel('Tự lưu trên máy').uncheck();
    await page.getByLabel('Tự lưu trên máy').check();
  };
  await autosaveAgain();
  await page.evaluate(() => (globalThis.orthoLetGo = false));
  // T039: the new autosave holds nothing shown, so Tạo Ortho asks; Hủy starts nothing and keeps Bình đồ.
  const jobs = (await savedIds()).length;
  await button('Tạo Ortho…').click();
  await button('Tạo Ortho').click();
  await expect.poll(() => asked.length, { message: 'Tạo Ortho over the shown Ortho did not ask' }).toBe(1);
  assert.match(asked[0], /bỏ bình đồ đang hiện/);
  await page.waitForTimeout(500);
  await expect(page.locator('.fly-status progress')).toHaveCount(0);
  await expect(button('Bình đồ')).toBeEnabled();
  assert.deepEqual([await page.evaluate(() => globalThis.orthoLetGo), (await savedIds()).length], [false, jobs], 'a run started after Hủy');
  answers.push(true);
  await button('Tạo Ortho…').click();
  await button('Tạo Ortho').click();
  await stopAlignment(page);
  await expect(page.locator('.fly-status')).toContainText('Đã dừng');
  assert.equal(await page.evaluate(() => globalThis.orthoLetGo), false, 'Bình đồ closed for a run stopped before its Ortho');
  await button('Xuất…').click();
  await expect(button('↓ ortho.png')).toBeVisible();
  // Stopped as its Ortho starts, what is left exports a report.json listing only the files it holds, with their
  // SHA-256 (Mở kết quả).
  await autosaveAgain();
  await page.evaluate(() => (globalThis.stopOnLetGo = true));
  // T044: the model and DEM panes stay mounted while Bình đồ closes, and keep what they loaded.
  await expect(page.locator('[data-pane="model"] .fly-view')).toHaveCount(1);
  await expect(page.locator('[data-pane="dem"] .fly-raster')).toHaveCount(1);
  const loaded = viewWorkers;
  answers.push(true);
  await button('Tạo Ortho…').click();
  await button('Tạo Ortho').click();
  await expect
    .poll(() => page.evaluate(() => globalThis.orthoLetGo), { message: 'Bình đồ stayed open with Tự lưu on again', timeout: 210000 })
    .toBe(true);
  await expect(page.locator('.fly-status')).toContainText('Đã dừng');
  await page.evaluate(() => (globalThis.stopOnLetGo = false));
  await button('Xuất…').click();
  await expect(button('↓ report.json')).toBeVisible();
  await expect(button('↓ ortho.png')).toHaveCount(0);
  await expect(button('↓ ortho.tif')).toHaveCount(0);
  const left = await readReport();
  assert.ok(!left.orthoGrid && left.files['dsm.tif'] && !Object.keys(left.files).some((f) => f.startsWith('ortho.')), JSON.stringify(left.files));
  for (const [f, sum] of Object.entries(left.files)) {
    await download(f);
    assert.equal(createHash('sha256').update(await readFile(join(root, f))).digest('hex'), sum, f);
  }
  assert.equal(viewWorkers, loaded, 'the model or DEM pane loaded again when Bình đồ closed');
  await button('Tạo Ortho…').click();
  await expect(page.getByLabel('Độ phân giải Ortho')).toHaveValue('4');
  await page.getByLabel('Độ phân giải Ortho').selectOption('1');
  await button('Tạo Ortho').click();
  await expect(button('Xuất…')).toBeEnabled({ timeout: 90000 });
  // A new result loads its panes again, Bình đồ included.
  await expect(button('Bình đồ')).toBeEnabled();
  await expect.poll(() => viewWorkers, { message: 'a new result did not load its panes' }).toBeGreaterThan(loaded);
  const fine = await readReport();
  assert.ok(fine.demResumed && fine.denseResumed && fine.resumed);
  assert.equal(fine.files['dsm.tif'], half.files['dsm.tif']);
  assert.ok(native(fine, 1));
  assert.notEqual(fine.files['ortho.tif'], coarse.files['ortho.tif']);
  await button('Dựng điểm dày…').click();
  await page.getByLabel('Chất lượng điểm dày').selectOption('640');
  await button('Dựng điểm dày').click();
  await expect(button('Tạo DEM…')).toBeEnabled({ timeout: 150000 });
  const fast = await readReport();
  assert.ok(fast.resumed && !fast.denseResumed);
  assert.equal(fast.config.densePixels, 640);
  assert.equal(fast.config.alignmentPixels, gps.config.alignmentPixels);
  assert.equal(fast.files['sparse.zip'], gps.files['sparse.zip']);
  assert.notEqual(fast.files['cloud.ply'], gps.files['cloud.ply']);
  assert.equal(fast.files['dsm.tif'], undefined);
  await step('Tạo DEM');
  await expect(button('Tạo Ortho…')).toBeEnabled({ timeout: 60000 });
  await button('Tạo Ortho…').click();
  // SPEC 118 FR-1181: no source-photo option any more; Cao samples the 800 px originals over a 640 px cloud.
  await expect(page.getByLabel('Độ phân giải Ortho').locator('option')).toHaveText([/^Cao · /, /^Cân bằng · /, /^Nhanh · /]);
  await page.getByLabel('Độ phân giải Ortho').selectOption('1');
  await button('Tạo Ortho').click();
  await expect(button('Xuất…')).toBeEnabled({ timeout: 90000 });
  const sourceGrid = await readReport();
  assert.ok(sourceGrid.config.quality.ortho === 1 && native(sourceGrid, 1));
  assert.equal(sourceGrid.config.orthoPixels, 800);
  assert.equal(sourceGrid.config.densePixels, 640);
  assert.ok(sourceGrid.orthoGrid.gsd < fast.denseGsd && sourceGrid.demResumed);
  assert.equal(sourceGrid.files['cloud.ply'], fast.files['cloud.ply']);
  console.log(
    'PASS independent dense, DEM, Ortho, resume and SHA-256 reuse',
    gps.config.alignmentPixels,
    fast.config.densePixels,
    half.grid,
    coarse.orthoGrid,
  );
  // Asked three times, Hủy then the two runs after Tự lưu off and on: the later runs start with no Ortho shown.
  assert.equal(asked.length, 3, JSON.stringify(asked));
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  console.log('PASS Flycam WASM, CPU, cancel/retry, 5m rejection, no uploads');
} catch (error) {
  console.log((await page.locator('body').innerText()).slice(0, 1200), errors, blocked);
  throw error;
} finally {
  app.closeAllConnections();
  app.close();
  await browser.close();
  await rm(root, { recursive: true, force: true });
}
