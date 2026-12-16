import { chromium, expect } from '@playwright/test';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import assert from 'node:assert/strict';
const root = await mkdtemp(join(tmpdir(), 'ovf-wasm-')),
  src = join(root, 'survey.ovfly');
const browser = await chromium.launch({ args: ['--disable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const blocked = [],
  errors = [];
let wasm = 0;
const origin = 'http://127.0.0.1:17164';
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
  await page.context().route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (
      r.request().method() !== 'GET' ||
      u.origin !== origin ||
      !/^\/(flycam\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(u.pathname)
    ) {
      blocked.push(u.href);
      return r.abort();
    }
    if (u.pathname.endsWith('.wasm')) wasm++;
    return r.fulfill({ path: join(resolve(process.argv[2]), u.pathname.slice(1)) });
  });
  await page.goto(origin + '/flycam.html');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const download = async (name) => {
    const wait = page.waitForEvent('download');
    await button('↓ ' + name).click();
    await (await wait).saveAs(join(root, name));
  };
  const open = async () => {
    await page.getByLabel('Thư mục dự án').setInputFiles(src);
    await expect(page.locator('.ov-fly-list button')).toHaveCount(8);
    await button('Tiếp tục').click();
  };
  await open();
  await button('Căn ảnh').click();
  await button('Dừng').click();
  await expect(page.getByRole('status')).toContainText('Đã dừng');
  await button('Căn ảnh').click();
  await expect(page.locator('canvas')).toBeVisible({ timeout: 120000 });
  await download('report.json');
  const report = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  console.log('WASM', wasm, report.registered, report.ties, report.error, report.fit);
  assert.ok(wasm > 0 && report.registered >= 6 && report.ties >= 100);
  assert.equal(report.status, 'complete');
  assert.equal(report.config.acceleration.extraction, 'WASM');
  await download('sparse.zip');
  await download('cloud.ply');
  await button('Tạo DEM').click();
  await expect(button('Tạo Ortho')).toBeVisible({ timeout: 30000 });
  await expect(button('Bình đồ')).toHaveCount(0);
  await button('Tạo Ortho').click();
  await expect(button('Bình đồ')).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  await button('Xuất sản phẩm').click();
  for (const f of ['report.json', 'dsm.tif', 'ortho.tif']) await download(f);
  const full = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  assert.equal(full.resumed, true);
  execFileSync(
    'python',
    [
      '-c',
      [
        'import rasterio,zipfile,numpy as np',
        'with zipfile.ZipFile("sparse.zip") as z: assert {"cameras.bin","images.bin","points3D.bin"}<=set(z.namelist())',
        'assert open("cloud.ply").readline().strip()=="ply"',
        'with rasterio.open("dsm.tif") as a, rasterio.open("ortho.tif") as b:',
        ' assert a.crs.to_epsg()==b.crs.to_epsg()==32648 and a.transform==b.transform',
        ' assert a.nodata==-9999 and a.read(1,masked=True).count()>100 and np.std(b.read(1))>1 and b.count==4',
      ].join('\n'),
    ],
    { cwd: root },
  );
  console.log('PASS web DEM Ortho GeoTIFF and PLY');
  await button('Ảnh').click();
  project.marks.find((m) => m.role === 'check').xyz[0] += 5;
  await writeFile(path, JSON.stringify(project));
  await open();
  await button('Chạy tự động').click();
  await expect(page.getByText('Điểm kiểm không đạt', { exact: true })).toBeVisible({ timeout: 120000 });
  await expect(button('↓ ortho.tif')).toHaveCount(0);
  await expect(button('Tạo DEM')).toHaveCount(0);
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
  await button('Tiếp tục').click();
  await expect(page.getByLabel('Sản phẩm khi chạy tự động')).toHaveValue('gps');
  await button('Tiết kiệm').click();
  await button('Chạy tự động').click();
  await expect(button('Bình đồ')).toBeVisible({ timeout: 120000 });
  await download('report.json');
  const gps = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  assert.equal(gps.fit.epsg, 32648);
  assert.ok(gps.files['ortho.tif'] && gps.files['dsm.tif']);
  console.log(
    'PASS GPS JPEG without project or installation',
    gps.registered,
    gps.ties,
    gps.config.acceleration,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  console.log('PASS Flycam WASM, CPU, cancel/retry, 5m rejection, no uploads');
} catch (error) {
  console.log((await page.locator('body').innerText()).slice(0, 1200), errors, blocked);
  throw error;
} finally {
  await browser.close();
  await rm(root, { recursive: true, force: true });
}
