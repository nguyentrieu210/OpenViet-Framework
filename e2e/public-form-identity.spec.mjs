import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('a published login-required form returns to the same form after authentication', async ({ page, request }) => {
  const token = process.env.OVF_E2E_TOKEN;
  test.skip(!token, 'Requires the isolated development identity fixture');
  const { tenant_id: tenant } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  const suffix = randomUUID().replaceAll('-', '');
  const doctype = 'QAAuthenticatedForm' + suffix;
  const slug = 'qa-login-' + suffix;
  const formPath = '/forms/' + tenant + '/' + slug;
  const apiFormPath = '/api/public/' + tenant + '/forms/' + slug;
  const headers = { Authorization: 'Bearer ' + token };

  const schema = await request.post('/api/custom-doctypes', {
    headers,
    data: { name: doctype, label: 'QA authenticated form', version: 1, fields: [{ name: 'title', label: 'Tên hồ sơ QA', field_type: 'text', required: true }] },
  });
  await expect(schema).toBeOK();
  const publication = await request.put('/api/site-content/form/' + slug, {
    headers,
    data: { expected_version: null, publish: true, payload: { title: 'Biểu mẫu dành cho thành viên', app: 'custom', doctype, fields: ['title'], allow_anonymous: false } },
  });
  await expect(publication).toBeOK();
  expect((await request.get(apiFormPath)).status()).toBe(401);

  await page.goto(formPath + '-missing');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Đăng nhập để điền biểu mẫu', exact: true })).toHaveCount(0);

  await page.goto(formPath + '?extra=discarded#section');
  await expect(page.getByLabel('Tên hồ sơ QA *', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Đăng nhập để điền biểu mẫu', exact: true }).click();
  expect(new URL(page.url()).searchParams.get('next')).toBe(formPath);
  await page.getByText('Đăng nhập phát triển', { exact: true }).click();
  await page.getByLabel('Mã truy cập phát triển', { exact: true }).fill(token);
  await page.getByRole('button', { name: 'Xác minh và đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(formPath);
  await expect(page.getByRole('heading', { name: 'Biểu mẫu dành cho thành viên', exact: true })).toBeVisible();
  await expect(page.getByLabel('Tên hồ sơ QA *', { exact: true })).toBeVisible();
});

test('the login return keeps only a well-formed inbox record and approved route', async ({ page }) => {
  const record = randomUUID();
  await page.goto(`/app?app=custom&doctype=QA_Inbox&record=${record}&extra=discarded`);
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get('next')).toBe(`/app?app=custom&doctype=QA_Inbox&record=${record}`);

  await page.goto('/app?app=custom&doctype=QA_Inbox&record=invalid');
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get('next')).toBe('/app?app=custom');
});
