import { chromium, expect } from '@playwright/test';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = process.argv[2],
  src = join(root, 'flight.ovfly');
execFileSync('python', ['tools/flycam/fixture.py', src]);
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(process.env.URL || 'http://127.0.0.1:19482/flycam/');
  const snap = async (n) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(root, n + '.jpg'), quality: 75 });
  };
  await snap('start');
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

  await expect(page.locator('.fly-tree')).toContainText('Ảnh (8)', { timeout: 15000 });
  await expect(page.locator('.fly-status')).toHaveAttribute('data-busy', 'false');
  await snap('photos');
  await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  await snap('config');
  await page.getByRole('dialog').getByRole('button', { name: 'Chạy tự động', exact: true }).click();
  await snap('run');
  await expect(page.locator('.fly-status')).toHaveAttribute('data-busy', 'false', { timeout: 120000 });
  await snap('result');
  const btn = (name) => page.getByRole('button', { name, exact: true });
  await btn('Bình đồ').click();
  await expect(btn('WebP + Server')).toBeVisible();
  await snap('quick');
  await btn('Xuất…').click();
  let writes = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/flycam/maps')) writes++;
  });
  await btn('Thêm vào GIS').click();
  const images = page.locator('g[data-flycam-ortho] image');
  await expect(images.first()).toBeVisible({ timeout: 15000 });
  await expect
    .poll(() =>
      images.first().evaluate(async (el) => {
        const im = new Image();
        im.src = el.href.baseVal;
        await im.decode();
        return im.naturalWidth;
      }),
    )
    .toBe(256);
  await snap('map');
  await expect(page.locator('.ld-heading').filter({ hasText: 'Lớp dữ liệu' })).toContainText('1');
  await page.getByLabel('Lọc lớp theo tên').fill('khong-co');
  await expect(page.getByRole('checkbox', { name: 'Bình đồ Flycam' })).toHaveCount(0);
  await page.getByLabel('Lọc lớp theo tên').fill('');
  const box = await images.first().evaluate((el) => {
    const rect = el.closest('svg').getBoundingClientRect();
    return Array.from(el.parentElement.children).some((i) => {
      const b = i.getBoundingClientRect();
      return b.right > rect.left && b.bottom > rect.top && b.left < rect.right && b.top < rect.bottom;
    });
  });
  expect(box).toBeTruthy();
  await page.getByLabel('Độ đậm ảnh').fill('60');
  await expect(page.locator('g[data-flycam-ortho]')).toHaveAttribute('opacity', '0.6');
  await page.getByRole('checkbox', { name: 'Bình đồ Flycam' }).uncheck();
  await expect(images).toHaveCount(0);
  await btn('Về vùng ảnh').click();
  await expect(images.first()).toBeVisible();
  expect(writes).toBe(0);
  console.log('PASS GIS local tiles, position, opacity and visibility');
  await btn('← Trở lại Flycam').click();
  await btn('Bình đồ').click();
  const zip = page.waitForEvent('download');
  await btn('WebP + Server').click();
  await (await zip).saveAs(join(root, 'both.zip'));
  execFileSync('python', ['-m', 'zipfile', '-t', join(root, 'both.zip')]);
  console.log('PASS combined ZIP');

  const link = page.getByLabel('Link bản đồ', { exact: true });
  await expect(link).toBeVisible({ timeout: 15000 });
  const url = await link.inputValue();
  const guest = await browser.newPage();
  try {
    expect(writes).toBe(1);
    const response = await guest.goto(url);
    expect(response.status()).toBe(200);
    await expect
      .poll(() =>
        guest.locator('main img').evaluateAll((a) => a.length > 0 && a.every((i) => i.naturalWidth === 256)),
      )
      .toBe(true);
    const tile = await guest
      .locator('main img')
      .first()
      .evaluate((i) => i.src);
    await snap('link');
    expect(tile.startsWith(url)).toBe(true);
    await guest.getByRole('button', { name: 'Thu nhỏ' }).click();
    await expect(guest.locator('footer')).toContainText('Zoom 19');
    const denied = await guest.request.delete(url.slice(0, -1), {
      headers: { Origin: new URL(url).origin, 'X-Flycam': '1', 'X-Revoke': 'wrong' },
    });
    expect(denied.status()).toBe(403);
    console.log('PASS guest viewer, denied wrong key');
  } finally {
    await btn('Gỡ link').click();
    await expect(link).toHaveCount(0);
    expect((await guest.request.get(url)).status()).toBe(404);
    await guest.close();
  }
  expect(errors).toEqual([]);
  console.log('PASS revoked');
} finally {
  await browser.close();
}
