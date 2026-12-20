import { chromium, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const dist = resolve(process.argv[2] || 'apps/web/dist'),
  legacy = process.env.OVF_SPATIAL_DIR;
const args = ['--enable-unsafe-swiftshader', '--enable-precise-memory-info'];
const opts = { viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' };
const browser = process.env.OV_SURVEY
  ? await chromium.launchPersistentContext('', { args, ...opts })
  : await chromium.launch({ args });
const base = 'http://127.0.0.1:18934',
  errors = [],
  uploads = [];
const page = await browser.newPage(opts);
const principal = { user_id: 'example', roles: ['admin'], tenant_id: '00000000-0000-4000-8000-000000000001' };
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.log(e.message);
});
page.on('console', (m) => {
  if (m.type() === 'error') console.log(m.text().slice(0, 200));
});
page.setDefaultTimeout(20000);
await page.addInitScript(() => sessionStorage.setItem('ovf:session:token', 'test-session'));
await page.route('**/*', async (r) => {
  const req = r.request(),
    url = new URL(req.url()),
    p = url.pathname;
  if (url.origin !== base) {
    errors.push('external request');
    return r.abort();
  }
  if (p === '/api/cloud/drive') {
    if (req.method() === 'POST') {
      const name = decodeURIComponent(req.headers()['x-filename-utf8']);
      uploads.push({
        name,
        owned: true,
        id: String(uploads.length),
        size: req.postDataBuffer().length,
        modified: new Date().toISOString(),
        body: req.postDataBuffer(),
      });
    }
    return r.fulfill({ json: { max_bytes: 1e9, items: uploads.map(({ body, ...row }) => row) } });
  }
  if (p.startsWith('/api/cloud/drive/')) return r.fulfill({ body: uploads[+p.split('/')[4]].body });
  if (p.startsWith('/api/'))
    return r.fulfill({
      json:
        {
          '/api/auth/me': principal,
          '/api/auth/config': {},
          '/api/health': { status: 'ok', documents_enabled: true },
        }[p] ?? [],
    });
  if (p.startsWith('/spatial/')) return r.fulfill({ path: resolve(legacy, p.slice(9)) });
  if (/^\/assets\/[\w.-]+$/.test(p)) return r.fulfill({ path: resolve(dist, p.slice(1)) });
  const html = await readFile(resolve(dist, 'index.html'), 'utf8');
  return r.fulfill({
    contentType: 'text/html',
    headers: {
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'",
    },
    body: html.replace(
      '<head>',
      '<head><meta name="openviet-login" content="inline"><meta name="openviet-spatial" content="local">',
    ),
  });
});
const ui = page.locator('.ov3'),
  status = ui.locator('footer'),
  button = (name) => ui.getByRole('button', { name, exact: true });
async function bench(n, old = false) {
  const result = await page.evaluate(
    async ({ n, old }) => {
      const data = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        data[3 * i] = i % 1000;
        data[3 * i + 1] = Math.floor(i / 1000);
        data[3 * i + 2] = Math.sin(i * 0.01);
      }
      const f = new File(
        [
          'ply\nformat binary_little_endian 1.0\nelement vertex ' +
            n +
            '\nproperty float x\nproperty float y\nproperty float z\nend_header\n',
          data,
        ],
        'bench.ply',
      );
      const input = document.querySelector(old ? '#file' : '.ov3 input[type=file]'),
        dt = new DataTransfer();
      dt.items.add(f);
      input.files = dt.files;
      const start = performance.now();
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      while (performance.now() - start < 20000) {
        await frame();
        const text = document.querySelector(old ? '#title' : '.ov3 aside').innerText;
        const error = document.querySelector(old ? '#error' : '.ov3 footer').innerText;
        if (text.includes('bench.ply') || error.includes('64 MiB') || error.includes('Error')) {
          await frame();
          return {
            n,
            old,
            ms: Math.round(performance.now() - start),
            heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
            state: text.slice(0, 85),
            error,
          };
        }
      }
      throw Error('benchmark timeout');
    },
    { n, old },
  );
  const fps = await page.evaluate(async (old) => {
    const el = document.querySelector(old ? '#view' : '.ov3canvas');
    const start = performance.now();
    for (let i = 0; i < 24; i++) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
    }
    return Math.round(24000 / (performance.now() - start));
  }, old);
  console.log(JSON.stringify({ ...result, fps: result.error.includes('64 MiB') ? null : fps }));
  if (old && n > 5000000) assert.match(result.error, /64 MiB/);
  else assert.match(result.state, /bench.ply/);
}
try {
  if (process.env.OV_SURVEY) {
    await (await import('./camera.mjs')).survey(page, ui, base, errors);
  } else {
    if (legacy)
      for (const n of [100000, 6000000]) {
        await page.goto(base + '/spatial/3d/index.html');
        await page.waitForSelector('canvas');
        await bench(n, true);
      }
    const app = base + '/app?app=openviet_3d';
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(app);
    await expect(status).toContainText('Sẵn sàng', { timeout: 20000 });
    await expect(ui.getByRole('toolbar', { name: 'Thanh công cụ 3D' })).toBeVisible();
    await expect(ui.locator('aside')).toBeVisible();
    await expect(ui.locator('canvas')).toBeVisible();
    await expect(ui.locator('option[value="32634"]')).toHaveCount(1);
    const sideBySide = async () =>
      (await ui.locator('aside').boundingBox())?.x < (await ui.locator('canvas').boundingBox())?.x;
    await expect.poll(sideBySide).toBe(false);
    if (process.env.OV_UI_SHOTS) await page.screenshot({ path: process.env.OV_UI_SHOTS + '/phone.png' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(sideBySide).toBe(true);
    const layerWidth = async () => (await ui.locator('aside').boundingBox())?.width;
    await expect.poll(layerWidth).toBeLessThan(340);
    await page.reload();
    await expect(status).toContainText('Sẵn sàng', { timeout: 20000 });
    for (const n of [100000, 6000000]) {
      await bench(n);
      await expect(ui.locator('aside')).toContainText('Đã lưu máy', { timeout: 20000 });
      if (n === 100000) {
        await expect.poll(sideBySide).toBe(true);
        await expect.poll(layerWidth).toBeLessThan(340);
        const canvas = await ui.locator('canvas').elementHandle();
        const menu = ui.getByRole('menuitem', { name: 'Xem', exact: true });
        if (process.env.OV_UI_SHOTS) await page.screenshot({ path: process.env.OV_UI_SHOTS + '/wide.png' });
        await button('Đóng lớp dữ liệu').click();
        await expect(ui.locator('aside')).toHaveCount(0);
        await menu.focus();
        await menu.press('ArrowDown');
        await expect(ui.getByRole('menuitem', { name: 'Lớp dữ liệu' })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(ui.locator('aside')).toContainText('bench.ply');
        await menu.click();
        await ui.getByRole('menuitem', { name: 'Khôi phục bố cục mặc định' }).click();
        await expect(ui.locator('aside')).toContainText('bench.ply');
        assert(await canvas.evaluate((el) => el === document.querySelector('.ov3 canvas')));
      }
      if (n > 5000000) {
        await page.reload();
        await expect(ui.locator('aside')).toContainText('bench.ply', { timeout: 20000 });
        await expect(ui.locator('aside')).toContainText('6.000.000');
      }
      await button('Gỡ').click();
      await expect(ui.locator('aside')).toContainText('Đã lưu máy');
    }
    const open = async (name, buffer) => {
      await ui.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
      await expect(ui.locator('aside')).toContainText(name);
      await expect(ui.locator('aside')).toContainText('Đã lưu máy');
    };
    const tri = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const json = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [{ byteLength: 36 }],
    };
    const meta = Buffer.from(JSON.stringify(json)),
      pad = 4 * Math.ceil(meta.length / 4);
    const glb = Buffer.alloc(28 + pad + 36, 32);
    [0x46546c67, 2, glb.length, pad, 0x4e4f534a].forEach((x, i) => glb.writeUInt32LE(x, 4 * i));
    meta.copy(glb, 20);
    glb.writeUInt32LE(36, 20 + pad);
    glb.writeUInt32LE(0x004e4942, 24 + pad);
    tri.copy(glb, 28 + pad);
    if (process.env.OV_FBX) {
      await open('bunny.fbx', await readFile(process.env.OV_FBX));
      await button('Gỡ').click();
      console.log('FBX passed');
    }
    const tile = { boundingVolume: { sphere: [0, 0, 0, 2] }, geometricError: 0, content: { uri: 'detail.glb' } };
    const tree = {
      asset: { version: '1.1' },
      root: { ...tile, refine: 'ADD', geometricError: 1, content: { uri: 'root.glb' }, children: [tile] },
    };
    await ui.locator('input[type=file]').setInputFiles(
      [
        ['tileset.json', Buffer.from(JSON.stringify(tree))],
        ['root.glb', glb],
        ['detail.glb', glb],
      ].map(([name, buffer]) => ({ name, buffer, mimeType: 'application/octet-stream' })),
    );
    await expect(ui.locator('[data-stream-status]')).toContainText('2 ô hiện');
    await expect(ui.locator('aside')).toContainText('Đã lưu máy');
    await button('Gỡ').click();
    await open('triangle.glb', glb);
    await button('Gỡ').click();
    json.buffers[0].uri = 'data:application/octet-stream;base64,' + tri.toString('base64');
    await open('triangle.gltf', Buffer.from(JSON.stringify(json)));
    await button('Gỡ').click();
    const stl = Buffer.alloc(134);
    stl.writeUInt32LE(1, 80);
    tri.copy(stl, 96);
    const large = Buffer.alloc(84 + 175000 * 50);
    large.writeUInt32LE(175000, 80);
    // A grid avoids projecting 175,000 identical faces into the same pixels.
    for (let i = 0; i < 175000; i++) {
      const x = i % 500,
        y = Math.floor(i / 500);
      Buffer.from(new Float32Array([x, y, 0, x + 1, y, 0, x, y + 1, 0]).buffer).copy(large, 96 + 50 * i);
    }
    await open('large.stl', large);
    await expect(ui.locator('[data-stream-status]')).toContainText('Sẵn sàng');
    await button('Gỡ').click();
    await open('triangle.stl', stl);
    await button('Gỡ').click();
    if (process.env.OVF_LEGACY_GIS) {
      await open(
        'survey.laz',
        await readFile(
          resolve(process.env.OVF_LEGACY_GIS, 'apps/frontend/src/fixtures/point-cloud/ellipsoid-1.4.laz'),
        ),
      );
      await button('Gỡ').click();
    }
    await open('a.obj', Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'));
    await open('b.obj', Buffer.from('v 0 0 1\nv 1 0 1\nv 0 1 1\nf 1 2 3\n'));
    await button('Khung lưới').click();
    await button('Nhìn từ trên').click();
    assert.equal(uploads.length, 0);
    await ui.getByLabel('Đồng bộ Cloud riêng tư').check();
    await expect(ui.locator('aside')).toContainText('Đã đồng bộ');
    assert.equal(uploads.length, 3);
    await ui.locator('aside input[type=checkbox]').first().uncheck();
    await expect.poll(() => uploads.length).toBe(4);
    assert.equal(uploads.filter((u) => u.name.endsWith('.bin')).length, 2);
    await expect(ui.locator('aside')).toContainText('Đã đồng bộ');
    const remote = JSON.parse(uploads.at(-1).body.toString());
    remote.version = '00000000-0000-4000-8000-000000000333';
    remote.layers[1].opacity = 0.4;
    const payload = Buffer.from(JSON.stringify(remote));
    uploads.push({
      name: 'ov3d-' + remote.version + '.json',
      owned: true,
      id: String(uploads.length),
      size: payload.length,
      modified: new Date().toISOString(),
      body: payload,
    });
    await ui.locator('aside input[type=checkbox]').first().check();
    await expect(ui.locator('input[type=range]').last()).toHaveValue('0.4', { timeout: 12000 });
    await expect(ui.locator('aside')).toContainText('Đã đồng bộ');
    await expect(ui.locator('aside input[type=checkbox]').first()).toBeChecked();
    assert.equal(uploads.filter((u) => u.name.endsWith('.bin')).length, 2);
    console.log('Concurrent layer edits merged without re-upload');
    await ui.getByLabel('Đồng bộ Cloud riêng tư').uncheck();
    await button('Gỡ').first().click();
    await button('Gỡ').click();
    await button('Mở bản Cloud mới nhất').click();
    await expect(button('Gỡ')).toHaveCount(2);
    await button('Gỡ').first().click();
    await button('Gỡ').click();
    const { writeArrayBuffer } = await import(createRequire(resolve('apps/web/package.json')).resolve('geotiff'));
    const dem = writeArrayBuffer(new Float32Array(64 * 64).fill(12), {
      width: 64,
      height: 64,
      ModelPixelScale: [1, 1, 0],
      ModelTiepoint: [0, 0, 0, 500000, 1200000, 0],
      ProjectedCSTypeGeoKey: 32648,
      GTModelTypeGeoKey: 1,
    });
    await open('dem.tif', Buffer.from(dem));
    await button('Nhìn từ trên').click();
    const canvas = ui.locator('canvas'),
      box = await canvas.boundingBox();
    const pick = (x, y) => canvas.click({ position: { x: box.width / 2 + x, y: box.height / 2 + y } });
    await button('Đo dài / Mặt cắt').click();
    await pick(-50, -50);
    await pick(50, -50);
    await expect(ui.locator('.ov3stats')).toContainText('Mặt cắt CSV');
    await button('Diện tích / Đào đắp').click();
    await ui.locator('input[type=number]').fill('10');
    for (const [x, y] of [
      [-50, -50],
      [50, -50],
      [50, 50],
      [-50, 50],
    ])
      await pick(x, y);
    await expect(ui.locator('.ov3stats')).toContainText('Đắp 0');
    console.log(await ui.locator('.ov3stats').innerText());
    await button('Gửi GIS').click();
    await expect(page).toHaveURL(/openviet_gis/);
    await expect(page.getByTestId('gis-local-feature')).toHaveCount(1, { timeout: 15000 });
    assert.deepEqual(errors, []);
    console.log('3D benchmark, layers, OPFS, mock Drive delta, DEM, GIS navigation passed');
  }
} catch (e) {
  console.log(
    (
      await page
        .locator('body')
        .innerText({ timeout: 3000 })
        .catch(() => '')
    ).slice(-550),
  );
  throw e;
} finally {
  await browser.close();
}
