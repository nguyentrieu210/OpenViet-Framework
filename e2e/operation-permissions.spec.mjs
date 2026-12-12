import { expect, test } from '@playwright/test';
import { isolatedQaAdmin, loginToWorkbench } from './helpers.mjs';

test('the permission editor keeps independent operation overrides and inherited values', async ({ page, request }) => {
  const { token } = isolatedQaAdmin('operation-permissions');
  test.skip(!token, 'Requires the disposable GitHub development instance');
  const headers = { Authorization: 'Bearer ' + token };
  const response = await request.put('/api/permissions', {
    headers,
    data: {
      app: 'demo', doctype: 'Category', role: 'viewer', allow_read: true, allow_create: false,
      allow_update: false, allow_submit: false, allow_cancel: false, owner_only: true,
      operation_permissions: { print: false },
    },
  });
  await expect(response).toBeOK();

  await loginToWorkbench(page, token);
  await page.goto('/studio');
  await page.locator('#workbench-nav').getByRole('button', { name: /Phân quyền RBAC/ }).click();
  const panel = page.locator('.panel').filter({ has: page.getByRole('heading', { name: /Phân quyền DocType/ }) });
  const editor = panel.getByRole('group', { name: 'Thêm / Cập nhật luật phân quyền', exact: true });
  await editor.getByLabel('DocType', { exact: true }).selectOption('demo.Category');
  await expect(editor.getByRole('combobox', { name: 'Print', exact: true })).toHaveValue('false');
  await expect(editor.getByRole('combobox', { name: 'Import', exact: true })).toHaveValue('inherit');
  await editor.getByRole('combobox', { name: 'Export', exact: true }).selectOption('true');
  await editor.getByRole('combobox', { name: 'Amend', exact: true }).selectOption('false');
  await editor.getByRole('combobox', { name: 'Share', exact: true }).selectOption('true');
  const saved = page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname === '/api/permissions');
  await panel.getByRole('button', { name: 'Lưu luật phân quyền', exact: true }).click();
  expect((await saved).ok()).toBe(true);

  const permission = (await (await request.get('/api/permissions', { headers })).json()).find(
    rule => rule.app === 'demo' && rule.doctype === 'Category' && rule.role === 'viewer',
  );
  expect(permission.operation_permissions).toEqual({ print: false, export: true, amend: false, share: true });
  expect(permission.owner_only).toBe(true);
  expect(permission.allow_read).toBe(true);
  await panel.getByText('Cơ cấu tổ chức và phạm vi phòng ban', { exact: true }).click();
  await panel.getByLabel('Mã đơn vị', { exact: true }).fill('finance');
  await panel.getByLabel('Tên đơn vị', { exact: true }).fill('Tài chính');
  await panel.getByRole('button', { name: 'Thêm đơn vị', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Tài chính · finance' })).toBeVisible();
  const structure = await (await request.get('/api/organization/structure', { headers })).json();
  expect(structure.units[0]).toMatchObject({ code: 'finance', kind: 'department' });
});
