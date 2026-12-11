import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { isolatedQaAdmin, loginToWorkbench } from './helpers.mjs';

test('Website Builder fixes server values and public form reacts to field conditions', async ({ page, request, browser }) => {
  const { token, tenant } = isolatedQaAdmin('conditional-form-admin');
  test.skip(!token, 'Requires a disposable tenant');
  const suffix = randomUUID().slice(0, 8);
  const slug = 'qa-conditional-' + suffix;
  const name = 'QAConditional' + suffix;
  const headers = { Authorization: 'Bearer ' + token };
  const fieldCondition = { field: 'channel', op: 'eq', value: 'email' };
  const created = await request.post('/api/custom-doctypes', { headers, data: {
    name, label: name, version: 1, fields: [
      { name: 'channel', label: 'Kênh liên hệ', field_type: 'select', options: ['phone', 'email'], required: true },
      { name: 'email', label: 'Email có điều kiện', field_type: 'email', visible_when: [fieldCondition], required_when: [fieldCondition] },
      { name: 'source', label: 'Kênh nhận', field_type: 'text', required: true },
    ],
  } });
  expect(created.ok()).toBeTruthy();
  await loginToWorkbench(page, token);
  await page.goto('/website');
  await page.getByRole('tab', { name: 'Web Form', exact: true }).click();
  await page.getByLabel('Đường dẫn / mã').fill(slug);
  await page.getByLabel('Tiêu đề', { exact: true }).fill('QA form ' + suffix);
  await page.getByLabel('Loại dữ liệu', { exact: true }).selectOption('custom/' + name);
  await page.getByRole('checkbox', { name: /Kênh liên hệ/ }).check();
  await page.getByRole('checkbox', { name: 'Email có điều kiện', exact: true }).check();
  await page.getByLabel(/Giá trị cố định/).fill('{"source":"qa-website"}');
  await page.getByRole('checkbox', { name: 'Cho phép gửi khi chưa đăng nhập' }).check();
  await page.getByRole('button', { name: 'Xuất bản', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã xuất bản.' })).toBeVisible();

  const anonymous = await browser.newPage({ baseURL: process.env.OVF_E2E_BASE_URL || 'http://127.0.0.1:4173' });
  await anonymous.goto('/forms/' + tenant + '/' + slug);
  const email = anonymous.getByLabel(/Email có điều kiện/);
  const channel = anonymous.getByLabel(/Kênh liên hệ/);
  await expect(email).toHaveCount(0);
  await channel.selectOption('email');
  await expect(email).toHaveAttribute('required', '');
  await email.fill('survey@example.org');
  await channel.selectOption('phone');
  await expect(email).toHaveCount(0);
  await anonymous.getByRole('button', { name: 'Gửi thông tin', exact: true }).click();
  await expect(anonymous.getByRole('status').filter({ hasText: 'Đã tiếp nhận thông tin.' })).toBeVisible();
  await anonymous.close();
  const rows = await (await request.get('/api/docs/custom/' + name, { headers })).json();
  expect(rows.items[0].data).toMatchObject({ channel: 'phone', source: 'qa-website' });
  expect(rows.items[0].data.email).toBeUndefined();
});
