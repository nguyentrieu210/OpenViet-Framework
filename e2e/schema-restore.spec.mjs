import { expect, test } from '@playwright/test';
import { isolatedQaAdmin, loginToWorkbench } from './helpers.mjs';

test('restoring a schema creates a new revision and preserves drafts', async ({ page, request }) => {
  const { token } = isolatedQaAdmin('schema-restore');
  test.skip(!token, 'Requires a disposable tenant');
  const headers = { Authorization: 'Bearer ' + token };
  const name = 'InventoryCard';
  const schema = { name, label: 'Thẻ kho', version: 1,
    fields: [{ name: 'code', label: 'Mã', field_type: 'text', required: true }] };
  await expect(await request.post('/api/custom-doctypes', { headers, data: schema })).toBeOK();
  const url = '/api/custom-doctypes/' + name;
  await expect(await request.put(url, { headers, data: {
    expected_version: 1, doctype: { ...schema, label: 'Thẻ kho nội bộ' },
  }})).toBeOK();
  const batch = { headers: { ...headers, 'Idempotency-Key': 'new-card' }, data: [
    { app: 'custom', doctype: name, data: { code: 'A1' } },
    { app: 'demo', doctype: 'Category', data: { category_code: 'LOT', category_name: 'Test' } },
  ] };
  const created = await request.post('/api/document-batches', batch);
  await expect(created).toBeOK();
  const { ids } = await created.json();
  expect(ids).toHaveLength(2);
  expect(await (await request.post('/api/document-batches', batch)).json()).toEqual({ ids, replayed: true });
  await loginToWorkbench(page, token);
  await page.goto('/studio');
  await page.locator('#workbench-nav').getByRole('button', { name: /DocType Builder/ }).click();
  const panel = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'DocType Builder', exact: true }) });
  await panel.locator('.wb-schema-catalog').getByRole('button', { name: 'Lịch sử', exact: true }).click();
  await panel.locator('summary').filter({ hasText: /^v1 ·/ }).click();
  await panel.getByRole('button', { name: 'Nạp v1 để khôi phục' }).click();
  await expect(panel.getByLabel('Nhãn DocType', { exact: true })).toHaveValue('Thẻ kho');
  await expect(panel.locator('form caption').filter({ hasText: /So sánh cấu trúc/ })).toBeVisible();
  await panel.getByRole('button', { name: 'Cập nhật cấu trúc', exact: true }).click();
  await expect(panel.getByText(/Đã lưu custom.InventoryCard · v3/)).toBeVisible();
  const history = await (await request.get(url + '/history', { headers })).json();
  expect(history).toHaveLength(3);
  expect(history.find(row => row.version === 3).definition.label).toBe(schema.label);
  const saved = await request.get('/api/docs/custom/' + name + '/' + ids[0], { headers });
  await expect(saved).toBeOK();
  expect((await saved.json()).data.code).toBe('A1');
});
