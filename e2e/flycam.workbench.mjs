import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

import { fixture } from './spatial-jpeg.mjs';
// SPEC 115: the standalone Flycam page is a docked workbench with one command source.
const dist = resolve(process.argv[2]);
const files = /^\/(flycam\.html|assets\/[a-zA-Z0-9_.-]+)$/;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
// A real server: Playwright does not route requests from a worker's own workers (dense → pair, SPEC 117 runs).
const app = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  try {
    if (!files.test(path)) throw Error();
    const body = await readFile(join(dist, path.slice(1)));
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => app.listen(0, '127.0.0.1', ok));
const origin = 'http://127.0.0.1:' + app.address().port;
// --disable-gpu as in flycam.wasm: the SPEC 117 runs below process photos on the CPU path.
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== origin || !files.test(u.pathname)) return r.abort();
    return r.continue();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.goto(origin + '/flycam.html');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.locator('.dv-tab').filter({ hasText: new RegExp('^' + name + '$') });
  const top = async (name) => Math.round((await tab(name).boundingBox()).y);
  const menubar = page.getByRole('menubar', { name: 'Trình đơn Flycam' });
  const trigger = (name) => menubar.getByRole('menuitem', { name, exact: true });
  const menu = (name) => page.getByRole('menu', { name });

  // Default layout: tree and reference left, document centre, photos and log below.
  await expect(page.locator('.fly-appbar')).toHaveCount(1);
  const toolbar = page.getByRole('toolbar', { name: 'Thanh công cụ Flycam' });
  await expect(toolbar.getByRole('group')).toHaveCount(4);
  await expect(toolbar.getByRole('separator')).toHaveCount(3);
  // SPEC 117 FR-1175: run-now Chạy tự động and Căn ảnh, the step dialogs, Dừng xử lý and Xuất… in that order.
  const quick = toolbar.getByRole('group', { name: 'Quy trình' });
  const tools = () => quick.getByRole('button').evaluateAll((list) => list.map((b) => b.getAttribute('aria-label')));
  const steps = ['Dựng điểm dày…', 'Tạo DEM…', 'Tạo Ortho…'];
  assert.deepEqual(await tools(), ['Chạy tự động', 'Căn ảnh', ...steps, 'Dừng xử lý', 'Xuất…']);
  const tool = (name) => quick.getByRole('button', { name, exact: true });
  // A button that cannot run is dimmed and its tooltip gives the reason.
  const why = async (name, reason) => {
    await expect(tool(name)).toHaveAttribute('aria-disabled', 'true');
    await expect(tool(name)).toHaveAttribute('title', name + ' · ' + reason);
  };
  for (const name of ['Căn ảnh', 'Chạy tự động']) await why(name, 'Chưa có ảnh');
  for (const name of ['Không gian làm việc', 'Tham chiếu', 'Ảnh', 'Báo cáo / Nhật ký', 'Bắt đầu'])
    await expect(tab(name)).toHaveCount(1);
  const box = async (name) => tab(name).boundingBox();
  const [ws, ref, doc, photos, log] = await Promise.all(
    ['Không gian làm việc', 'Tham chiếu', 'Bắt đầu', 'Ảnh', 'Báo cáo / Nhật ký'].map(box),
  );
  assert.equal(Math.round(ws.y), Math.round(ref.y));
  assert.ok(ws.x < doc.x && photos.y > doc.y + 200 && log.x > photos.x + 200 && Math.abs(log.y - photos.y) < 2);

  // Menu bar: one tab stop, arrows between menus, Escape back to the trigger.
  await trigger('Tệp').focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu('Tệp').getByRole('menuitem').first()).toBeFocused();
  await expect(menu('Tệp').getByRole('menuitem', { name: /^Tải Windows x64/ })).toHaveAttribute(
    'href',
    /OpenViet-Flycam-Windows-x64\.zip$/,
  );
  await expect(menu('Tệp').getByRole('menuitem', { name: /^SHA-256/ })).toHaveAttribute('href', /\.zip\.sha256$/);
  await page.keyboard.press('ArrowRight');
  await expect(trigger('Chỉnh sửa')).toBeFocused();
  await expect(menu('Chỉnh sửa')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(trigger('Chỉnh sửa')).toBeFocused();
  // Enter and Space enter the menu, also when keyboard focus has already previewed it.
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(menu('Chỉnh sửa')).toBeVisible();
    await page.keyboard.press(key);
    await expect(menu('Chỉnh sửa').getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  }
  await trigger('Quy trình').click();
  const flow = menu('Quy trình').getByRole('menuitem');
  await expect(flow).toHaveText([
    /^Thêm ảnh…/,
    /^Chạy tự động/,
    /^Căn ảnh(?!…)/,
    /^Căn ảnh…/,
    /^Dựng điểm dày…/,
    /^Tạo DEM…/,
    /^Tạo Ortho…/,
    /^Xuất…/,
    /^Dừng xử lý/,
  ]);
  for (const n of [1, 2, 3]) {
    await expect(flow.nth(n)).toHaveAttribute('aria-disabled', 'true');
    await expect(flow.nth(n)).toContainText('Chưa có ảnh');
  }
  await page.keyboard.press('Escape');

  // Shortcuts from the shared action list: Ctrl+O asks for photos, PageDown and PageUp move between them.
  const img = Buffer.from(
    await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),
    'base64',
  );
  const header = Buffer.from(await fixture().arrayBuffer());
  const f = { name: 'test.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([header.subarray(0, -2), img.subarray(2)]) };
  // Count the picker request instead of opening the native dialog, which headless Chrome may refuse.
  const picker = page.getByLabel('Chọn ảnh JPEG');
  await picker.evaluate((input) =>
    input.addEventListener('click', (e) => {
      e.preventDefault();
      input.dataset.picked = String(Number(input.dataset.picked ?? 0) + 1);
    }),
  );
  await page.locator('.fly-appbar small').click();
  await page.keyboard.press('Control+o');
  await expect(picker).toHaveAttribute('data-picked', '1');
  await picker.setInputFiles([f, { ...f, name: 'copy.jpg' }, { ...f, name: 'plain.jpg', buffer: img }]);
  await expect(page.locator('.fly-tree')).toContainText('Ảnh (3)');
  // Two distinct photos: one short of the three alignment needs.
  for (const name of ['Căn ảnh', 'Chạy tự động']) await why(name, 'Cần thêm 1 ảnh');
  await page.locator('.fly-appbar small').click();
  await page.keyboard.press('PageDown');
  await expect(page.locator('figcaption')).toContainText('copy.jpg');
  await page.keyboard.press('PageUp');
  await expect(page.locator('figcaption')).toContainText('test.jpg');

  // Only file drags light up the drop zone; Dockview tab drags carry text.
  const over = (files) =>
    page.locator('.ov-fly').evaluate((el, files) => {
      const data = new DataTransfer();
      if (files) data.items.add(new File(['x'], 'a.jpg', { type: 'image/jpeg' }));
      else data.setData('text/plain', 'tab');
      el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
    }, files);
  await over(false);
  await expect(page.locator('.ov-fly')).toHaveAttribute('data-over', 'false');
  await over(true);
  await expect(page.locator('.ov-fly')).toHaveAttribute('data-over', 'true');
  await page.locator('.ov-fly').dispatchEvent('dragleave');
  await expect(page.locator('.ov-fly')).toHaveAttribute('data-over', 'false');

  // Ctrl+K lists each command once, even when two menus share it.
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Bảng lệnh Workbench' }).getByRole('combobox');
  for (const [query, name] of [
    ['Thêm ảnh', /Thêm ảnh/],
    ['GeoJSON', /Xuất GeoJSON/],
  ]) {
    await search.fill(query);
    await expect(page.getByRole('option', { name })).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Photos pane: grid and list of the same thumbnails.
  const list = page.locator('.ov-fly-list');
  await expect(list.locator('button')).toHaveCount(3);
  await expect(list).toHaveAttribute('data-view', 'grid');
  await button('Danh sách').click();
  await expect(list).toHaveAttribute('data-view', 'list');
  await button('Lưới').click();

  // Reference: one row per photo, selecting a row opens the photo.
  await tab('Tham chiếu').click();
  const cameras = page.getByRole('table', { name: 'Ảnh chụp' });
  await expect(cameras.locator('tbody tr')).toHaveCount(3);
  await expect(page.locator('.fly-total').first()).toContainText('3 ảnh · 2 có GPS');
  await cameras.getByRole('button', { name: /copy\.jpg/ }).click();
  await expect(page.locator('figcaption')).toContainText('copy.jpg');
  await expect(tab('copy.jpg')).toHaveCount(1);

  // PageDown inside a pane that scrolls is left to the pane, not taken for the next photo.
  await page.setViewportSize({ width: 1440, height: 560 });
  const thumb = page.locator('.ov-fly-list button').first();
  assert.ok(
    await thumb.evaluate((e) => {
      for (; e; e = e.parentElement)
        if (e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY)) return true;
      return false;
    }),
    'photo grid scrolls',
  );
  await thumb.focus();
  await page.evaluate(() =>
    addEventListener('keydown', (e) => setTimeout(() => (window.pagedPrevented = e.defaultPrevented)), { once: true }),
  );
  await page.keyboard.press('PageDown');
  await expect.poll(() => page.evaluate(() => window.pagedPrevented)).toBe(false);
  await expect(page.locator('figcaption')).toContainText('copy.jpg');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Workspace tree: arrows, context menu with Shift+F10.
  await tab('Không gian làm việc').click();
  const tree = page.getByRole('tree', { name: 'Không gian làm việc' });
  await tree.getByRole('treeitem', { name: /^Ảnh \(3\)/ }).focus();
  await page.keyboard.press('ArrowDown');
  const marks = tree.getByRole('treeitem', { name: /^Mốc đo/ });
  await expect(marks).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(menu(/^Mốc đo/).getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(marks).toBeFocused();
  // SPEC 117 FR-1175: the Căn ảnh node also offers the run-now commands.
  await page.keyboard.press('ArrowDown');
  const alignNode = tree.getByRole('treeitem', { name: /^Căn ảnh/ });
  await expect(alignNode).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(menu('Căn ảnh').getByRole('menuitem')).toHaveText([/^Mô hình 3D/, /^Căn ảnh…/, /^Căn ảnh(?!…)/, /^Chạy tự động/]);
  await page.keyboard.press('Escape');
  await expect(alignNode).toBeFocused();

  // Step settings open as a native modal dialog and return focus on Escape.
  // SPEC 117: Căn ảnh… left the toolbar for the run-now button; the tree node still opens it.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Căn ảnh' })).toBeVisible();
  await expect(page.getByLabel('Chất lượng điểm dày')).toBeVisible();
  // SPEC 117 FR-1176: nothing runs after adding photos unless chosen.
  await expect(page.getByLabel('Sau khi thêm ảnh')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(alignNode).toBeFocused();

  // Rearrange, close a pane, reload: the layout is kept for this user.
  await button('Đóng Báo cáo / Nhật ký').click();
  await expect(tab('Báo cáo / Nhật ký')).toHaveCount(0);
  await tab('Tham chiếu').dragTo(tab('Ảnh'));
  await expect.poll(() => top('Tham chiếu')).toBe(await top('Ảnh'));
  await page.waitForTimeout(400);
  await page.reload();
  await expect(tab('Bắt đầu')).toHaveCount(1);
  await expect(tab('Báo cáo / Nhật ký')).toHaveCount(0);
  assert.equal(await top('Tham chiếu'), await top('Ảnh'));
  await trigger('Xem').click();
  await menu('Xem').getByRole('menuitem', { name: /^Báo cáo \/ Nhật ký/ }).click();
  await expect(tab('Báo cáo / Nhật ký')).toHaveCount(1);

  // Ctrl+K runs the same command: restore the default layout.
  await page.keyboard.press('Control+k');
  await search.fill('Khôi phục bố cục');
  await expect(page.getByRole('option', { name: /Khôi phục bố cục mặc định/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => top('Tham chiếu')).toBe(await top('Không gian làm việc'));

  // Light and dark: theme tokens with AA text contrast in the chrome, tree and tabs.
  const contrast = (extra = []) =>
    page.evaluate((extra) => {
      const rgb = (c) => {
        const m = c.match(/^rgba?\(([^)]+)\)/) || c.match(/^color\(srgb ([^)]+)\)/);
        const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        const scale = c.startsWith('color(') ? 255 : 1;
        return { c: v.slice(0, 3).map((x) => x * scale), a: v[3] ?? 1 };
      };
      const back = (e) => {
        for (; e; e = e.parentElement) {
          const b = rgb(getComputedStyle(e).backgroundColor);
          if (b.a > 0.9) return b.c;
        }
        return [255, 255, 255];
      };
      const lum = (c) =>
        c
          .map((x) => x / 255)
          .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
          .reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
      return ['[role=menubar] [role=menuitem]', '.fly-tree .fly-node span', '.dv-tab', '.fly-empty', '.fly-appbar small', ...extra]
        .map((sel) => {
          const e = document.querySelector(sel);
          const [a, b] = [lum(rgb(getComputedStyle(e).color).c), lum(back(e))].sort((x, y) => y - x);
          return [sel, Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100];
        });
    }, extra);
  for (const [sel, ratio] of await contrast()) assert.ok(ratio >= 4.5, 'light ' + sel + ' ' + ratio);
  await button('Giao diện tối').click();
  await expect(page.locator('.ovf-workbench')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('.ovf-workbench')).toHaveAttribute('data-theme', 'dark');
  // Arco buttons on the start page and in dialogs follow the theme too.
  await expect(page.locator('body')).toHaveAttribute('arco-theme', 'dark');
  const arco = await page.locator('.fly-begin .arco-btn-secondary').first().evaluate((e) => {
    const s = getComputedStyle(e);
    return [s.color, s.backgroundColor];
  });
  assert.notEqual(arco[1], 'rgb(242, 243, 245)', 'dark Arco button background ' + arco);
  for (const [sel, ratio] of await contrast(['.fly-begin .arco-btn-secondary']))
    assert.ok(ratio >= 4.5, 'dark ' + sel + ' ' + ratio);
  console.log('PASS Flycam workbench layout, menus, shortcuts, palette, reference, photos, persistence, themes');

  // SPEC 117 SC-1173 and SC-1174 on the GPS photos of flycam.wasm; needs `python` with the fixture packages.
  const root = await mkdtemp(join(tmpdir(), 'ovf-quick-'));
  try {
    const src = join(root, 'survey.ovfly');
    execFileSync('python', ['tools/flycam/fixture.py', src]);
    execFileSync(
      'python',
      [
        '-c',
        [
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
    const gps = [...Array(8).keys()].map((i) => join(src, 'gps' + i + '.jpg'));
    const plain = [...Array(8).keys()].map((i) => join(src, 'images', i + '.jpg'));
    const status = page.locator('.fly-status');
    const log = page.locator('.fly-log li');
    const add = async (files, total) => {
      await page.getByLabel('Chọn ảnh JPEG').setInputFiles(files);
      await expect(page.locator('.fly-tree')).toContainText('Ảnh (' + total + ')');
    };
    // Căn ảnh… now lives in the Quy trình menu; its dialog keeps the step settings.
    const settings = async () => {
      await trigger('Quy trình').click();
      await menu('Quy trình').getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Căn ảnh' });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    const close = (dialog) => dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
    const fast = (dialog) => dialog.getByRole('button', { name: 'Tiết kiệm', exact: true }).click();
    // Milliseconds from the click (or Enter) to the next frame showing `seen` in the status bar, timed in the page.
    const timed = async (act, seen) => {
      await page.evaluate((seen) => {
        window.lap = new Promise((ok) => {
          let start;
          addEventListener('click', () => (start = performance.now()), { capture: true, once: true });
          const o = new MutationObserver(() => {
            const s = document.querySelector('.fly-status');
            if (start == null || !(seen ? s?.textContent?.includes(seen) : s?.querySelector('progress'))) return;
            o.disconnect();
            requestAnimationFrame(() => ok(performance.now() - start));
          });
          o.observe(document.body, { subtree: true, childList: true, characterData: true });
          setTimeout(() => ok(Infinity), 10000);
        });
      }, seen);
      await act();
      return page.evaluate(() => window.lap);
    };
    const working = /Tìm điểm|Đã đọc điểm|Ghép điểm/;

    await add(gps, 8);
    // FR-1176: by default nothing runs after photos are added.
    await page.waitForTimeout(300);
    await expect(status.locator('progress')).toHaveCount(0);
    let dialog = await settings();
    await fast(dialog);
    await dialog.getByLabel('Sản phẩm khi chạy tự động').selectOption('align');
    await close(dialog);
    await why('Chạy tự động', 'Thiết lập đang chọn Chỉ căn ảnh');
    await expect(tool('Căn ảnh')).toHaveAttribute('title', 'Căn ảnh');
    dialog = await settings();
    await dialog.getByLabel('Sản phẩm khi chạy tự động').selectOption('gps');
    await close(dialog);
    await expect(tool('Chạy tự động')).toHaveAttribute('title', 'Chạy tự động');
    await page.locator('.fly-appbar small').click();
    await page.keyboard.press('Control+k');
    await search.fill('Chạy tự động');
    await expect(page.getByRole('option', { name: /Chạy tự động/ })).toHaveCount(1);
    await page.keyboard.press('Escape');

    // One click starts alignment with no dialog; Dừng xử lý stops it; an autosaved half run offers Chạy tiếp.
    const starts = [],
      stops = [];
    for (let i = 0; i < 3; i++) {
      starts.push(await timed(() => tool('Căn ảnh').click()));
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      for (const name of ['Căn ảnh', 'Chạy tự động']) await why(name, 'Đang xử lý');
      await expect(status).toContainText(working, { timeout: 60000 });
      stops.push(await timed(() => tool('Dừng xử lý').click(), 'Đã dừng. Có thể chạy lại.'));
      assert.deepEqual(await tools(), ['Chạy tự động', 'Căn ảnh', ...steps, 'Chạy tiếp', 'Dừng xử lý', 'Xuất…']);
    }
    console.log('Click to progress ms', starts.map(Math.round), 'stop ms', stops.map(Math.round));
    assert.ok(Math.max(...starts) <= 300 && Math.max(...stops) <= 2000);
    // Keyboard: Tab comes back to the toolbar button last used and Enter runs it.
    await tool('Căn ảnh').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(tool('Căn ảnh')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(status).toContainText(working, { timeout: 60000 });
    await tool('Dừng xử lý').click();
    await expect(status).toContainText('Đã dừng. Có thể chạy lại.');

    // Chạy tự động on the toolbar reaches Ortho with the products and report layout of the dialog button.
    const download = async (name, as) => {
      if (!(await button('↓ ' + name).isVisible())) await button('Xuất…').click();
      const wait = page.waitForEvent('download');
      await button('↓ ' + name).click();
      await (await wait).saveAs(join(root, as));
      return JSON.parse(await readFile(join(root, as), 'utf8'));
    };
    const chain = async (as, run) => {
      await page.reload();
      await add(gps, 8);
      const dialog = await settings();
      await fast(dialog);
      await run(dialog);
      await expect(button('Bình đồ')).toBeEnabled({ timeout: 240000 });
      return download('report.json', as);
    };
    const one = await chain('toolbar.json', async (dialog) => {
      await close(dialog);
      await tool('Chạy tự động').click();
    });
    const two = await chain('dialog.json', (dialog) => dialog.getByRole('button', { name: 'Chạy tự động', exact: true }).click());
    const shape = (v) =>
      Array.isArray(v) ? 'array' : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])])) : typeof v;
    const products = (r) => Object.keys(r.files).sort();
    assert.ok(one.files['ortho.tif'] && one.config.stage === 'auto' && one.status === 'complete');
    assert.deepEqual(products(one), products(two));
    assert.deepEqual(shape(one), shape(two));
    console.log('Toolbar and dialog Chạy tự động', products(one).join(' '), 'SHA-256 differs:', products(one).filter((k) => one.files[k] !== two.files[k]));

    // SC-1174: Sau khi thêm ảnh = Căn ảnh aligns exactly once when the photos are in.
    await page.reload();
    await add(gps.slice(0, 1), 1);
    dialog = await settings();
    await fast(dialog);
    await dialog.getByLabel('Sau khi thêm ảnh').selectOption('align');
    await close(dialog);
    await page.evaluate(() => {
      window.runs = 0;
      let on = false;
      new MutationObserver(() => {
        const label = document.querySelector('.fly-status progress + span')?.textContent ?? '';
        const now = !!label && !label.startsWith('Kiểm tra ảnh');
        if (now && !on) window.runs++;
        on = now;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await add(gps.slice(1), 8);
    await expect(button('Mô hình 3D')).toHaveAttribute('aria-pressed', 'true', { timeout: 120000 });
    await page.waitForTimeout(500);
    await expect(status.locator('progress')).toHaveCount(0);
    assert.equal(await page.evaluate(() => window.runs), 1);
    // In GPS mode photos without GPS block it, and the log says why.
    await page.reload();
    await add(plain.slice(0, 1), 1);
    dialog = await settings();
    await dialog.getByLabel('Sau khi thêm ảnh').selectOption('align');
    await close(dialog);
    // An add that fails (no JPEG) runs nothing, not even the blocked check.
    await page.getByLabel('Chọn ảnh JPEG').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await expect(status).toContainText('Chọn ảnh JPG hoặc JPEG.');
    await tab('Tham chiếu').click();
    await page.getByLabel('Nguồn tọa độ').selectOption('gps');
    await add(plain.slice(1), 8);
    await expect(log.filter({ hasText: 'Không tự căn ảnh: Cần GPS hoặc mốc đo.' })).toHaveCount(1);
    await expect(log.filter({ hasText: 'Không tự' })).toHaveCount(1);
    for (const name of ['Căn ảnh', 'Chạy tự động']) await why(name, 'Cần GPS hoặc mốc đo');
    await expect(status.locator('progress')).toHaveCount(0);
  } catch (e) {
    console.log(await page.locator('.fly-status').innerText(), await page.locator('.fly-log li').allInnerTexts(), errors);
    throw e;
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  assert.deepEqual(errors, []);
  console.log('PASS Flycam run-now toolbar, five off reasons, Ctrl+K, keyboard, stop, Chạy tiếp, auto as dialog, after-add run');
} finally {
  await browser.close();
  app.closeAllConnections();
  app.close();
}
