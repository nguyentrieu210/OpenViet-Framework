import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';

import { fixture } from './spatial-jpeg.mjs';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  const remote = [],
    errors = [];
  const origin = 'http://127.0.0.1:17162';
  page.setDefaultTimeout(5000);
  await page.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== origin || !/^\/(flycam\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(u.pathname))
      return r.abort();
    return r.fulfill({ path: join(resolve(process.argv[2]), u.pathname.slice(1)) });
  });
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && (!r.url().startsWith(origin) || r.method() !== 'GET'))
      remote.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin + '/flycam.html');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const img = Buffer.from(
    await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),
    'base64',
  );
  const header = Buffer.from(await fixture().arrayBuffer());
  const f = {
    name: 'test.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([header.subarray(0, -2), img.subarray(2)]),
  };
  await page
    .getByLabel('Chọn ảnh JPEG')
    .setInputFiles([f, { ...f, name: 'copy.jpg' }, { ...f, buffer: img }]);
  await expect(page.locator('.ov-fly-list button')).toHaveCount(3);
  await page.getByLabel('Lọc ảnh').selectOption('Bản trùng');
  await expect(page.locator('figcaption')).toContainText('Trùng ảnh số 1');
  await page.getByLabel('Lọc ảnh').selectOption('Tất cả');
  await expect(page.locator('.fly-tree')).toContainText('Ảnh (3)');
  await page.locator('.ov-fly-list button').nth(1).click();
  await expect(page.locator('figcaption')).toContainText('copy.jpg');
  await page.getByRole('treeitem', { name: /^Mốc đo/ }).click();
  await page.getByLabel('Nguồn tọa độ').selectOption('gcp');
  await button('+ Thêm mốc').click();
  await page.locator('.fly-frame img').click();
  await expect(page.locator('.fly-frame text')).toHaveText('M1');
  await button('Bỏ dấu ảnh này').click();
  await expect(page.locator('.fly-frame text')).toHaveCount(0);
  // Placing stays off until chosen again: the control-point checkbox must not re-arm it.
  await button('Đặt mốc M1').click();
  await expect(button('Đặt mốc M1')).toHaveAttribute('aria-pressed', 'false');
  await page.getByLabel('Dùng M1 làm mốc khống chế').click();
  await expect(page.getByLabel('Dùng M1 làm mốc khống chế')).not.toBeChecked();
  await expect(button('Đặt mốc M1')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('.fly-frame img').click();
  await expect(page.locator('.fly-frame text')).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
  const flow = page.getByRole('menu', { name: 'Quy trình' });
  // SPEC 117: the menu also has the run-now Chạy tự động and Căn ảnh.
  await expect(flow.getByRole('menuitem')).toHaveCount(9);
  await expect(flow.getByRole('menuitem', { name: /^Dựng điểm dày…/ })).toHaveAttribute('aria-disabled', 'true');
  await expect(flow.getByRole('menuitem', { name: /^Dựng điểm dày…/ })).toContainText('Căn ảnh trước');
  await flow.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  await expect(page.getByRole('dialog', { name: 'Căn ảnh' })).toBeVisible();
  await page.getByLabel('Chất lượng điểm dày').selectOption('640');
  await page.getByLabel('Độ phân giải DEM').selectOption('4');
  await page.getByLabel('Độ phân giải Ortho').selectOption('2');
  const accelerator = page.getByLabel('Bộ xử lý');
  await expect(accelerator).toHaveValue('auto');
  for (const mode of ['cpu', 'auto']) {
    await accelerator.selectOption(mode);
    await expect(accelerator).toHaveValue(mode);
  }
  await button('Nâng cao').click();
  await expect(page.locator('.ov-fly')).not.toContainText(/colmap/i);
  for (const [name, px] of [
    ['Tiết kiệm', '960'],
    ['Cân bằng', '1800'],
    ['Chất lượng cao', '3200'],
  ]) {
    await button(name).click();
    await expect(page.getByLabel('Cạnh ảnh (px)')).toHaveValue(px);
    await expect(page.getByLabel('Chất lượng điểm dày')).toHaveValue('640');
    await expect(page.getByLabel('Độ phân giải DEM')).toHaveValue('4');
    await expect(page.getByLabel('Độ phân giải Ortho')).toHaveValue('2');
  }
  await button('Tùy chỉnh').click();
  await page.getByLabel('Luồng CPU').fill('2');
  await expect(page.getByLabel('Luồng CPU')).toHaveValue('2');

  assert.deepEqual(errors, []);
  assert.deepEqual(remote, []);
  console.log('PASS Flycam local filters, marking, undo, four profiles, no remote requests');
} finally {
  await browser.close();
}
