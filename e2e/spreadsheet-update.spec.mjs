import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { isolatedQaAdmin, loginToWorkbench } from './helpers.mjs';

test('spreadsheet update checks versions and writes to the same existing draft', async ({ page, request }) => {
  const { token } = isolatedQaAdmin('spreadsheet-update-admin');
  test.skip(!token, 'Requires a disposable Framework development tenant');
  const headers = { Authorization: 'Bearer ' + token };
  const path = '/api/docs/demo/Category';
  const created = await request.post(path, { headers, data: { data: {
    category_code: 'SURVEY', category_name: 'Khảo sát ban đầu',
  } } });
  expect(created.status()).toBe(201);
  const draft = await created.json();
  await loginToWorkbench(page, token);
  await page.keyboard.press('Control+k');
  const palette = page.locator('dialog.command-dialog:not(.session-dialog)');
  await palette.locator('input').fill('Danh mục');
  await palette.getByRole('option', { name: /Danh mục/ }).first().click();
  await page.getByRole('button',{name:'Thao tác khác',exact:true}).click();
  await page.getByRole('button',{name:'Nhập CSV / XLSX',exact:true}).click();
  const panel = page.locator('.wb-import-panel');
  await panel.getByRole('checkbox', { name: /Cập nhật bản nháp/ }).check();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Xuất mã và phiên bản bản nháp', exact: true }).click(),
  ]);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const [header, row] = Buffer.concat(chunks).toString('utf8').trim().split(/\r?\n/);
  expect(header).toBe('id,version');
  expect(row).toBe(draft.id + ',' + draft.version);
  await panel.locator('input[type=file]').setInputFiles({
    name: 'survey-update.csv', mimeType: 'text/csv',
    buffer: Buffer.from(header + ',category_name\n' + row + ',Khảo sát đã cập nhật\n'),
  });
  await panel.getByRole('button', { name: 'Kiểm tra dữ liệu', exact: true }).click();
  await expect(panel.getByText(/1 hợp lệ/)).toBeVisible();
  expect((await (await request.get(path + '/' + draft.id, { headers })).json()).version).toBe(draft.version);
  await panel.getByRole('button', { name: 'Cập nhật bản nháp đã kiểm tra', exact: true }).click();
  await expect(panel.getByText(/1 đã nhập/)).toBeVisible();
  const saved = await (await request.get(path + '/' + draft.id, { headers })).json();
  expect(saved.version).toBe(draft.version + 1);
  expect(saved.data).toMatchObject({ category_code: 'SURVEY', category_name: 'Khảo sát đã cập nhật' });
  const replay = await request.post(path + '/import/update?apply=true', { headers, data: {
    batch_id: randomUUID(), rows: [{ id: draft.id, version: draft.version, category_name: 'Giá trị cũ' }],
  } });
  expect((await replay.json()).rows[0].errors[0].code).toBe('conflict');
  expect((await (await request.get(path, { headers })).json()).total).toBe(1);
});
