import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';

import { fixture } from './spatial-jpeg.mjs';
// SPEC 115: the standalone Flycam page is a docked workbench with one command source.
const dist = resolve(process.argv[2]);
const origin = 'http://127.0.0.1:17163';
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== origin || !/^\/(flycam\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(u.pathname)) return r.abort();
    return r.fulfill({ path: join(dist, u.pathname.slice(1)) });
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
  for (const n of [1, 2]) {
    await expect(flow.nth(n)).toHaveAttribute('aria-disabled', 'true');
    await expect(flow.nth(n)).toContainText('Chưa có ảnh');
  }
  // SPEC 117 FR-1176: Căn ảnh… opens with no photos, so Sau khi thêm ảnh can apply to the first add.
  await expect(flow.nth(3)).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  // Shortcuts from the shared action list: Ctrl+O asks for photos, PageDown and PageUp move between them.
  const img = Buffer.from(
    await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),
    'base64',
  );
  const header = Buffer.from(await fixture().arrayBuffer());
  const f = { name: 'test.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([header.subarray(0, -2), img.subarray(2)]) };
  // Count the picker request instead of opening the native dialog, which headless Chrome may refuse.
  // SPEC 117 FR-1171: Chromium asks through showOpenFilePicker; a cancel adds nothing.
  await page.evaluate(() => {
    window.showOpenFilePicker = async () => {
      window.picked = (window.picked ?? 0) + 1;
      throw new DOMException('', 'AbortError');
    };
  });
  const picker = page.getByLabel('Chọn ảnh JPEG');
  await page.locator('.fly-appbar small').click();
  await page.keyboard.press('Control+o');
  await expect.poll(() => page.evaluate(() => window.picked)).toBe(1);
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

  assert.deepEqual(errors, []);
  console.log('PASS Flycam workbench layout, menus, shortcuts, palette, reference, photos, persistence, themes');
} finally {
  await browser.close();
}
