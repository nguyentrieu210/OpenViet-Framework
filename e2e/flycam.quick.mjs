import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

// SPEC 117 SC-1173 and SC-1174: the run-now toolbar and Sau khi thêm ảnh on the GPS photos of flycam.wasm.
// Like flycam.wasm it needs `python` with the fixture packages; flycam.workbench keeps the SPEC 115 layout.
const dist = resolve(process.argv[2]);
const files = /^\/(flycam\.html|assets\/(?:websfm-192[/](?:assets[/])?)?[a-zA-Z0-9_.-]+)$/;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
// A real server: Playwright does not route requests from a worker's own workers (dense → pair).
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
// --disable-gpu as in flycam.wasm: the runs below process photos on the CPU path.
const browser = await chromium.launch({ args: ['--disable-gpu'] });
const root = await mkdtemp(join(tmpdir(), 'ovf-quick-'));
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
  const menubar = page.getByRole('menubar', { name: 'Trình đơn Flycam' });
  const trigger = (name) => menubar.getByRole('menuitem', { name, exact: true });
  const menu = (name) => page.getByRole('menu', { name });
  const tab = (name) => page.locator('.dv-tab').filter({ hasText: new RegExp('^' + name + '$') });
  const tree = page.getByRole('tree', { name: 'Không gian làm việc' });
  const toolbar = page.getByRole('toolbar', { name: 'Thanh công cụ Flycam' });
  const quick = toolbar.getByRole('group', { name: 'Quy trình' });
  const tools = () => quick.getByRole('button').evaluateAll((list) => list.map((b) => b.getAttribute('aria-label')));
  const steps = ['Dựng điểm dày…', 'Tạo DEM…', 'Tạo Ortho…'];
  const tool = (name) => quick.getByRole('button', { name, exact: true });
  // A button that cannot run is dimmed and its tooltip gives the reason.
  const why = async (name, reason) => {
    await expect(tool(name)).toHaveAttribute('aria-disabled', 'true');
    await expect(tool(name)).toHaveAttribute('title', name + ' · ' + reason);
  };
  const palette = page.getByRole('dialog', { name: 'Bảng lệnh Workbench' });
  const search = palette.getByRole('combobox');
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
    // Căn ảnh… lives in the Quy trình menu; its dialog keeps the step settings.
    const settings = async () => {
      await trigger('Quy trình').click();
      await menu('Quy trình').getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Căn ảnh' });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    const close = (dialog) => dialog.getByRole('button', { name: 'Áp dụng', exact: true }).click();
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
    const working = /Tìm điểm|Đã đọc điểm|Ghép điểm|Căn ảnh và bình sai/;

    for (const name of ['Căn ảnh', 'Chạy tự động']) await why(name, 'Chưa có ảnh');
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
    // The settings dialog keeps its … in Ctrl+K, so it does not read like the run-now Căn ảnh.
    await search.fill('Căn ảnh');
    await expect(palette.getByRole('option', { name: /^Căn ảnh…/ })).toHaveCount(1);
    await expect(palette.getByRole('option', { name: /^Căn ảnh(?!…)/ })).toHaveCount(1);
    await page.keyboard.press('Escape');

    // One click starts alignment with no dialog; Dừng xử lý stops it; an autosaved half run offers Chạy tiếp.
    const starts = [],
      stops = [];
    for (let i = 0; i < 3; i++) {
      starts.push(await timed(() => tool('Căn ảnh').click()));
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      for (const name of ['Căn ảnh', 'Chạy tự động']) await why(name, 'Đang xử lý');
      await expect(status).toContainText(working, { timeout: 60000 });
      const panel = page.getByRole('dialog', { name: 'Tiến độ xử lý' });
      await expect(panel.getByRole('progressbar')).toBeVisible();
      if (i === 0) {
        await panel.getByText('Thu gọn').click();
        await expect(panel.getByRole('progressbar')).toHaveCount(0);
        await panel.getByText('Mở rộng').click();
        await expect(panel).toContainText('Đã chạy');
      }
      stops.push(await timed(() => (i === 0 ? panel.getByText('Dừng tác vụ') : tool('Dừng xử lý')).click(), 'Đã dừng. Có thể chạy lại.'));
      await expect(panel).toHaveCount(0);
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
    // Chạy tiếp stays in place, dimmed, while it runs, so the keyboard focus stays on it.
    await tool('Chạy tiếp').focus();
    await page.keyboard.press('Enter');
    await why('Chạy tiếp', 'Đang xử lý');
    await expect(tool('Chạy tiếp')).toBeFocused();
    await tool('Dừng xử lý').click();
    await expect(status).toContainText('Đã dừng. Có thể chạy lại.');
    // Sau khi thêm ảnh only concerns the next add: choosing it keeps the half run.
    dialog = await settings();
    await dialog.getByLabel('Sau khi thêm ảnh').selectOption('align');
    await close(dialog);
    await expect(tool('Chạy tiếp')).toHaveAttribute('title', 'Chạy tiếp');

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

    // SC-1174: Sau khi thêm ảnh = Căn ảnh, chosen before the first add of the page, aligns exactly once.
    await page.reload();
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
    await add(gps, 8);
    await expect(button('Mô hình 3D')).toHaveAttribute('aria-pressed', 'true', { timeout: 120000 });
    await page.waitForTimeout(500);
    await expect(status.locator('progress')).toHaveCount(0);
    assert.equal(await page.evaluate(() => window.runs), 1);
    // The photos' GPS still sets the reference: only Sau khi thêm ảnh was chosen.
    await expect(tree.getByRole('treeitem', { name: /^Mốc đo/ })).toContainText('GPS ảnh');
    // Changing it later keeps the alignment and the steps built on it.
    const aligned = tree.getByRole('treeitem', { name: /^Căn ảnh/ });
    await expect(aligned).toContainText('8/8 ảnh');
    dialog = await settings();
    await dialog.getByLabel('Sau khi thêm ảnh').selectOption('auto');
    await close(dialog);
    await expect(aligned).toContainText('8/8 ảnh');
    await expect(button('Mô hình 3D')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(tool('Dựng điểm dày…')).not.toHaveAttribute('aria-disabled', 'true');
    // Closing the photo set keeps the choice for the next add.
    await toolbar.getByRole('button', { name: 'Bỏ bộ ảnh khỏi phiên', exact: true }).click();
    await expect(page.locator('.fly-tree')).toContainText('Ảnh (0)');
    dialog = await settings();
    await expect(dialog.getByLabel('Sau khi thêm ảnh')).toHaveValue('auto');
    await close(dialog);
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
  }

  assert.deepEqual(errors, []);
  console.log('PASS Flycam run-now toolbar, five off reasons, Ctrl+K, keyboard, stop, Chạy tiếp, auto as dialog, after-add run');
} finally {
  await rm(root, { recursive: true, force: true });
  await browser.close();
  app.closeAllConnections();
  app.close();
}
