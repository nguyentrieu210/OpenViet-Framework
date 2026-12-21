import { chromium, expect } from '@playwright/test';
import { join, resolve } from 'node:path';
import { readFile, rm, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadavg, tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

// SPEC 117: OPFS folders stand in for the system pickers, which headless Chromium cannot show.
// Reading returns the folder named by localStorage.pick (default `pick`), saving the folder `out`.
export function pickers() {
  const opfs = async (name) => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  window.showDirectoryPicker = (o) => opfs(o?.mode === 'readwrite' ? 'out' : localStorage.pick || 'pick');
  window.showOpenFilePicker = async () => {
    const files = [];
    for await (const h of (await opfs(localStorage.pick || 'pick')).values()) if (h.kind === 'file') files.push(h);
    return files.sort((a, b) => a.name.localeCompare(b.name));
  };
}
// The browsers without the File System Access API (Firefox, Safari).
function noPickers() {
  for (const o of [window, Window.prototype]) {
    delete o.showOpenFilePicker;
    delete o.showDirectoryPicker;
  }
  delete DataTransferItem.prototype.getAsFileSystemHandle;
}
// Writes [path, bytes] pairs into the OPFS folder `name`, emptied first when `fresh`.
export const writeOpfs = (page, name, files, fresh = false) =>
  page.evaluate(
    async ([name, files, fresh]) => {
      const top = await navigator.storage.getDirectory();
      if (fresh) await top.removeEntry(name, { recursive: true }).catch(() => {});
      await top.getDirectoryHandle(name, { create: true });
      for (const [path, data] of files) {
        let dir = await top.getDirectoryHandle(name);
        const parts = path.split('/');
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const w = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
        await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
        await w.close();
      }
    },
    [name, files.map(([p, b]) => [p, Buffer.from(b).toString('base64')]), fresh],
  );
// [path, base64] of every file under the OPFS folder `name`, sorted by path; sizes only with `big`.
export const readOpfs = (page, name, big = false) =>
  page.evaluate(
    async ([name, big]) => {
      const out = [];
      const walk = async (dir, path) => {
        for await (const h of dir.values())
          if (h.kind === 'directory') await walk(h, path + h.name + '/');
          else {
            const file = await h.getFile();
            let s = '';
            if (!big) for (const b of new Uint8Array(await file.arrayBuffer())) s += String.fromCharCode(b);
            out.push([path + h.name, big ? file.size : btoa(s)]);
          }
      };
      await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }), '');
      return out.sort(([a], [b]) => (a < b ? -1 : 1));
    },
    [name, big],
  );
const usage = (page) => page.evaluate(() => navigator.storage.estimate().then((e) => e.usage));
// The newest autosave as stored: the job, and the Blobs (by key), files and references of its input part.
const autosave = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('openviet-flycam-resume-v1');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(['jobs', 'parts']);
          const jobs = tx.objectStore('jobs').getAll();
          jobs.onsuccess = () => {
            const job = jobs.result.sort((a, b) => b.date - a.date)[0];
            const input = tx.objectStore('parts').get([job.id, 'input']);
            input.onsuccess = () => {
              const blobs = [];
              const walk = (v, key) => {
                if (v instanceof Blob) blobs.push({ key, size: v.size, file: v instanceof File });
                else if (v && typeof v === 'object' && !(v instanceof FileSystemHandle))
                  for (const [k, x] of Object.entries(v)) walk(x, k);
              };
              walk(input.result, '');
              const photos = input.result.photos;
              resolve({ job, blobs, linked: input.result.linked, files: photos.filter((p) => p.file).length, refs: photos.filter((p) => p.ref?.root).length });
            };
          };
          tx.oncomplete = () => open.result.close();
        };
      }),
  );
// Removes the `linked` marks of every autosave, as a main build before SPEC 117 wrote them.
const unmark = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('openviet-flycam-resume-v1');
        open.onsuccess = () => {
          const tx = open.result.transaction(['jobs', 'parts'], 'readwrite'),
            jobs = tx.objectStore('jobs'),
            parts = tx.objectStore('parts');
          jobs.getAll().onsuccess = ({ target }) => {
            for (const job of target.result) {
              delete job.linked;
              jobs.put(job);
              parts.get([job.id, 'input']).onsuccess = ({ target: read }) => {
                delete read.result.linked;
                parts.put(read.result, [job.id, 'input']);
              };
            }
          };
          tx.oncomplete = () => (open.result.close(), resolve());
          tx.onabort = () => reject(tx.error);
        };
      }),
  );

// SPEC 123: insert a magenta tile from algorithm 7, before two-band blending.
const oldTiles = (page, width, height) =>
  page.evaluate(
    ([width, height]) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('openviet-flycam-resume-v1');
        open.onsuccess = () => {
          const tx = open.result.transaction(['jobs', 'parts'], 'readwrite');
          tx.objectStore('jobs').getAll().onsuccess = ({ target }) => {
            const job = target.result.sort((a, b) => b.date - a.date)[0];
            const data = new Uint8Array(4 * Math.min(256, width) * Math.min(256, height)).map((_, i) => (i % 4 === 1 ? 0 : 255));
            tx.objectStore('parts').put({ width, height, algo: 7, tiles: [0], data: new Blob([data]) }, [job.id, 'ortho:tiles:0']);
          };
          tx.oncomplete = () => (open.result.close(), resolve());
          tx.onabort = () => reject(tx.error);
        };
      }),
    [width, height],
  );
// SPEC 118 FR-1181: the finished autosave as another browser's zlib leaves it ('zlib': the ortho.tif SHA-256
// in its report and report.json no longer matches the ortho.tif this browser rebuilds from ortho.png), or
// with a byte after the end of its ortho.png ('png+', taken off by 'png-'): the same pixels, another SHA-256.
const editResult = (page, change) =>
  page.evaluate(
    (change) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('openviet-flycam-resume-v1');
        open.onsuccess = () => {
          const tx = open.result.transaction(['jobs', 'parts'], 'readwrite'),
            parts = tx.objectStore('parts');
          tx.objectStore('jobs').getAll().onsuccess = ({ target }) => {
            const key = [target.result.sort((a, b) => b.date - a.date)[0].id, 'result'];
            parts.get(key).onsuccess = ({ target: read }) => {
              const { report, files } = read.result,
                png = files.get('ortho.png');
              if (change === 'zlib') {
                report.files['ortho.tif'] = '0'.repeat(64);
                files.set('report.json', new File([JSON.stringify(report)], 'report.json', { type: 'application/json' }));
              } else files.set('ortho.png', new File(change === 'png+' ? [png, new Uint8Array(1)] : [png.slice(0, -1)], 'ortho.png', { type: 'image/png' }));
              parts.put(read.result, key);
            };
          };
          tx.oncomplete = () => (open.result.close(), resolve());
          tx.onabort = () => reject(tx.error);
        };
      }),
    change,
  );

export async function checkResume(origin, root, src, reference) {
  const profile = join(root, 'recovery-browser');
  // SPEC 117: the survey as a web project version 3 (project.json only), its photos in an OPFS folder.
  const project = join(root, 'recovery.ovfly');
  const manifest = JSON.parse(await readFile(join(src, 'project.json'), 'utf8'));
  const shots = await Promise.all(manifest.photos.map(async (_, i) => [i + '.jpg', await readFile(join(src, 'images', i + '.jpg'))]));
  await mkdir(project);
  await writeFile(
    join(project, 'project.json'),
    JSON.stringify({ ...manifest, version: 3, photos: manifest.photos.map((p, i) => ({ ...p, path: shots[i][0], size: shots[i][1].length })) }),
  );
  const url = origin + '/flycam.html';
  const errors = [],
    uploads = [];
  let ctx, page;
  const button = (name, tab = page) => tab.getByRole('button', { name, exact: true });
  // SPEC 117: Căn ảnh… moved to the Quy trình menu, and the toolbar's run-now buttons share the dialog buttons' names.
  const alignSettings = async (tab = page) => {
    await tab.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
    await tab.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
  };
  const inDialog = (name, tab = page) => tab.getByRole('dialog').getByRole('button', { name, exact: true });
  const boot = async () => {
    ctx = await chromium.launchPersistentContext(profile, {
      args: ['--disable-gpu'],
      viewport: { width: 1440, height: 900 },
    });
    await ctx.addInitScript(pickers);
    ctx.on('request', (req) => {
      if (req.method() !== 'GET' || (/^https?:/.test(req.url()) && !req.url().startsWith(origin + '/')))
        uploads.push(req.url());
    });
    page = ctx.pages()[0];
    page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
    await page.goto(url);
  };
  const importPhotos = async (dir, linked = false) => {
    await page.getByLabel('Thư mục dự án').setInputFiles(dir);
    // SPEC 117 SC-1172: in a new browser profile a version 3 asks for its photo folder once.
    if (linked) await button('Chọn lại thư mục ảnh').click();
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
    await writeOpfs(page, 'pick', shots);
    await importPhotos(project, true);
    await expect(page.getByLabel('Tự lưu trên máy')).toBeChecked();
    // SPEC 117 FR-1172: linked photos are not copied, and the hint says so.
    await expect(page.getByLabel('Chép ảnh vào trình duyệt')).toHaveCount(0);
    await expect(page.locator('.fly-readiness')).toContainText('Tự lưu tiến độ, ảnh gốc giữ nguyên chỗ cũ.');
    const before = await usage(page);
    // SPEC 116 FR-1165 saves matches in batches of 32 pairs, so stop once they are saved.
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (document.querySelector('.fly-status')?.textContent?.includes('Căn ảnh')) location.reload();
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await inDialog('Chạy tự động').click();
    await expect(page.locator('.fly-recovery article')).toContainText('Ghép điểm', { timeout: 180000 });
    // SPEC 117 SC-1171: references instead of photo bytes; the storage grows by the saved parts only.
    const saved = await autosave(page);
    const parts = Object.values(saved.job.sizes).reduce((a, b) => a + b, 0),
      grown = (await usage(page)) - before;
    console.log('Autosave', JSON.stringify({ input: saved.job.sizes.input, parts, grown, blobs: saved.blobs.length }));
    assert.ok(saved.job.linked && saved.linked && saved.refs === 8 && !saved.files, JSON.stringify(saved));
    assert.ok(saved.blobs.every((b) => b.key === 'thumb' && !b.file && b.size < 16384), JSON.stringify(saved.blobs));
    assert.ok(saved.job.sizes.input <= 16384 * 8 + 65536 && grown <= parts + 2 * 1048576);
    await expect(page.locator('.fly-recovery article')).toContainText('Ảnh liên kết');
    // Permission granted: Chạy tiếp reads the photos again without asking (below, and after the restart).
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
    await oldTiles(page, reference.orthoGrid.width, reference.orthoGrid.height);
    await listen();
    // Stopped after its tiles are saved and before the result: the result write fails once.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (key?.[1] === 'result') throw Error('Dừng trước khi lưu kết quả');
        return put.call(this, value, key);
      };
    });
    await button('Chạy tiếp').click();
    await expect(status()).toContainText('Dừng trước khi lưu kết quả', { timeout: 120000 });
    const redone = await page.evaluate(() => window.stages);
    // SPEC 118 SC-1186: the old tile is dropped and the Ortho computed again on the saved DEM.
    assert.ok(
      redone.every((t) => !/(Tìm điểm|Ghép điểm|bình sai|Dựng điểm dày)/.test(t)) && redone.some((t) => t.startsWith('Ortho tính lại theo cách mới')),
      JSON.stringify(redone),
    );
    // A same-size damaged group must never replace a valid saved group.
    // Insert it first in key order, leaving the original in place for reuse.
    const digested = await page.evaluate(() => new Promise((resolve,reject)=>{
      const open=indexedDB.open('openviet-flycam-resume-v1');
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const tx=open.result.transaction(['jobs','parts'],'readwrite'),parts=tx.objectStore('parts');
        let valid=false;
        tx.objectStore('jobs').getAll().onsuccess=({target})=>{
          const job=target.result.sort((a,b)=>b.date-a.date)[0];
          parts.get([job.id,'ortho:tiles:0']).onsuccess=({target:read})=>{
            const first=read.result;
            if(!first?.digest)return;
            valid=true;
            const data=new Blob([new Uint8Array(first.data.size).fill(217)]);
            parts.put({...first,data},[job.id,'ortho:tiles:-1']);
          };
        };
        tx.oncomplete=()=>{open.result.close();resolve(valid)};
        tx.onabort=()=>reject(tx.error);
      };
    }));
    assert.ok(digested);
    await page.reload();
    await listen();
    await button('Chạy tiếp').click();
    await expect(button('Bình đồ')).toBeEnabled({ timeout: 120000 });
    const ortho = await page.evaluate(() => window.stages);
    // Only final Ortho tiles are saved (SPEC 116 FR-1166): the current algorithm’s tiles come back, and the hashes
    // below prove the same product.
    assert.ok(
      ortho.some((t) => t.startsWith('Khôi phục Ortho · ')) && ortho.every((t) => !/(Ortho tính lại|Dựng điểm dày)/.test(t)),
      JSON.stringify(ortho),
    );
    await editResult(page, 'zlib');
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
    // SPEC 117 SC-1171: linked photos give the alignment the file input gave.
    const wait = page.waitForEvent('download');
    await button('↓ report.json').click();
    const got = JSON.parse(await readFile(await (await wait).path(), 'utf8'));
    const aligned = (r) => JSON.stringify([r.registered, r.total, r.ties, r.cameras, r.fit]);
    assert.equal(aligned(got), aligned(reference));
    assert.ok(got.demResumed);
    assert.ok(Number.isSafeInteger(got.recoveredMeasurements));
    assert.equal(got.recoveredMeasurements,reference.recoveredMeasurements);
    // SPEC 118 FR-1181: report.json names the ortho.tif rebuilt here, the one checked above.
    assert.ok(
      got.files['ortho.tif'] === reference.files['ortho.tif'] && got.warnings.some((w) => w.startsWith('ortho.tif được dựng lại')),
      JSON.stringify(got.warnings),
    );
    // Only a rebuild from the ortho.png bytes the report names is certified.
    await editResult(page, 'png+');
    await page.reload();
    await button('Mở kết quả đã lưu').click();
    await expect(status()).toContainText('ortho.png đã lưu khác mã SHA-256', { timeout: 30000 });
    await editResult(page, 'png-');
    // A photo changed (same size, other bytes) or deleted is named before anything runs; a folder
    // with other bytes is refused; the right folder opens the result again.
    const names = manifest.photos.map((p) => p.name),
      changed = Buffer.from(shots[2][1]);
    changed[changed.length - 9] ^= 1;
    await writeOpfs(page, 'pick', [[shots[2][0], changed]]);
    await page.reload();
    await button('Mở kết quả đã lưu').click();
    await expect(status()).toContainText('Ảnh đã thay đổi: ' + names[2] + '. Chọn lại thư mục ảnh gốc.');
    // SPEC 117 FR-1173: a finished result opens from the autosave without its originals.
    await expect(button('Bình đồ')).toBeEnabled({ timeout: 30000 });
    await writeOpfs(page, 'bad', shots.map(([p, b], i) => [p, i === 2 ? changed : b]));
    await page.evaluate(() => (localStorage.pick = 'bad'));
    await button('Chọn lại thư mục ảnh').click();
    await expect(status()).toContainText('Thư mục đã chọn thiếu ảnh hoặc có ảnh khác: ' + names[2] + '.');
    await writeOpfs(page, 'good', shots);
    await page.evaluate(() => (localStorage.pick = 'good'));
    await button('Chọn lại thư mục ảnh').click();
    await expect(status()).toHaveText(/^Đã mở kết quả tự lưu\.( Trình duyệt có thể dọn dữ liệu khi thiếu chỗ\.)?$/, { timeout: 30000 });
    await expect(button('Bình đồ')).toBeEnabled({ timeout: 30000 });
    // The autosave keeps the folder picked again: after a reload it opens without asking.
    await page.reload();
    await button('Mở kết quả đã lưu').click();
    await expect(button('Bình đồ')).toBeEnabled({ timeout: 30000 });
    await expect(status()).toHaveText(/^Đã mở kết quả tự lưu\.( Trình duyệt có thể dọn dữ liệu khi thiếu chỗ\.)?$/);
    await page.evaluate(async (name) => (await (await navigator.storage.getDirectory()).getDirectoryHandle('good')).removeEntry(name), shots[5][0]);
    await page.reload();
    await button('Mở kết quả đã lưu').click();
    await expect(status()).toContainText('Không đọc được ảnh: ' + names[5] + '. Chọn lại thư mục ảnh gốc.');
    await expect(button('Chọn lại thư mục ảnh')).toBeVisible();
    await expect(button('Bình đồ')).toBeEnabled({ timeout: 30000 });
    // A photo not read yet shows its saved thumbnail, not a broken original.
    await page.locator('.ov-fly-list button').first().click();
    await expect(page.locator('.fly-view figcaption')).toContainText('Ảnh gốc chưa đọc được');
    await expect(page.locator('.fly-frame img')).toHaveAttribute('src', /^blob:/);
    await expect(page.locator('.fly-frame')).not.toContainText('Không xem được ảnh này.');
    // A run reads the originals: it asks for the missing photo again instead of running without it.
    await alignSettings();
    await inDialog('Căn ảnh').click();
    await expect(status()).not.toContainText('Đã mở kết quả');
    await expect(status()).toContainText('Không đọc được ảnh: ' + names[5] + '. Chọn lại thư mục ảnh gốc.');
    await expect(button('Chọn lại thư mục ảnh')).toBeVisible();
    // Picked again, the run that failed goes on; the finished result is not opened again.
    if (await page.getByRole('dialog').isVisible()) await inDialog('Đóng').click();
    await writeOpfs(page, 'good', [shots[5]]);
    await button('Chọn lại thư mục ảnh').click();
    await expect(status()).toHaveText(/^Đã tự lưu trên máy\./, { timeout: 120000 });
    await page.evaluate(() => localStorage.removeItem('pick'));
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
    await stopAlignment(page);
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
    // SPEC 117 SC-1171 without the File System Access API: no photo bytes unless Chép ảnh vào trình
    // duyệt is ticked, and Chạy tiếp asks for the photos again. With it, and with an autosave from
    // before SPEC 117, Chạy tiếp runs as on main.
    const plain = await chromium.launch({ args: ['--disable-gpu'] });
    try {
      const tab = await plain.newPage({ viewport: { width: 1440, height: 900 } });
      tab.on('pageerror', (e) => errors.push(e.stack ?? e.message));
      await tab.addInitScript(noPickers);
      await tab.goto(url);
      const apis = () => [typeof showOpenFilePicker, typeof showDirectoryPicker, typeof DataTransferItem.prototype.getAsFileSystemHandle];
      assert.deepEqual(await tab.evaluate(apis), ['undefined', 'undefined', 'undefined']);
      const at = () => tab.locator('.fly-status');
      const halt = async () => {
        await stopAlignment(tab);
        await expect(at()).toContainText('Đã dừng');
      };
      const run = async (hint) => {
        await tab.getByLabel('Thư mục dự án').setInputFiles(src);
        await expect(tab.locator('.ov-fly-list button')).toHaveCount(8);
        await expect(tab.getByLabel('Chép ảnh vào trình duyệt')).not.toBeChecked();
        if (hint.includes('chép')) await tab.getByLabel('Chép ảnh vào trình duyệt').check();
        await alignSettings(tab);
        await expect(tab.locator('.fly-readiness')).toContainText(hint);
        await inDialog('Căn ảnh', tab).click();
        await halt();
        return autosave(tab);
      };
      const bare = await run('Tự lưu tiến độ, ảnh gốc giữ nguyên chỗ cũ. Mở lại trang thì cần chọn lại thư mục ảnh.');
      assert.ok(bare.job.linked && bare.job.lost && !bare.files && bare.blobs.every((b) => b.key === 'thumb' && !b.file), JSON.stringify(bare));
      await tab.reload();
      await expect(tab.locator('.fly-recovery article')).toContainText('Cần chọn lại ảnh');
      await button('Chạy tiếp', tab).click();
      await expect(at()).toContainText('Không đọc được ảnh: ' + names.slice(0, 5).join(', ') + ' và 3 ảnh khác.');
      await expect(button('Chọn lại thư mục ảnh', tab)).toBeVisible();
      // The folder input of these browsers: the photos match by relative path and SHA-256.
      await tab.getByLabel('Thư mục ảnh gốc').setInputFiles(src);
      await halt();
      await tab.reload();
      tab.once('dialog', (d) => d.accept());
      await button('Xóa bản lưu', tab).click();
      await expect(tab.locator('.fly-recovery')).toHaveCount(0);
      const copied = await run('Tự lưu tiến độ và chép 8 ảnh');
      assert.ok(!copied.job.linked && copied.files === 8 && copied.blobs.filter((b) => b.file).length === 8, JSON.stringify(copied));
      // As main wrote it: photo bytes and no marks.
      await unmark(tab);
      await tab.reload();
      await expect(tab.locator('.fly-recovery article')).toContainText('Có chép ảnh');
      await button('Chạy tiếp', tab).click();
      await halt();
    } finally {
      await plain.close();
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(uploads, []);
    console.log(
      'PASS linked photos: restart, source folder gone, conflict, resume dense and Ortho (algo 7 tiles redone, algo 9 tiles restored), 4 identical hashes and alignment, reopen with report.json following the rebuilt ortho.tif (refused for another ortho.png), changed, missing and picked again (kept after a reload), delete, low quota, opt-out; no API: no photo bytes, labelled to pick again, picked again, copy and old autosave resume',
    );
  } catch (e) {
    if (!page.isClosed()) console.log((await page.locator('body').innerText()).slice(0, 700), errors);
    throw e;
  } finally {
    await ctx?.close();
  }
}

// SPEC 117 SC-1171 and SC-1172 on a large flight, as SPEC 116 SC-1169: 176 photos 4000×3000 made
// from the 16 of apps/web/bench/flycam-viewer/make-data.py, two bytes after each image keep them distinct.
//   node e2e/flycam.resume.mjs <dist> <folder with photo0..15.jpg> [input]
// `input` imports through the folder input (all main has) instead of a picked OPFS folder. Prints one
// JSON line: the autosave input part and storage growth up to the first features, then Lưu dự án.
async function measure(dist, data, mode = 'pick') {
  const root = await mkdtemp(join(tmpdir(), 'ovf-117-')),
    origin = 'http://127.0.0.1:17164',
    load = loadavg()[0],
    slow = { timeout: 120000 };
  const sources = await Promise.all(Array.from({ length: 16 }, (_, i) => readFile(join(data, 'photo' + i + '.jpg'))));
  const photo = (i) => ['DJI_' + String(i).padStart(4, '0') + '.JPG', Buffer.concat([sources[i % 16], Buffer.from([i & 255, i >> 8])])];
  let ctx;
  try {
    if (mode === 'input') {
      await mkdir(join(root, 'bay'));
      for (let i = 0; i < 176; i++) await writeFile(join(root, 'bay', photo(i)[0]), photo(i)[1]);
    }
    ctx = await chromium.launchPersistentContext(join(root, 'profile'), { args: ['--disable-gpu'], viewport: { width: 1440, height: 900 } });
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin || !/^\/(flycam\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(u.pathname)) return r.abort();
      return r.fulfill({ path: join(resolve(dist), u.pathname.slice(1)) });
    });
    await ctx.addInitScript(pickers);
    const page = ctx.pages()[0];
    page.setDefaultTimeout(600000);
    await page.goto(origin + '/flycam.html');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const status = page.locator('.fly-status');
    if (mode === 'input') await page.getByLabel('Thư mục ảnh', { exact: true }).setInputFiles(join(root, 'bay'));
    else {
      // A few photos per call: one 400 MB message through the protocol is too much.
      for (let i = 0; i < 176; i += 8) await writeOpfs(page, 'pick', Array.from({ length: 8 }, (_, k) => photo(i + k)));
      await button('Chọn thư mục').click();
    }
    await expect(page.locator('.fly-tree')).toContainText('Ảnh (176)', slow);
    await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
    await button('Tiết kiệm').click();
    const before = await usage(page);
    await page.getByRole('dialog').getByRole('button', { name: 'Căn ảnh', exact: true }).click();
    await expect(status).toContainText('Tìm điểm', slow);
    await button('Dừng').click();
    await expect(status).toContainText('Đã dừng', slow);
    const grown = (await usage(page)) - before,
      saved = await autosave(page);
    const blobs = saved.blobs.filter((b) => b.key !== 'thumb');
    const save = async () => {
      await writeOpfs(page, 'out', [], true);
      const start = Date.now();
      await button('Lưu dự án').click();
      await expect(status).toContainText('Đã lưu dự án .ovfly', slow);
      const ms = Date.now() - start,
        tree = await readOpfs(page, 'out', true);
      const json = await page.evaluate(async () => {
        const out = await (await navigator.storage.getDirectory()).getDirectoryHandle('out');
        for await (const dir of out.values()) {
          const { id, ...rest } = JSON.parse(await (await (await dir.getFileHandle('project.json')).getFile()).text());
          const sums = [];
          for await (const h of (await dir.getDirectoryHandle('images').catch(() => ({ values: async function* () {} }))).values())
            sums.push(h.name + ':' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', await (await h.getFile()).arrayBuffer()))].join('.'));
          const digest = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
          return { version: rest.version, json: await digest(JSON.stringify(rest)), images: sums.length, imageSums: await digest(sums.sort().join()) };
        }
      });
      return { ms, bytes: tree.reduce((n, [, size]) => n + size, 0), files: tree.length, images: tree.some(([p]) => p.includes('/images/')), ...json };
    };
    const result = {
      mode,
      load,
      autosave: { input: saved.job.sizes.input, parts: Object.values(saved.job.sizes).reduce((a, b) => a + b, 0), grown, blobs: blobs.length, blobBytes: blobs.reduce((n, b) => n + b.size, 0), linked: saved.job.linked ?? null },
      saved: await save(),
    };
    if (mode !== 'input') {
      // Chép ảnh vào dự án, ticked after the version 3 was saved.
      await page.getByLabel('Chép ảnh vào dự án').check();
      result.copied = await save();
    }
    console.log(JSON.stringify(result));
  } finally {
    await ctx?.close();
    await rm(root, { recursive: true, force: true });
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await measure(...process.argv.slice(2));

export async function stopAlignment(page){
    // Wait on every frame. On fast hosts the entire feature stage can fall
    // between two Playwright assertion polls. Stop before the next paint.
    await page.waitForFunction(() => {
      const bar = document.querySelector('.fly-status');
      if (!/Tìm điểm|Đã đọc điểm|Ghép điểm|bình sai/.test(bar?.textContent ?? '')) return false;
      const stop = [...bar.querySelectorAll('button')].find(b => b.textContent.trim() === 'Dừng');
      if (!stop || stop.disabled) return false;
      stop.click();
      return true;
    }, undefined, { timeout: 60000 });
}
