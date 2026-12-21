import { createServer } from 'node:https';
import { createHash, createHmac, X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

const access = 'TESTACCESS',
  secret = 'test-only-local-secret',
  token = 'test-only-local-token';
const sha = (x) => createHash('sha256').update(x).digest('hex');
const mac = (key, value) => createHmac('sha256', key).update(value).digest();
function verify(req, data) {
  const h = req.headers;
  const parts = h.authorization?.match(
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/([^,]+), SignedHeaders=([^,]+), Signature=([a-f0-9]{64})$/,
  );
  assert.ok(parts);
  const [, id, scope, fields, signature] = parts;
  assert.equal(id, access);
  assert.equal(h['x-amz-security-token'], token);
  assert.equal(h['x-amz-content-sha256'], sha(data));
  const date = h['x-amz-date'];
  assert.equal(scope, date.slice(0, 8) + '/us-east-1/s3/aws4_request');
  const headers = fields
    .split(';')
    .map((k) => k + ':' + h[k].trim() + '\n')
    .join('');
  const canonical = [req.method, req.url, '', headers, fields, sha(data)].join('\n');
  const key = scope.split('/').reduce(mac, Buffer.from('AWS4' + secret));
  assert.equal(
    mac(key, ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n')).toString('hex'),
    signature,
  );
}

export async function testPin(root) {
  const cert = join(root, 'cert.pem'),
    key = join(root, 'key.pem');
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
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  );
  const pub = new X509Certificate(await readFile(cert)).publicKey.export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(pub).digest('base64');
}
export async function checkS3(page, browser, root, origin, allow) {
  const cert = join(root, 'cert.pem'),
    key = join(root, 'key.pem');
  let mode = 'denied',
    signed = 0,
    puts = 0,
    preflight = 0;
  const files = new Map(),
    errors = [];
  const server = createServer({ cert: await readFile(cert), key: await readFile(key) }, async (req, res) => {
    try {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Expose-Headers', 'ETag,x-amz-meta-sha256,x-amz-meta-publisher');
      if (req.method === 'OPTIONS') {
        preflight++;
        res.setHeader('Access-Control-Allow-Methods', 'HEAD, PUT');
        res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers']);
        return res.writeHead(204).end();
      }
      const name = req.url,
        old = files.get(name);
      if (req.method === 'GET')
        return old ? res.writeHead(200, old.headers).end(old.data) : res.writeHead(404).end();
      assert.ok(name.startsWith('/local-flight/flycam/'));
      assert.ok(!req.headers.cookie);
      const buffers = [];
      for await (const chunk of req) buffers.push(chunk);
      const data = Buffer.concat(buffers);
      verify(req, data);
      signed++;
      if (mode === 'denied') return res.writeHead(403).end();
      if (mode === 'stall') return setTimeout(() => res.writeHead(504).end(), 500);
      if (req.method === 'HEAD')
        return old ? res.writeHead(200, old.headers).end() : res.writeHead(404).end();
      assert.equal(req.method, 'PUT');
      assert.match(name, /\/(?:index\.html|maps\/[0-9a-f]{64}\/(?:map\.json|\d+\/\d+\/\d+\.webp))$/);
      for (const term of [access, secret, token, 'project.json', 'observations'])
        assert.ok(!data.includes(term));
      const h = req.headers;
      assert.equal(h['x-amz-meta-sha256'], sha(data));
      if (old) assert.equal(h['if-match'], old.headers.etag);
      else assert.equal(h['if-none-match'], '*');
      if (name.endsWith('index.html') && mode === 'race') return res.writeHead(412).end();
      if (name.endsWith('index.html')) assert.ok([...files.keys()].some((p) => p.endsWith('/map.json')));
      puts++;
      const headers = {
        'content-length': data.length,
        'content-type': h['content-type'],
        'x-amz-meta-publisher': h['x-amz-meta-publisher'],
        'x-amz-meta-sha256': sha(data),
        etag: '"' + sha(data).slice(0, 32) + '"',
      };
      files.set(name, { headers, data });
      return res.writeHead(200).end();
    } catch (e) {
      errors.push(e.message);
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const endpoint = 'https://127.0.0.1:' + server.address().port;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const publish = () => button('Xuất bản WebP lên S3').click();
  const status = page.locator('.fly-status');
  const path = '/local-flight/flycam/index.html';
  allow(endpoint);
  try {
    await page.locator('summary').filter({ hasText: 'Tùy chọn ZIP' }).click();
    const zoom = page.getByLabel('Zoom cuối của ZIP');
    await zoom.fill('25');
    await expect(button('Tải ZIP WebP')).toBeDisabled();
    await zoom.fill('19');
    await page.getByLabel('Chất lượng ZIP').fill('94');
    const download = page.waitForEvent('download', { timeout: 30000 });
    await button('Tải ZIP WebP').click();
    const zip = await download;
    assert.equal(zip.suggestedFilename(), 'flycam-webp.zip');
    await zip.saveAs(join(root, 'map.zip'));
    const entries = JSON.parse(
      execFileSync(
        'python',
        [
          '-c',
          [
            'from zipfile import ZipFile',
            'import json,re',
            'z=ZipFile("map.zip")',
            'assert z.testzip() is None',
            'assert {"index.html","map.json","README.txt"} <= set(z.namelist())',
            'assert all(re.fullmatch(r"(index[.]html|map[.]json|README[.]txt|[0-9]+/[0-9]+/[0-9]+[.]webp)", f) for f in z.namelist())',
            'assert json.loads(z.read("map.json"))["tiles"]==["{z}/{x}/{y}.webp"]',
            'assert json.loads(z.read("map.json"))["maxzoom"]==19',
            'z.extractall("site")',
            'print(json.dumps(z.namelist()))',
          ].join('\n'),
        ],
        { cwd: root },
      ).toString(),
    );
    assert.equal(signed + preflight, 0);
    const offline = await browser.newPage();
    try {
      for (const f of entries) {
        const data = await readFile(join(root, 'site', f));
        const type = f.endsWith('.webp') ? 'image/webp' : 'text/html';
        files.set('/site/' + f, { data, headers: { 'content-type': type } });
      }
      for (const url of [
        pathToFileURL(join(root, 'site', 'index.html')).href,
        endpoint + '/site/index.html',
      ]) {
        await offline.goto(url);
        await expect
          .poll(() =>
            offline
              .locator('main img')
              .evaluateAll(
                (imgs) =>
                  imgs.length > 0 && imgs.every((i) => i.naturalWidth === 256 && i.naturalHeight === 256),
              ),
          )
          .toBe(true);
      }
    } finally {
      await offline.close();
      for (const f of entries) files.delete('/site/' + f);
    }
    console.log('PASS ZIP WebP offline and HTTPS subfolder', entries.length);
    await button('WebP và S3').click();
    await expect(button('Xuất bản WebP lên S3')).toBeDisabled();
    for (const [key, value] of [
      ['Endpoint HTTPS', endpoint],
      ['Bucket', 'local-flight'],
      ['URL gốc', endpoint + '/local-flight'],
      ['Access key', access],
      ['Secret key', secret],
      ['Session token', token],
      ['Zoom từ', '18'],
    ]) {
      await page.getByLabel(key, { exact: key === 'Bucket' }).fill(value);
    }
    await page.getByLabel('Địa chỉ dạng đường dẫn').check();
    await publish();
    await expect(status).toContainText('S3 từ chối', { timeout: 15000 });
    mode = 'stall';
    await publish();
    // Switching to the file list mid-upload would unmount the publish form.
    await expect(button('Tệp kết quả')).toBeDisabled();
    await button('Dừng').click();
    await expect(status).toContainText('Đã dừng');
    mode = 'race';
    await publish();
    await expect(status).toContainText('tránh ghi đè', { timeout: 60000 });
    assert.equal(files.has(path), false);
    const uploaded = puts;
    assert.ok(uploaded > 1);
    mode = 'ok';
    await publish();
    await expect(page.getByLabel('Đường dẫn bản đồ')).toHaveValue(endpoint + path, { timeout: 60000 });
    assert.equal(puts, uploaded + 1);
    await publish();
    await expect(status).toContainText('0 ô mới', { timeout: 60000 });
    assert.equal(puts, uploaded + 1);
    assert.ok(preflight > 0 && signed > puts);
    const tiles = [...files.entries()].filter(([k]) => k.endsWith('.webp'));
    assert.ok(tiles.length > 1);
    for (const [i, [, obj]] of tiles.entries()) {
      assert.equal(obj.headers['content-type'], 'image/webp');
      await writeFile(join(root, 'tile' + i + '.webp'), obj.data);
    }
    execFileSync(
      'python',
      [
        '-c',
        [
          'from pathlib import Path',
          'from PIL import Image',
          'imgs=[Image.open(f) for f in Path(".").glob("tile*.webp")]',
          'assert all(im.size==(256,256) and im.format=="WEBP" for im in imgs)',
          'assert any(im.convert("RGBA").getchannel("A").getextrema()==(0,255) for im in imgs)',
        ].join('\n'),
      ],
      { cwd: root },
    );
    const web = await browser.newPage({ ignoreHTTPSErrors: false });
    try {
      await web.goto(endpoint + path);
      await expect
        .poll(() =>
          web
            .locator('main img')
            .evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.naturalWidth === 256)),
        )
        .toBe(true);
      await web.getByRole('button', { name: 'Thu nhỏ' }).click();
      await expect(web.locator('footer')).toContainText('Zoom 19');
    } finally {
      await web.close();
    }
    await button('Xóa cấu hình').click();
    await expect(page.getByLabel('Secret key')).toHaveValue('');
    assert.deepEqual(errors, []);
    console.log(
      'PASS web S3 HTTPS CORS SigV4, cancel, access denial, conditional conflict, reuse, WebP alpha and viewer',
      signed,
      puts,
    );
  } finally {
    if (errors.length) console.log(errors.slice(0, 2));
    allow('');
    server.closeAllConnections();
    server.close();
  }
}
