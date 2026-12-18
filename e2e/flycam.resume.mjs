import { chromium, expect } from '@playwright/test';
import { join } from 'node:path';
import { readFile, cp, rm } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export async function checkResume(origin, root, src, reference) {
  const profile = join(root, 'recovery-browser');
  const project = join(root, 'recovery.ovfly');
  await cp(src, project, { recursive: true });
  const url = origin + '/flycam.html';
  const errors = [],
    uploads = [];
  let ctx, page;
  const button = (name, tab = page) => tab.getByRole('button', { name, exact: true });
  // SPEC 117: Căn ảnh… moved to the Quy trình menu, and the toolbar's run-now buttons share the dialog buttons' names.
  const alignSettings = async () => {
    await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  };
  const inDialog = (name) => page.getByRole('dialog').getByRole('button', { name, exact: true });
  const boot = async () => {
    ctx = await chromium.launchPersistentContext(profile, {
      args: ['--disable-gpu'],
      viewport: { width: 1440, height: 900 },
    });
    ctx.on('request', (req) => {
      if (req.method() !== 'GET' || (/^https?:/.test(req.url()) && !req.url().startsWith(origin + '/')))
        uploads.push(req.url());
    });
    page = ctx.pages()[0];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
  };
  const importPhotos = async (dir) => {
    await page.getByLabel('Thư mục dự án').setInputFiles(dir);
    await expect(page.locator('.ov-fly-list button')).toHaveCount(8);
    await alignSettings();
  };
  const status = () => page.locator('.fly-status');
  const listen = async () =>
    page.evaluate(() => {
      window.stages = [];
      new MutationObserver(() => {
        const text = document.querySelector('.fly-status')?.textContent;
        if (text && window.stages.at(-1) !== text) window.stages.push(text);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
  try {
    await boot();
    await importPhotos(project);
    await expect(page.getByLabel('Tự lưu trên máy')).toBeChecked();
    // SPEC 116 FR-1165 saves matches in batches of 32 pairs, so stop once they are saved.
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (document.querySelector('.fly-status')?.textContent?.includes('Căn ảnh')) location.reload();
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await inDialog('Chạy tự động').click();
    await expect(page.locator('.fly-recovery article')).toContainText('Ghép điểm', { timeout: 180000 });
    await listen();
    // Parallel pairs finish within one poll, so stop the run from the page at the first pair.
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (/Dựng điểm dày · cặp \d+\//.test(document.querySelector('.fly-status')?.textContent || '')) {
          sessionStorage.setItem('stages', JSON.stringify(window.stages));
          location.reload();
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await button('Chạy tiếp').click();
    await expect(page.locator('.fly-recovery article')).toContainText('Đã căn ảnh', { timeout: 210000 });
    const resumed = await page.evaluate(() => JSON.parse(sessionStorage.getItem('stages')));
    assert.ok(resumed.every((t) => !t.startsWith('Tìm điểm')));
    // Every pair comes back from the batches: progress starts at n/n.
    assert.ok(resumed.filter((t) => t.startsWith('Ghép điểm')).every((t) => /(\d+)\/\1\b/.test(t)), resumed.join('\n'));
    await ctx.close();
    // Eliminate the input folder as well as every in-memory object.
    await rm(project, { recursive: true, force: true });
    await boot();
    // SPEC 116 FR-1166 saves the fused cloud once, so the newest checkpoint is the alignment.
    await expect(page.getByLabel('Dự án tự lưu')).toContainText('Đã căn ảnh');
    console.log('Restart', await page.locator('.fly-recovery article div').first().innerText());
    const second = await ctx.newPage();
    await second.goto(url);
    await expect(button('Chạy tiếp', second)).toBeVisible();
    await listen();
    // Simulate F5 while the orthomosaic is being assembled, keeping the stages seen so far.
    // Progress may skip numbers between renders; any count from 5 on is mid-Ortho.
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (+(/Tạo Ortho · (\d+)\//.exec(document.querySelector('.fly-status')?.textContent || '')?.[1] ?? 0) >= 5) {
          sessionStorage.setItem('stages', JSON.stringify(window.stages));
          location.reload();
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await button('Chạy tiếp').click();
    await button('Chạy tiếp', second).click();
    await expect(second.locator('.fly-status')).toContainText('tab khác');
    await second.close();
    // Before the first final tile is saved the newest checkpoint is the DEM (SPEC 116 FR-1166).
    await expect(page.locator('.fly-recovery article')).toContainText(/Ortho|Đã tạo DEM/, { timeout: 180000 });
    const dense = await page.evaluate(() => JSON.parse(sessionStorage.getItem('stages')));
    // SPEC 116 FR-1166 saves the fused cloud once, so interrupted pairs run again; alignment does not.
    assert.ok(
      dense.some((t) => t.startsWith('Dựng điểm dày · cặp ')) &&
        dense.every((t) => !/(Tìm điểm|Ghép điểm|bình sai)/.test(t)),
      JSON.stringify(dense),
    );
    await listen();
    await button('Chạy tiếp').click();
    await expect(button('Bình đồ')).toBeEnabled({ timeout: 120000 });
    const ortho = await page.evaluate(() => window.stages);
    // Only final Ortho tiles are saved (SPEC 116 FR-1166); the hashes below prove the same product.
    assert.ok(
      ortho.every((t) => !/(Tìm điểm|Ghép điểm|bình sai|Dựng điểm dày)/.test(t)),
      JSON.stringify(ortho),
    );
    await ctx.close();
    await boot();
    await button('Mở kết quả đã lưu').click();
    await expect(button('Bình đồ')).toBeEnabled({ timeout: 30000 });
    await button('Xuất…').click();
    await expect(button('WebP và S3')).toBeVisible();
    for (const name of ['cloud.ply', 'dsm.tif', 'dtm.tif', 'ortho.tif']) {
      const wait = page.waitForEvent('download');
      await button('↓ ' + name).click();
      const file = await (await wait).path();
      assert.equal(
        createHash('sha256')
          .update(await readFile(file))
          .digest('hex'),
        reference.files[name],
        name,
      );
    }
    await page.reload();
    page.once('dialog', (d) => d.accept());
    await button('Xóa bản lưu').click();
    await expect(page.locator('.fly-recovery')).toHaveCount(0);
    await page.reload();
    await importPhotos(src);
    await page.evaluate(() =>
      Object.defineProperty(navigator.storage, 'estimate', { value: async () => ({ usage: 0, quota: 1 }) }),
    );
    await inDialog('Căn ảnh').click();
    await expect(status()).toContainText('Không đủ chỗ');
    await page.getByLabel('Tự lưu trên máy').uncheck();
    await alignSettings();
    await inDialog('Căn ảnh').click();
    await expect(status()).toContainText('Tìm điểm', { timeout: 60000 });
    await button('Dừng').click();
    await expect(status()).toContainText('Đã dừng');
    await page.reload();
    await expect(button('Chọn ảnh')).toBeVisible();
    assert.equal(
      await page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const req = indexedDB.open('openviet-flycam-resume-v1');
            req.onsuccess = () => {
              const n = req.result.transaction('parts').objectStore('parts').count();
              n.onsuccess = () => resolve(n.result);
              n.onerror = reject;
            };
          }),
      ),
      0,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(uploads, []);
    console.log(
      'PASS browser restart, source folder gone, conflict, resume dense and Ortho, 4 identical hashes, reopen, delete, low quota, opt-out',
    );
  } catch (e) {
    if (!page.isClosed()) console.log((await page.locator('body').innerText()).slice(0, 700), errors);
    throw e;
  } finally {
    await ctx?.close();
  }
}
