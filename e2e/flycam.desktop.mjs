import { createServer } from 'node:https';
import { _electron as electron, expect, chromium } from '@playwright/test';
import { resolve, join } from 'node:path';
import { mkdtemp, readdir, readFile, writeFile, copyFile, rename, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const base = await mkdtemp(join(tmpdir(), 'ovf-flight-'));
const src = join(base, 'survey.ovfly');
execFileSync('python', ['tools/flycam/fixture.py', src]);
const key = join(base, 'key.pem'),
  cert = join(base, 'cert.pem');
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=127.0.0.1',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    key,
    '-out',
    cert,
  ],
  { stdio: 'ignore' },
);
process.env.AWS_CA_BUNDLE = cert;
const files = new Map();
let signed = 0;
const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (req, res) => {
  const k = req.url;
  const last = files.get(k);
  if (req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=FLYTESTACCESS/')) signed++;
  if (req.method === 'PUT') {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    if (last && req.headers['if-none-match'] === '*') return res.writeHead(412).end();
    const body = Buffer.concat(parts);
    const headers = {
      'x-amz-meta-publisher': req.headers['x-amz-meta-publisher'],
      'x-amz-meta-sha256': req.headers['x-amz-meta-sha256'],
      'Content-Type': req.headers['content-type'],
      'Content-Length': body.length,
      ETag: '"etag"',
    };
    files.set(k, { body, headers });
    return res.writeHead(200, { ETag: '"etag"' }).end();
  }
  if (!last) return res.writeHead(404).end();
  res.writeHead(200, last.headers).end(req.method === 'GET' ? last.body : undefined);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
server.unref();
const app = await electron.launch({
  executablePath: process.env.FLYCAM_ELECTRON,
  args: [
    resolve('tools/flycam/desktop'),
    '--no-sandbox',
    '--disable-gpu',
    '--user-data-dir=' + join(base, 'profile'),
  ],
  timeout: 30000,
});
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.error(e));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 250));
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  // SPEC 117: Căn ảnh… moved to the Quy trình menu, and the toolbar's run-now buttons share the dialog buttons' names.
  const alignSettings = async () => {
    await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  };
  const inDialog = (name) => page.getByRole('dialog').getByRole('button', { name, exact: true });
  const root = page.locator('.ov-fly');
  await expect(root).toBeVisible({ timeout: 10000 });
  const img = (i) => join(src, 'images', i + '.jpg');
  const copy = join(base, 'bản sao.jpg'),
    broken = join(base, 'lỗi.jpg');
  await copyFile(img(0), copy);
  await writeFile(broken, Buffer.from([255, 216, 255, 217]));
  await page.getByLabel('Chọn ảnh JPEG').setInputFiles([img(0), img(1), copy, broken]);
  await expect(root).toContainText('Cần thêm 1 ảnh');
  await expect(root).toContainText('1 trùng');
  await expect(root).toContainText('1 không đọc được');
  await alignSettings();
  await expect(inDialog('Chạy tự động')).toBeDisabled();
  await button('Đóng').click();
  await page.getByLabel('Chọn ảnh JPEG').setInputFiles(img(2));
  await alignSettings();
  await expect(inDialog('Chạy tự động')).toBeEnabled();
  await expect(root).not.toContainText(/colmap|invoking remote/i);
  await button('Đóng').click();
  // exact: the toolbar button 'Thêm thư mục ảnh…' also matches a substring search.
  await page.getByLabel('Thư mục ảnh', { exact: true }).setInputFiles(join(src, 'images'));
  await expect(page.locator('.ov-fly-list button')).toHaveCount(13);
  await expect(page.locator('.ov-fly-list img').first()).toBeVisible();
  await expect(page.locator('.ov-fly-list button').nth(5)).toContainText('0.jpg');
  await expect(page.locator('.ov-fly-list button').last()).toContainText('7.jpg');
  await app.evaluate(({ dialog }, base) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [base] });
  }, base);
  await alignSettings();
  if (process.env.FLYCAM_PREVIEW)
    await page.screenshot({ path: process.env.FLYCAM_PREVIEW + '.workspace.png' });
  await expect(page.getByLabel('Bộ xử lý')).toHaveValue('auto');
  await inDialog('Chạy tự động').click();
  await expect(page.locator('canvas'))
    .toBeVisible({ timeout: 120000 })
    .catch(async (err) => {
      console.log(await root.innerText());
      throw err;
    });
  await expect(root).toContainText('Hệ tương đối');
  await expect(root).not.toContainText(/colmap|invoking remote/i);
  console.log('PASS Windows workflow in Electron, invalid and duplicate, add folder and run defaults');
  await page.getByLabel('Thư mục dự án').setInputFiles(src);
  await expect(page.locator('.ov-fly-list button')).toHaveCount(8);
  console.log('opened', await page.locator('figcaption').textContent());
  await page.getByRole('treeitem', { name: /^Mốc đo/ }).click();
  await expect(page.getByLabel('Mốc đang đo')).toBeVisible();
  await alignSettings();
  await expect(button('Tiết kiệm')).toHaveAttribute('aria-pressed', 'true');
  await inDialog('Chạy tự động').click();
  await expect(button('Dừng')).toBeVisible();
  await button('Dừng').click();
  await expect(page.locator('.fly-status')).toContainText('Đã dừng');
  await alignSettings();
  await page.getByLabel('Bộ xử lý').selectOption('cpu');
  await inDialog('Căn ảnh').click();
  await expect(button('Tạo DEM…')).toBeEnabled({ timeout: 120000 });
  await expect(button('Bình đồ')).toBeDisabled();
  await expect(root).toContainText('Ghép điểm bằng CPU');
  await button('Tạo DEM…').click();
  await button('Tạo DEM').click();
  await expect(button('Tạo Ortho…')).toBeEnabled({ timeout: 180000 });
  await expect(button('Bề mặt')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Bình đồ')).toBeDisabled();
  await button('Tạo Ortho…').click();
  await button('Tạo Ortho').click();
  await expect(button('Bình đồ')).toHaveAttribute('aria-pressed', 'true', { timeout: 180000 });
  await button('Xuất…').click();
  await expect(page.getByRole('heading', { name: 'Tệp kết quả' })).toBeVisible();
  await button('Mô hình 3D').click();
  console.log('PASS 5 steps, alignment, DEM alone, orthomosaic and export');
  // Ortho and DEM panes are canvases too now.
  await expect(page.getByLabel('Mô hình điểm và camera')).toBeVisible();
  if (process.env.FLYCAM_PREVIEW) await page.screenshot({ path: process.env.FLYCAM_PREVIEW });
  await expect(root).not.toContainText(/colmap|invoking remote/i);
  await button('Bình đồ').click();
  // Ortho tiles come from a module worker; a blocked worker shows an alert instead of clearing data-busy.
  const ortho = page.locator('[data-pane=ortho] canvas.fly-raster');
  await expect(ortho).toBeVisible();
  await expect(page.locator('[data-pane=ortho] [data-busy], [data-pane=ortho] [role=alert]')).toHaveCount(0, { timeout: 30000 });
  await ortho.click({ position: { x: 100, y: 100 } });
  await ortho.click({ position: { x: 200, y: 100 } });
  await expect(page.locator('[data-pane=ortho]')).not.toContainText('Đường đo 0.00 m');
  await app.evaluate(({ dialog }, base) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: base + '/saved.json' });
  }, base);
  await button('↓ report.json').click();
  await expect.poll(async () => await readdir(base)).toContain('saved.json');
  const report = JSON.parse(await readFile(join(base, 'saved.json'), 'utf8'));
  assert.ok(report.fit.passed && report.dense > 1000);
  console.log('desktop result', report.registered, report.ties, report.dense, report.coverage);
  await button('Ảnh chụp').click();
  await page
    .getByLabel('Thư mục kết quả')
    .setInputFiles(join(base, report.project + '.ovfly', report.id + '.ovresult'));
  await page.locator('.dv-tab', { hasText: 'Báo cáo / Nhật ký' }).click();
  await expect(page.getByText('Báo cáo xử lý', { exact: true })).toBeVisible();
  await button('Xuất…').click();
  await button('WebP và S3').click();
  await expect(button('Xuất bản WebP lên S3')).toBeDisabled();
  const endpoint = 'https://127.0.0.1:' + server.address().port;
  for (const [key, value] of [
    ['Endpoint HTTPS', endpoint],
    ['Bucket', 'local-flight'],
    ['URL gốc', endpoint + '/local-flight'],
    ['Access key', 'FLYTESTACCESS'],
    ['Secret key', 'FLYTESTSECRET'],
  ]) {
    await page.getByLabel(key, { exact: key === 'Bucket' }).fill(value);
  }
  await page.getByLabel('Địa chỉ dạng đường dẫn').check();
  await button('Xuất bản WebP lên S3').click();
  await expect(page.getByLabel('Đường dẫn bản đồ'))
    .toHaveValue(endpoint + '/local-flight/flycam/index.html', { timeout: 30000 })
    .catch(async (e) => {
      console.log(await root.innerText());
      throw e;
    });
  assert.ok(signed > 0);
  assert.ok([...files.keys()].every((k) => /\.(html|webp|json)$/.test(k)));
  assert.ok(
    [...files.values()].every(
      (item) => !item.body.includes('FLYTESTSECRET') && !item.body.includes('FLYTESTACCESS'),
    ),
  );
  const browser = await chromium.launch({
    executablePath: process.env.FLYCAM_CHROME,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  try {
    const web = await browser.newPage({ ignoreHTTPSErrors: true });
    await web.goto(endpoint + '/local-flight/flycam/index.html');
    await expect
      .poll(() =>
        web
          .locator('main img')
          .evaluateAll((arr) => arr.length > 0 && arr.every((img) => img.naturalWidth === 256)),
      )
      .toBe(true);
    await web.getByRole('button', { name: 'Thu nhỏ' }).click();
    await expect(web.locator('footer')).toContainText('Zoom 19');
    console.log(
      'PASS one-click HTTPS test',
      signed,
      'signed requests',
      files.size,
      'objects, browser WebP and zoom',
    );
  } finally {
    await browser.close();
  }
  await button('Xóa cấu hình').click();
  await button('Ảnh chụp').click();
  await page.getByLabel('Tên dự án').fill('Dự án lưu lại');
  await expect(button('Mở kết quả…')).toBeDisabled();
  await app.evaluate(({ dialog }, base) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [base] });
  }, base);
  const before = new Set(await readdir(base));
  await button('Lưu dự án').click();
  await expect(page.locator('.fly-status')).toContainText('Đã lưu');
  const path = (await readdir(base)).filter((x) => x.endsWith('.ovfly')).find((x) => !before.has(x));
  assert.ok(path);
  await button('Bỏ bộ ảnh khỏi phiên').click();
  await page.getByLabel('Thư mục dự án').setInputFiles(join(base, path));
  await expect(page.getByLabel('Tên dự án')).toHaveValue('Dự án lưu lại');
  const linked = join(base, path);
  // SPEC 116 FR-1169: no originals copied, only one small thumbnail per photo for the Photos pane.
  assert.deepEqual((await readdir(linked)).sort(), ['project.json', 'thumbs']);
  const thumbs = await readdir(join(linked, 'thumbs'));
  assert.deepEqual(thumbs.sort(), [0, 1, 2, 3, 4, 5, 6, 7].map((i) => i + '.jpg'));
  for (const t of thumbs) assert.ok((await stat(join(linked, 'thumbs', t))).size < 32 * 1024);
  const manifest = await readFile(join(linked, 'project.json'), 'utf8');
  assert.equal(JSON.parse(manifest).version, 2);
  assert.ok(!manifest.includes(base));
  await expect(page.locator('.ov-fly-image img')).toHaveJSProperty('naturalWidth', 800);
  // The reopened pane shows those 128 px thumbnails, never the linked 800 px originals.
  const tiles = () =>
    page.locator('.ov-fly-list img').evaluateAll((list) => list.map((i) => [i.src.split(':')[0], i.naturalWidth]));
  const thumbnailed = async () => {
    await expect.poll(tiles).toContainEqual(['blob', 128]);
    assert.ok((await tiles()).every(([scheme, width]) => scheme === 'blob' && width !== 800), JSON.stringify(await tiles()));
  };
  await thumbnailed();
  await button('Bỏ bộ ảnh khỏi phiên').click();
  const moved = join(base, 'Ảnh đã chuyển');
  await rename(join(src, 'images'), moved);
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, moved);
  await page.getByLabel('Thư mục dự án').setInputFiles(linked);
  await expect(page.locator('.ov-fly-image img')).toHaveJSProperty('naturalWidth', 800);
  await thumbnailed();
  await button('Bỏ bộ ảnh khỏi phiên').click();
  await writeFile(join(moved, '0.jpg'), 'changed');
  await page.getByLabel('Thư mục dự án').setInputFiles(linked);
  await expect(page.locator('.fly-status')).toContainText('ảnh bị thay đổi');
  await expect(root).not.toContainText(/invoking remote/i);
  console.log('PASS no originals copied, thumbnails kept, linked preview, move, relink, changed photo rejected');
  console.log(
    'PASS cancel, retry, processing, controls, raster, measurement, downloads, settings, invalidation, save and reopen',
  );
} finally {
  await app.close();
}
