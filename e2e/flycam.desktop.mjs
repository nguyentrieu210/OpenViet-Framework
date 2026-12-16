import { createServer } from 'node:https';
import { _electron as electron, expect, chromium } from '@playwright/test';
import { resolve, join } from 'node:path';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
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
  const root = page.locator('.ov-fly');
  await expect(root).toBeVisible({ timeout: 10000 });
  await page.getByLabel('Thư mục dự án').setInputFiles(src);
  await expect(page.locator('.ov-fly-list button')).toHaveCount(8);
  console.log('opened', await page.locator('figcaption').textContent());
  await button('Mốc đo').click();
  await expect(page.getByLabel('Mốc đang đo')).toBeVisible();
  await button('Xử lý').click();
  await expect(button('Tiết kiệm')).toHaveAttribute('aria-pressed', 'true');
  await button('Chạy COLMAP').click();
  await expect(button('Dừng')).toBeVisible();
  await button('Dừng').click();
  await expect(page.getByRole('status')).toContainText('Đã dừng');
  await button('Chạy COLMAP').click();
  await expect(page.getByText('Báo cáo xử lý', { exact: true }))
    .toBeVisible({ timeout: 120000 })
    .catch(async (err) => {
      console.log(await root.innerText());
      throw err;
    });
  await expect(page.locator('canvas')).toBeVisible();
  if (process.env.FLYCAM_PREVIEW) await page.screenshot({ path: process.env.FLYCAM_PREVIEW });
  await button('Bình đồ').click();
  await expect(page.locator('.fly-raster img')).toBeVisible();
  await page.locator('.fly-raster img').click({ position: { x: 100, y: 100 } });
  await page.locator('.fly-raster img').click({ position: { x: 200, y: 100 } });
  await expect(root).not.toContainText('Đường đo 0.00 m');
  await app.evaluate(({ dialog }, base) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: base + '/saved.json' });
  }, base);
  await button('↓ report.json').click();
  await expect.poll(async () => await readdir(base)).toContain('saved.json');
  const report = JSON.parse(await readFile(join(base, 'saved.json'), 'utf8'));
  assert.ok(report.fit.passed && report.dense > 1000);
  console.log('desktop result', report.registered, report.ties, report.dense, report.coverage);
  await button('Ảnh').click();
  await page.getByLabel('Thư mục kết quả').setInputFiles(join(src, report.id + '.ovresult'));
  await expect(page.getByText('Báo cáo xử lý', { exact: true })).toBeVisible();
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
  await button('Ảnh').click();
  await page.getByLabel('Tên dự án').fill('Dự án lưu lại');
  await expect(button('Kết quả')).toBeDisabled();
  await app.evaluate(({ dialog }, base) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [base] });
  }, base);
  await button('Lưu dự án').click();
  await expect(page.getByRole('status')).toContainText('Đã lưu');
  const path = (await readdir(base)).find((x) => x.endsWith('.ovfly') && x !== 'survey.ovfly');
  assert.ok(path);
  await button('Bỏ bộ ảnh khỏi phiên').click();
  await page.getByLabel('Thư mục dự án').setInputFiles(join(base, path));
  await expect(page.getByLabel('Tên dự án')).toHaveValue('Dự án lưu lại');
  console.log(
    'PASS cancel, retry, processing, controls, raster, measurement, downloads, settings, invalidation, save and reopen',
  );
} finally {
  await app.close();
}
