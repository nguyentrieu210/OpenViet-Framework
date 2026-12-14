import { expect, test } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { loginToWorkbench } from './helpers.mjs';

function token() {
  if (process.env.OVF_E2E_DATA_TOKEN) return process.env.OVF_E2E_DATA_TOKEN;
  const secret = process.env.OVF_AUTH_SECRET;
  if (!secret) return process.env.OVF_E2E_TOKEN || '';
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ iss: 'openviet-framework', aud: 'ovf-api', sub: 'data_admin',
    tenant_id: '55555555-5555-4555-8555-555555555555', roles: ['admin'],
    iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+3600 })).toString('base64url');
  const value = header + '.' + body;
  return value + '.' + createHmac('sha256', secret).update(value).digest('base64url');
}
const TOKEN = token();
const headers = { Authorization: 'Bearer ' + TOKEN };
test('large import automatically uses durable operations and streams a complete export', async ({ page, request }) => {
  test.setTimeout(600_000);
  test.skip(!TOKEN, 'Requires an isolated development QA identity');
  const limits = await request.get('/api/data-operations/limits', { headers });
  expect(limits.ok()).toBeTruthy();
  expect((await limits.json()).worker_enabled, 'QA server must enable OVF_OUTBOX_WORKER=1').toBe(true);
  const tag = 'QA-BULK-' + Date.now().toString(36);
  await page.addInitScript(() => {
    window.transferEvidence = { used: false, bytes: 0, chunks: 0, closed: false };
    window.showSaveFilePicker = async () => ({
      createWritable: async () => {
        window.transferEvidence = { used: true, bytes: 0, chunks: 0, closed: false };
        return new WritableStream({
          write(chunk) { window.transferEvidence.bytes += chunk.byteLength; window.transferEvidence.chunks += 1; },
          close() { window.transferEvidence.closed = true; },
        });
      },
    });
  });
  await loginToWorkbench(page, TOKEN);
  await page.keyboard.press('Control+k');
  const palette = page.locator('dialog.command-dialog:not(.session-dialog)');
  await palette.locator('input').fill('Ghi chú');
  await palette.getByRole('option').filter({ hasText: 'Ghi chú' }).first().click();
  await page.getByRole('button',{name:'Thao tác khác',exact:true}).click();
  await page.getByRole('button',{name:'Nhập CSV / XLSX',exact:true}).click();
  const payload = 'title,content\n' + Array.from({ length: 6001 }, (_, i) => tag + '-' + i + ',' + 'x'.repeat(1024)).join('\n') + '\n,missing mandatory title';
  expect(Buffer.byteLength(payload)).toBeGreaterThan(5 * 1024 * 1024);
  await page.locator('.wb-import-panel input[type=file]').setInputFiles({ name: tag + '.csv', mimeType: 'text/csv', buffer: Buffer.from(payload) });
  const panel = page.locator('.wb-data-operations');
  await expect(panel.getByRole('heading', { name: 'Tác vụ dữ liệu', exact: true })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Ánh xạ cột', exact: true })).toBeVisible({ timeout: 30_000 });
  await panel.getByRole('button', { name: 'Kiểm tra 20 dòng mẫu', exact: true }).click();
  await expect(panel.getByText('20 dòng mẫu hợp lệ; 0 dòng có lỗi.', { exact: true })).toBeVisible();
  const started = page.waitForResponse(response => response.url().includes('/api/data-operations/') && response.url().endsWith('/start') && response.request().method() === 'POST');
  await panel.getByRole('button', { name: 'Bắt đầu nhập dữ liệu', exact: true }).click();
  const imported = await (await started).json();
  await expect.poll(async () => {
    const response = await request.get('/api/data-operations/' + imported.id, { headers });
    const value = await response.json();
    expect(value.status, value.error ?? '').not.toMatch(/failed|paused/);
    return value.status;
  }, { timeout: 360_000, intervals: [1000, 2000, 4000] }).toBe('completed_with_errors');
  const documents = await request.get('/api/docs/demo/Note?q=' + encodeURIComponent(tag), { headers });
  expect((await documents.json()).total).toBe(6001);
  await expect(panel.getByRole('button', { name: 'Tải toàn bộ kết quả CSV', exact: true })).toBeVisible({ timeout: 10_000 });
  const attention = panel.getByRole('checkbox', { name: /Chỉ xem tác vụ cần xử lý/ });
  await attention.check();
  await expect(panel.getByRole('row').filter({ hasText: tag + '.csv' }).getByText('Hoàn tất, có dòng lỗi')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Tải danh sách lỗi', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Tác vụ mới', exact: true }).click();
  await panel.getByLabel('Loại tác vụ').selectOption('export');
  await panel.getByLabel('Loại bản ghi').selectOption('demo::Note');
  const exportStarted = page.waitForResponse(response => response.url().includes('/api/data-operations/') && response.url().endsWith('/start') && response.request().method() === 'POST');
  await panel.getByRole('button', { name: 'Tạo tác vụ chạy nền', exact: true }).click();
  const exported = await (await exportStarted).json();
  await expect.poll(async () => (await (await request.get('/api/data-operations/' + exported.id, { headers })).json()).status,
    { timeout: 180_000, intervals: [1000, 2000] }).toBe('completed');
  const status = await (await request.get('/api/data-operations/' + exported.id, { headers })).json();
  expect(status.progress.result_rows).toBeGreaterThanOrEqual(6001);
  await expect(panel.getByRole('button', { name: 'Tải toàn bộ kết quả CSV', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Tải toàn bộ kết quả CSV', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.transferEvidence.closed), { timeout: 60_000 }).toBe(true);
  const evidence = await page.evaluate(() => window.transferEvidence);
  expect(evidence.used).toBe(true);
  expect(evidence.chunks).toBeGreaterThan(1);
  expect(evidence.bytes).toBe(status.progress.result_bytes);
  await expect(panel.getByRole('row').filter({ hasText: 'demo · Note' })).toHaveCount(0);
  for (const id of [imported.id, exported.id]) {
    const response = await request.delete('/api/data-operations/' + id, { headers });
    expect(response.status()).toBe(204);
  }
});
