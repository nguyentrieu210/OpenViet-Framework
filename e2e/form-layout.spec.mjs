import { expect, test } from '@playwright/test';
import { isolatedQaAdmin, loginToWorkbench } from './helpers.mjs';

test('a tenant customizes an installed form with version checks', async ({ page, request }) => {
  const { token } = isolatedQaAdmin('form-layout-admin');
  test.skip(!token, 'Requires a disposable tenant');
  const headers = { Authorization: 'Bearer ' + token };
  const endpoint = '/api/form-layouts/demo/Category';
  const metadata = async () => (await (await request.get('/api/doctypes/demo/Category')).json());
  const base = await metadata();
  const before = await (await request.get(endpoint, { headers })).json();
  expect(before.revision).toBeNull();
  await loginToWorkbench(page, token);
  await page.getByRole('button', { name: 'Developer Studio', exact: true }).click();
  await page.keyboard.press('Control+k');
  const palette = page.locator('dialog.command-dialog:not(.session-dialog)');
  await palette.locator('input').fill('Danh mục');
  await palette.getByRole('option', { name: /Danh mục/ }).first().click();
  await page.getByRole('tab', { name: 'Tùy biến biểu mẫu', exact: true }).click();
  await page.getByLabel('Nhãn category_name', { exact: true }).fill('Tên nhóm khảo sát');
  await page.getByLabel('Nhóm category_name', { exact: true }).fill('Khảo sát');
  await page.getByLabel('Mã trường sau custom_').fill('batch');
  await page.getByLabel('Nhãn trường mới').fill('Lô khảo sát');
  await page.getByRole('button', { name: 'Lưu tùy biến', exact: true }).click();
  await expect(page.getByText('Đã lưu tùy biến biểu mẫu.', { exact: true })).toBeVisible();
  const layout = await (await request.get(endpoint, { headers })).json();
  expect(layout.fields.category_name).toEqual({ label: 'Tên nhóm khảo sát', section: 'Khảo sát' });
  expect(layout.schema_version).toBe(base.version);
  expect(await metadata()).toEqual(base);
  const effective = await (await request.get('/api/doctypes/demo/Category', { headers })).json();
  expect(effective.fields.some(f => f.name === 'custom_batch')).toBe(true);
  const data = { category_code: 'LOT', category_name: 'Test', custom_batch: 'A1' };
  const created = await request.post('/api/docs/demo/Category', { headers, data: { data } });
  await expect(created).toBeOK();
  expect((await created.json()).data.custom_batch).toBe('A1');
  const stale = await request.put(endpoint, { headers, data: {
    expected_revision: null, schema_version: base.version, fields: {},
  } });
  expect(stale.status()).toBe(409);
  const other = isolatedQaAdmin('form-layout-other');
  const theirs = await request.get(endpoint, { headers: { Authorization: 'Bearer ' + other.token } });
  expect((await theirs.json()).fields).toEqual({});
  const outside = await request.get('/api/doctypes/demo/Category', { headers: { Authorization: 'Bearer ' + other.token } });
  expect((await outside.json()).fields.some(f => f.name === 'custom_batch')).toBe(false);
});
