import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { fixture } from './spatial-jpeg.mjs';
import { pickers, readOpfs, writeOpfs } from './flycam.resume.mjs';
const browser = await chromium.launch();
const disk = await mkdtemp(join(tmpdir(), 'ovf-local-'));
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  const remote = [],
    errors = [];
  const origin = 'http://127.0.0.1:17162';
  page.setDefaultTimeout(5000);
  const serve = (tab) =>
    tab.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin || !/^\/(flycam\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(u.pathname))
        return r.abort();
      return r.fulfill({ path: join(resolve(process.argv[2]), u.pathname.slice(1)) });
    });
  await serve(page);
  await page.addInitScript(pickers);
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && (!r.url().startsWith(origin) || r.method() !== 'GET'))
      remote.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 });
    Object.defineProperty(navigator, 'deviceMemory', { value: 16 });
  });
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
  await expect(page.getByLabel('Chất lượng điểm dày')).toHaveValue('3200');
  await expect(page.getByLabel('Độ phân giải DEM')).toHaveValue('1');
  await expect(page.getByLabel('Độ phân giải Ortho')).toHaveValue('1');
  await expect(button('Cân bằng')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('dialog')).toContainText('8 luồng · 8 GiB');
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
  await expect(page.locator('.ov-fly')).not.toContainText(/invoking remote/i);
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
  await button('Căn ảnh theo máy').click();
  await expect(page.getByLabel('Cạnh ảnh (px)')).toHaveValue('1800');
  await expect(page.getByLabel('Chất lượng điểm dày')).toHaveValue('640');
  await button('Tùy chỉnh').click();
  await page.getByLabel('Luồng CPU').fill('2');
  await expect(page.getByLabel('Luồng CPU')).toHaveValue('2');
  await button('Đóng').click();

  // SPEC 117 FR-1171: a folder picked through the browser (an OPFS folder here) lists the same photos as
  // the folder input, and keeps references: nothing to copy.
  const other = Buffer.from(await fixture(true, ({ text }) => text(188, '2026:12:15 06:00:09')).arrayBuffer());
  const shots = [
    ['Đợt 1/test.jpg', f.buffer],
    ['Đợt 1/copy.jpg', f.buffer],
    ['Đợt 1/other.jpg', Buffer.concat([other.subarray(0, -2), img.subarray(2)])],
    ['Đợt 2/blank.jpg', img],
  ];
  const ordered = [1, 2, 0, 3].map((i) => shots[i]);
  for (const [path, data] of shots) {
    await mkdir(dirname(join(disk, 'bay', path)), { recursive: true });
    await writeFile(join(disk, 'bay', path), data);
  }
  await writeOpfs(page, 'pick', shots);
  page.on('dialog', (d) => d.accept());
  const list = page.locator('.ov-fly-list button'),
    status = page.locator('.fly-status');
  const fresh = async () => {
    if (await list.count()) await button('Bỏ bộ ảnh khỏi phiên').click();
    await expect(button('Chọn thư mục')).toBeVisible();
  };
  await fresh();
  await page.getByLabel('Thư mục ảnh', { exact: true }).setInputFiles(join(disk, 'bay'));
  await expect(list).toHaveCount(4);
  const shown = await list.allInnerTexts();
  await expect(page.getByLabel('Chép ảnh vào trình duyệt')).not.toBeChecked();
  await expect(page.getByLabel('Chép ảnh vào dự án')).toHaveCount(0);
  await fresh();
  await button('Chọn thư mục').click();
  await expect(list).toHaveCount(4);
  assert.deepEqual(await list.allInnerTexts(), shown);
  await expect(page.getByLabel('Chép ảnh vào trình duyệt')).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  await expect(page.locator('.fly-readiness')).toContainText('Tự lưu tiến độ, ảnh gốc giữ nguyên chỗ cũ.');
  await button('Đóng').click();
  // A drop without file-system handles (a synthetic one) adds the plain files.
  await page.locator('.ov-fly').evaluate((el, data) => {
    const items = new DataTransfer();
    items.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'drop.jpg', { type: 'image/jpeg' }));
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: items }));
  }, img.toString('base64'));
  await expect(list).toHaveCount(5);
  // Chọn ảnh: showOpenFilePicker, the picked order.
  await writeOpfs(page, 'loose', [['b.jpg', img], ['a.jpg', f.buffer]]);
  await page.evaluate(() => (localStorage.pick = 'loose'));
  await fresh();
  await button('Chọn ảnh').click();
  await expect(list).toHaveCount(2);
  await expect(list.first()).toContainText('a.jpg');
  await page.evaluate(() => localStorage.removeItem('pick'));

  // SPEC 117 FR-1174, SC-1172: Lưu dự án writes project.json version 3 and thumbnails, no images.
  await fresh();
  await button('Chọn thư mục').click();
  await expect(list).toHaveCount(4);
  await button('Lưu dự án').click();
  await expect(status).toContainText('Đã lưu dự án .ovfly');
  const v3 = await readOpfs(page, 'out');
  const top = v3[0][0].split('/')[0];
  const json = (tree) => JSON.parse(Buffer.from(tree.find(([p]) => p.endsWith('/project.json'))[1], 'base64').toString());
  assert.ok(v3.every(([p]) => p === top + '/project.json' || /\/thumbs\/\d\.jpg$/.test(p)), v3.map(([p]) => p).join());
  assert.ok(v3.reduce((n, [, b]) => n + Buffer.from(b, 'base64').length, 0) < 65536);
  const json3 = json(v3);
  assert.equal(json3.version, 3);
  assert.deepEqual(json3.photos.map((p) => [p.path, p.size]), ordered.map(([p, b]) => [p, b.length]));
  for (const [p, b] of v3) {
    await mkdir(dirname(join(disk, p)), { recursive: true });
    await writeFile(join(disk, p), Buffer.from(b, 'base64'));
  }
  // The same profile keeps the references: nothing to pick.
  await fresh();
  await page.getByLabel('Thư mục dự án').setInputFiles(join(disk, top));
  await expect(list).toHaveCount(4);
  await expect.poll(() => list.allInnerTexts()).toEqual(shown);
  await expect(button('Chọn lại thư mục ảnh')).toHaveCount(0);
  // A photo changed after saving (same size) is named; a folder with other bytes is refused; the right one opens.
  const changed = Buffer.from(img);
  changed[changed.length - 3] ^= 1;
  await writeOpfs(page, 'pick', [['Đợt 2/blank.jpg', changed]]);
  await fresh();
  await page.getByLabel('Thư mục dự án').setInputFiles(join(disk, top));
  await expect(status).toContainText('Ảnh đã thay đổi: blank.jpg. Chọn lại thư mục ảnh gốc.');
  await writeOpfs(page, 'bad', [...shots.slice(0, 3), ['Đợt 2/blank.jpg', changed]]);
  await page.evaluate(() => (localStorage.pick = 'bad'));
  await button('Chọn lại thư mục ảnh').click();
  await expect(status).toContainText('Thư mục đã chọn thiếu ảnh hoặc có ảnh khác: blank.jpg.');
  await writeOpfs(page, 'good', shots);
  await page.evaluate(() => (localStorage.pick = 'good'));
  await button('Chọn lại thư mục ảnh').click();
  await expect(list).toHaveCount(4);
  assert.deepEqual(await list.allInnerTexts(), shown);
  await page.evaluate(() => localStorage.removeItem('pick'));
  // A new profile has no references: the photo folder is picked once.
  const fresher = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  try {
    const tab = await fresher.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await serve(tab);
    await tab.addInitScript(pickers);
    await tab.goto(origin + '/flycam.html');
    await writeOpfs(tab, 'pick', shots);
    await tab.getByLabel('Thư mục dự án').setInputFiles(join(disk, top));
    await expect(tab.locator('.fly-status')).toContainText('Không đọc được ảnh: copy.jpg, other.jpg, test.jpg, blank.jpg.');
    await tab.getByRole('button', { name: 'Chọn lại thư mục ảnh', exact: true }).click();
    await expect(tab.locator('.ov-fly-list button')).toHaveCount(4);
    assert.deepEqual(await tab.locator('.ov-fly-list button').allInnerTexts(), shown);
  } finally {
    await fresher.close();
  }
  // Windows links photos by their disk path, which only Files from the inputs carry, and its file://
  // page has the pickers too: Chọn thư mục, a drop and Ctrl+O keep to the inputs and plain files there.
  const desk = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  try {
    const tab = await desk.newPage();
    tab.setDefaultTimeout(5000);
    tab.on('pageerror', (e) => errors.push(e.message));
    await serve(tab);
    await tab.addInitScript(pickers);
    await tab.addInitScript(() => {
      window.used = [];
      for (const [o, k] of [[window, 'showOpenFilePicker'], [window, 'showDirectoryPicker'], [DataTransferItem.prototype, 'getAsFileSystemHandle']]) {
        const f = o[k];
        o[k] = function (...a) {
          window.used.push(k);
          return f.apply(this, a);
        };
      }
      window.flycamNative = new Proxy({}, { get: (_, k) => (k === 'subscribe' ? () => () => {} : async () => ({})) });
    });
    await tab.goto(origin + '/flycam.html');
    const rows = tab.locator('.ov-fly-list button');
    const chooser = tab.waitForEvent('filechooser');
    await tab.getByRole('button', { name: 'Chọn thư mục', exact: true }).click();
    await (await chooser).setFiles(join(disk, 'bay'));
    await expect(rows).toHaveCount(4);
    await tab.locator('.ov-fly').evaluate((el, data) => {
      const items = new DataTransfer();
      items.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'drop.jpg', { type: 'image/jpeg' }));
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: items }));
    }, img.toString('base64'));
    await expect(rows).toHaveCount(5);
    const more = tab.waitForEvent('filechooser');
    await tab.locator('.fly-appbar small').click();
    await tab.keyboard.press('Control+o');
    await (await more).setFiles({ ...f, name: 'more.jpg', buffer: img });
    await expect(rows).toHaveCount(6);
    assert.deepEqual(await tab.evaluate(() => window.used), []);
  } finally {
    await desk.close();
  }
  // Chép ảnh vào dự án writes version 1 as before SPEC 117: the photos in images/, the same
  // project.json but for the id, the version and the photo fields of version 3. Ticked after a
  // version 3 was saved, to take the photos to another machine.
  const saved = async () => {
    await button('Lưu dự án').click();
    // OPFS replaces the temporary file on close. Read only after the save completes.
    await expect(status).toContainText('Đã lưu dự án .ovfly');
    await expect.poll(async () => (await readOpfs(page, 'out')).some(([p]) => p.endsWith('/project.json'))).toBe(true);
  };
  await writeOpfs(page, 'out', [], true);
  await writeOpfs(page, 'pick', shots);
  await fresh();
  await button('Chọn thư mục').click();
  await expect(list).toHaveCount(4);
  await saved();
  await writeOpfs(page, 'out', [], true);
  await page.getByLabel('Chép ảnh vào dự án').check();
  await expect(button('Lưu dự án')).toBeEnabled();
  await saved();
  const v1 = await readOpfs(page, 'out');
  const { id: a, version, photos: rows, ...rest1 } = json(v1);
  const { id: b, version: _, photos: rows3, ...rest3 } = json3;
  assert.equal(version, 1);
  assert.deepEqual(rest1, rest3);
  assert.deepEqual(rows, rows3.map(({ sha256, name, position }) => JSON.parse(JSON.stringify({ sha256, name, position }))));
  assert.deepEqual(
    v1.filter(([p]) => p.includes('/images/')).map(([p, d]) => [p.split('/').slice(1).join('/'), d]),
    ordered.map(([, d], i) => ['images/' + i + '.jpg', d.toString('base64')]),
  );

  assert.deepEqual(errors, []);
  assert.deepEqual(remote, []);
  console.log('PASS Flycam local filters, marking, undo, four profiles; picked folder, file and drop; project version 3 saved, reopened, changed, new profile, copy ticked after saving as version 1; Windows picks and drops through the inputs; no remote requests');
} finally {
  await browser.close();
  await rm(disk, { recursive: true, force: true });
}
