import { stat } from 'node:fs/promises';
import assert from 'node:assert/strict';
export async function survey(page, ui, base, errors) {
  const path = process.env.OV_SURVEY,
    bytes = (await stat(path)).size;
  const old = !!process.env.OV_BASELINE;
  await page.goto(base + '/app?app=openviet_3d');
  await ui.locator('footer').filter({ hasText: 'Sẵn sàng' }).waitFor();
  const canvas = ui.locator('canvas');
  const start = Date.now();
  await ui.locator('input[type=file]').setInputFiles(path, { timeout: 60000 });
  await ui
    .locator('aside section label')
    .first()
    .filter({ hasText: /\.(las|laz|ply)/i })
    .waitFor({ timeout: 120000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const first = Date.now() - start;
  const state = async () =>
    page.evaluate(() => ({
      heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6),
      view: document.querySelector('.ov3 canvas').dataset.stream,
      layer: document.querySelector('.ov3 aside small').textContent,
    }));
  console.log({ bytes, first, ...(await state()) });
  console.log('save', await ui.locator('aside section small').last().innerText());
  if (!old)
    await page.waitForFunction(
      () =>
        JSON.parse(document.querySelector('.ov3 canvas')?.dataset.stream || '{}').ready ||
        JSON.parse(document.querySelector('.ov3 canvas')?.dataset.stream || '{}').error,
      null,
      { timeout: 180000 },
    );
  console.log(await state());
  if (!old) assert.equal(JSON.parse((await state()).view).error, '');
  const indexed = Date.now() - start;
  await ui.getByRole('button', { name: 'Nhìn từ trên' }).click();
  const rect = await canvas.boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  const t = Date.now();
  await page.mouse.wheel(0, -7000);
  console.log('save', await ui.locator('aside section small').last().innerText());
  if (!old)
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('.ov3 canvas').dataset.stream || '{}').detail > 0,
      null,
      { timeout: 30000 },
    );
  const detail = Date.now() - t;
  console.log({ indexed, detail, ...(await state()) });
  if (!old) {
    const a = JSON.parse((await state()).view);
    assert(a.read > 0 && a.read < bytes && a.detail <= 350000);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(rect.x + rect.width * 0.23, rect.y + rect.height * 0.5, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    await page.waitForFunction(
      (id) => JSON.parse(document.querySelector('.ov3 canvas').dataset.stream || '{}').revision > id,
      a.revision,
      { timeout: 30000 },
    );
    console.log('pan', await state());
    const pan = JSON.parse((await state()).view);
    await page.mouse.wheel(0, -3200);
    await page.waitForFunction(
      (id) => JSON.parse(document.querySelector('.ov3 canvas').dataset.stream || '{}').revision > id,
      pan.revision,
      { timeout: 30000 },
    );
    const deep = JSON.parse((await state()).view);
    console.log('deep zoom', deep);
    assert(deep.visible > 0 && deep.visible === deep.detail);
    await page.waitForFunction(() => document.querySelector('.ov3 aside').innerText.includes('Đã lưu máy'), null, {
      timeout: 45000,
    });
  }
  if (old) {
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(rect.x + rect.width * 0.23, rect.y + rect.height * 0.5, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    await page.mouse.wheel(0, -3200);
  }
  await page.waitForFunction(() => document.querySelector('.ov3 aside').innerText.includes('Đã lưu máy'), null, {
    timeout: 60000,
  });
  const fps = await page.evaluate(async () => {
    const t = performance.now();
    for (let i = 0; i < 30; i++) {
      document
        .querySelector('.ov3canvas')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
    }
    return Math.round(30000 / (performance.now() - t));
  });
  console.log({ fps, ...(await state()), errors });
  assert.deepEqual(errors, []);
}
