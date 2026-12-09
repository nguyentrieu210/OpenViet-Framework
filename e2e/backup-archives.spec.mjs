import { expect, test } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { loginToWorkbench } from './helpers.mjs';
import { waitForQaOutboxIdle } from '../scripts/outbox-quiescence.mjs';

function qaToken() {
  const secret = process.env.OVF_AUTH_SECRET;
  if (!secret) return '';
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ iss: 'openviet-framework', aud: 'ovf-api', sub: 'archive_admin', tenant_id: '66666666-6666-4666-8666-666666666666', roles: ['admin'], iat: now, exp: now + 3600 })).toString('base64url');
  const value = header + '.' + body;
  return value + '.' + createHmac('sha256', secret).update(value).digest('base64url');
}
const TOKEN = qaToken();
const headers = { Authorization: 'Bearer ' + TOKEN };

test('complete archive streams to a file, uploads and verifies it, then restores idempotently', async ({ page, request, baseURL }) => {
  test.setTimeout(120_000);
  test.skip(!TOKEN, 'Requires an isolated development QA signing secret');
  const label = 'Archive roundtrip ' + Date.now().toString(36);
  await page.addInitScript(() => {
    window.archiveTransfer = { chunks: [], closed: false };
    window.showSaveFilePicker = async () => ({ createWritable: async () => new WritableStream({
      write(chunk) { window.archiveTransfer.chunks.push(Array.from(chunk)); },
      close() { window.archiveTransfer.closed = true; },
    }) });
  });
  await loginToWorkbench(page, TOKEN);
  const created = await request.post('/api/docs/demo/Note', { headers, data: { data: { title: label, content: 'Tài liệu tiếng Việt để kiểm tra sao lưu.' } } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await waitForQaOutboxIdle(baseURL, TOKEN);
  await page.goto('/admin');
  await page.locator('#workbench-nav').getByRole('button', { name: /Quản trị nền tảng/ }).click();
  await page.getByRole('tab', { name: /Sao lưu & Khôi phục/ }).click();
  const panel = page.locator('.backup-archives');
  await panel.getByLabel('Tên bản sao lưu nền', { exact: true }).fill(label);
  const creation = page.waitForResponse(response => new URL(response.url()).pathname === '/api/backup-archives' && response.request().method() === 'POST');
  await panel.getByRole('button', { name: 'Tạo bản sao lưu nền', exact: true }).click();
  const archive = await (await creation).json();
  const row = panel.getByRole('row').filter({ has: page.getByRole('cell', { name: label, exact: true }) });
  await expect(row.getByText('Sẵn sàng', { exact: true })).toBeVisible({ timeout: 30_000 });
  await row.getByRole('button', { name: 'Tải tệp', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.archiveTransfer.closed), { timeout: 30_000 }).toBe(true);
  const chunks = await page.evaluate(() => window.archiveTransfer.chunks);
  const bytes = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)));
  const lines = bytes.toString('utf8').trim().split('\n').map(line => JSON.parse(line));
  expect(lines[0].type).toBe('manifest');
  expect(lines[0].manifest.format).toBe('ovf-tenant-archive/3');
  expect(lines.at(-1).type).toBe('end');
  expect(lines.at(-1).chain_sha256).toBe(lines[0].manifest.chain_sha256);
  expect(lines.filter(line => line.type === 'chunk')).toHaveLength(lines[0].manifest.chunk_count);
  const importedLabel = label + ' imported';
  const importing = page.waitForResponse(response => new URL(response.url()).pathname === '/api/backup-archives' && response.request().method() === 'POST');
  await panel.getByLabel('Nhập tệp sao lưu lớn', { exact: true }).setInputFiles({ name: importedLabel + '.ovfb', mimeType: 'application/x-ndjson', buffer: bytes });
  const imported = await (await importing).json();
  const importedRow = panel.getByRole('row').filter({ has: page.getByRole('cell', { name: importedLabel, exact: true }) });
  await expect(importedRow.getByText('Sẵn sàng', { exact: true })).toBeVisible({ timeout: 30_000 });
  page.on('dialog', dialog => dialog.accept());
  await importedRow.getByRole('button', { name: 'Khôi phục', exact: true }).click();
  await expect(importedRow.getByText('Đã khôi phục', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await (await request.get('/api/backup-archives/' + imported.id, { headers })).json()).status).toBe('restored');
  for (const id of [archive.id, imported.id]) {
    const response = await request.delete('/api/backup-archives/' + id, { headers });
    expect(response.status()).toBe(204);
  }
});
