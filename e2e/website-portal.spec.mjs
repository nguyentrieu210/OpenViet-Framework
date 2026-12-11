import { expect, test } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { loginToWorkbench } from './helpers.mjs';

function mintQaToken(tenant, user, role) {
  const secret = process.env.OVF_AUTH_SECRET;
  if (!secret) return '';
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ iss: 'openviet-framework', aud: 'ovf-api', sub: user,
    tenant_id: tenant, roles: [role], iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+3600 })).toString('base64url');
  const value = header + '.' + body;
  return value + '.' + createHmac('sha256', secret).update(value).digest('base64url');
}
const TOKEN = process.env.OVF_E2E_WEBSITE_TOKEN || mintQaToken('44444444-4444-4444-8444-444444444444', 'website_admin', 'admin') || process.env.OVF_E2E_TOKEN || '';
const claims = TOKEN ? JSON.parse(Buffer.from(TOKEN.split('.')[1], 'base64url').toString()) : {};
const tenant = claims.tenant_id;
const suffix = Date.now().toString(36);
const slug = 'qa-site-' + suffix;
const formSlug = 'qa-contact-' + suffix;
const leadType = 'QAPortal' + suffix;
test.use({ actionTimeout: 15000 });

function portalToken() {
  const supplied = process.env.OVF_E2E_WEBSITE_PORTAL_TOKEN || process.env.OVF_E2E_PORTAL_TOKEN;
  if (supplied && JSON.parse(Buffer.from(supplied.split('.')[1], 'base64url').toString()).tenant_id === tenant) return supplied;
  return mintQaToken(tenant, 'qa_portal', 'editor');
}
async function api(request, method, path, data, token = TOKEN) {
  const response = await request.fetch(path, {
    method, headers: token ? { Authorization: 'Bearer ' + token } : {},
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), method + ' ' + path + ': ' + response.status() + ' ' + await response.text()).toBeTruthy();
  return response.json();
}

test.describe('Published website and customer portal', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 });
  test.beforeAll(async ({ request }) => {
    test.skip(!TOKEN, 'Requires a disposable authenticated QA tenant');
    await api(request, 'POST', '/api/custom-doctypes', {
      name: leadType, label: leadType, version: 1, is_submittable: false, fields: [
        { name: 'name', label: 'Họ tên', field_type: 'text', required: true },
        { name: 'email', label: 'Email', field_type: 'email' },
        { name: 'private_note', label: 'Internal note', field_type: 'text' },
      ],
    });
  });

  test('draft, publication, safe rendering, public form and withdrawal', async ({ page, request, browser }) => {
    await loginToWorkbench(page, TOKEN);
    await page.goto('/website');
    await expect(page.getByRole('heading', { name: 'Website & Portal', exact: true })).toBeVisible();
    await page.getByLabel('Đường dẫn / mã', { exact: true }).fill(slug);
    await page.getByLabel('Tiêu đề', { exact: true }).fill('Website QA ' + suffix);
    const literal = '<img src=x onerror="window.untrustedMarkup=true">';
    await page.getByLabel('Nội dung khối 1', { exact: true }).fill('Xin chào OpenViet');
    await page.getByLabel('Nội dung khối 2', { exact: true }).fill(literal);
    await page.getByRole('button', { name: 'Lưu bản nháp', exact: true }).click();
    await expect(page.locator('.ovf-site-success[role=status]')).toContainText('Đã lưu bản nháp');
    expect((await request.get('/api/public/' + tenant + '/pages/' + slug)).status()).toBe(404);
    await page.getByRole('button', { name: 'Xuất bản', exact: true }).click();
    await expect(page.locator('.ovf-site-success[role=status]')).toContainText('Đã xuất bản');

    const publicPage = await browser.newPage({ baseURL: process.env.OVF_E2E_BASE_URL || 'http://127.0.0.1:4173' });
    await publicPage.goto('/site/' + tenant + '/' + slug);
    await expect(publicPage.getByRole('heading', { name: 'Website QA ' + suffix, exact: true })).toBeVisible();
    await expect(publicPage.getByText(literal, { exact: true })).toBeVisible();
    expect(await publicPage.evaluate(() => window.untrustedMarkup)).toBeUndefined();

    await page.getByLabel('Tiêu đề', { exact: true }).fill('Private revised title ' + suffix);
    await page.getByRole('button', { name: 'Lưu bản nháp', exact: true }).click();
    await expect(page.locator('.ovf-site-success[role=status]')).toContainText('Đã lưu bản nháp');
    expect((await api(request, 'GET', '/api/public/' + tenant + '/pages/' + slug, undefined, '')) .payload.title).toBe('Website QA ' + suffix);

    await page.getByRole('tab', { name: 'Web Form', exact: true }).click();
    await page.getByLabel('Đường dẫn / mã', { exact: true }).fill(formSlug);
    await page.getByLabel('Tiêu đề', { exact: true }).fill('Liên hệ QA ' + suffix);
    await page.getByRole('combobox', { name: 'Loại dữ liệu', exact: true }).selectOption('custom/' + leadType);
    await page.getByLabel('Họ tên *', { exact: true }).check();
    await page.getByLabel('Email', { exact: true }).check();
    await page.getByLabel('Cho phép gửi khi chưa đăng nhập', { exact: true }).check();
    await page.getByRole('button', { name: 'Xuất bản', exact: true }).click();
    await expect(page.locator('.ovf-site-success[role=status]')).toContainText('Đã xuất bản');

    await publicPage.goto('/forms/' + tenant + '/' + formSlug);
    await expect(publicPage.getByRole('heading', { name: 'Liên hệ QA ' + suffix, exact: true })).toBeVisible();
    await publicPage.getByLabel('Họ tên *', { exact: true }).fill('Khách công khai');
    await publicPage.getByLabel('Email', { exact: true }).fill('visitor@example.invalid');
    await publicPage.getByRole('button', { name: 'Gửi thông tin', exact: true }).click();
    await expect(publicPage.locator('.ovf-site-success[role=status]')).toContainText('Đã tiếp nhận thông tin');
    const records = await api(request, 'GET', '/api/docs/custom/' + leadType + '?q=' + encodeURIComponent('Khách công khai'));
    expect(records.total).toBe(1);
    const rejected = await request.post('/api/public/' + tenant + '/forms/' + formSlug, {
      data: { submission_id: randomUUID(), data: { name: 'Intruder', private_note: 'injected' } },
    });
    expect(rejected.status()).toBe(403);

    await page.getByRole('tab', { name: 'Trang website', exact: true }).click();
    await page.locator('.ovf-site-content-list button').filter({ hasText: 'Private revised title ' + suffix }).click();
    await page.getByRole('button', { name: 'Ngừng xuất bản', exact: true }).click();
    await expect(page.locator('.ovf-site-success[role=status]')).toContainText('Đã ngừng xuất bản');
    await publicPage.goto('/site/' + tenant + '/' + slug);
    await expect(publicPage.getByRole('alert')).toBeVisible();
    await publicPage.close();
  });

  test('website member sees only owned rows, masked fields and no Workbench', async ({ page, request }) => {
    const token = portalToken();
    test.skip(!token, 'Requires OVF_E2E_PORTAL_TOKEN or the development signing secret');
    await api(request, 'PUT', '/api/admin/users', {
      user_id: 'qa_portal', display_name: 'QA Customer', roles: ['editor'], status: 'active', user_type: 'website',
    });
    await api(request, 'PUT', '/api/permissions', {
      app: 'custom', doctype: leadType, role: 'editor', allow_read: true, allow_create: true,
      allow_update: false, allow_submit: false, allow_cancel: false, owner_only: true,
      hidden_fields: ['private_note'], readonly_fields: [],
    });
    // A second permitted collection must not overwrite the user's first selection.
    const emptyType = 'QAPortalEmpty' + suffix;
    await api(request, 'POST', '/api/custom-doctypes', {
      name: emptyType, label: emptyType, version: 1, fields: [{ name: 'name', label: 'Name', field_type: 'text' }],
    });
    await api(request, 'PUT', '/api/permissions', {
      app: 'custom', doctype: emptyType, role: 'editor', allow_read: true, allow_create: false,
      allow_update: false, allow_submit: false, allow_cancel: false, owner_only: true,
      hidden_fields: [], readonly_fields: [],
    });
    await api(request, 'PUT', '/api/site-content/portal/qa-first-' + suffix, {
      expected_version: null, publish: true,
      payload: { title: 'Empty collection ' + suffix, app: 'custom', doctype: emptyType },
    });
    const own = await api(request, 'POST', '/api/docs/custom/' + leadType, { data: { name: 'Của tôi ' + suffix } }, token);
    await api(request, 'POST', '/api/docs/custom/' + leadType, { data: { name: 'Người khác ' + suffix, private_note: 'NEVER_VISIBLE' } });
    await api(request, 'PUT', '/api/site-content/portal/qa-portal-' + suffix, {
      expected_version: null, publish: true,
      payload: { title: 'Hồ sơ của tôi ' + suffix, app: 'custom', doctype: leadType },
    });
    const me = await api(request, 'GET', '/api/auth/me', undefined, token);
    expect(me.can_access_workbench).toBe(false);
    expect(me.user_type).toBe('website');
    const list = await api(request, 'GET', '/api/docs/custom/' + leadType, undefined, token);
    expect(list.total).toBe(1);
    expect(list.items[0].id).toBe(own.id);
    expect(list.items[0].data.private_note).toBeUndefined();
    await page.goto('/login?next=%2Fapp');
    await page.getByText('Đăng nhập phát triển', { exact: true }).click();
    await page.getByLabel('Mã truy cập phát triển', { exact: true }).fill(token);
    await page.getByRole('button', { name: 'Xác minh và đăng nhập', exact: true }).click();
    await expect(page).toHaveURL(/\/portal$/);
    await expect(page.locator('.ovf-workbench')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Danh mục', exact: true }).selectOption('qa-portal-' + suffix);
    await expect(page.getByRole('combobox', { name: 'Danh mục', exact: true })).toHaveValue('qa-portal-' + suffix);
    await expect(page.getByText('Của tôi ' + suffix, { exact: true })).toBeVisible();
    await expect(page.getByText('Người khác ' + suffix, { exact: true })).toHaveCount(0);
    await expect(page.getByText('NEVER_VISIBLE', { exact: true })).toHaveCount(0);
    await page.goto('/studio');
    await expect(page).toHaveURL(/\/portal$/);
    await page.goto('/website');
    await expect(page.getByRole('heading', { name: 'Bạn chưa có quyền quản trị', exact: true })).toBeVisible();
  });

  test('assignment opens the authorized record and disappears after read access changes', async ({ page, request }) => {
    const userId = 'qa_inbox_' + suffix;
    const token = mintQaToken(tenant, userId, 'viewer');
    test.skip(!token, 'Requires the development signing secret');
    await api(request, 'PUT', '/api/admin/users', {
      user_id: userId, display_name: 'Hộp việc QA', roles: ['viewer'], status: 'active', user_type: 'system',
    });
    const permission = {
      app: 'custom', doctype: leadType, role: 'viewer', allow_read: true, allow_create: false,
      allow_update: false, allow_submit: false, allow_cancel: false, owner_only: false,
      hidden_fields: [], readonly_fields: [],
    };
    await api(request, 'PUT', '/api/permissions', permission);
    const record = await api(request, 'POST', '/api/docs/custom/' + leadType, { data: { name: 'Hồ sơ cần xem ' + suffix } });
    const path = '/api/docs/custom/' + leadType + '/' + record.id;
    const body = 'Kiểm tra hồ sơ ' + suffix;
    await api(request, 'POST', path + '/activity', { kind: 'assignment', assignee_user_id: userId, body });
    await loginToWorkbench(page, token);
    await page.goto('/portal');
    const inbox = page.getByRole('region', { name: 'Hộp việc', exact: true });
    await expect(inbox.getByText(body, { exact: true })).toBeVisible();
    const [read] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === path && response.request().method() === 'GET'),
      inbox.getByRole('link', { name: 'Mở hồ sơ', exact: true }).click(),
    ]);
    expect(read.ok()).toBeTruthy();
    expect(new URL(page.url()).searchParams.get('record')).toBe(record.id);
    await api(request, 'PUT', '/api/permissions', { ...permission, owner_only: true });
    await page.goto('/portal');
    await expect(inbox.getByText('Chưa có việc được giao gần đây.')).toBeVisible();
    await expect(inbox.getByText(body, { exact: true })).toHaveCount(0);
  });
});
