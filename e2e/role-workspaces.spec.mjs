import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { loginToWorkbench } from './helpers.mjs';

test('a published role workspace opens ordered shortcuts without replacing an unsaved Workbench tab', async ({ page, request }) => {
  const token = process.env.OVF_E2E_TOKEN;
  test.skip(!token, 'Requires the isolated development identity fixture');
  const suffix = randomUUID().replaceAll('-', '');
  const cases = 'QAWorkspaceCases' + suffix;
  const notes = 'QAWorkspaceNotes' + suffix;
  for (const [name, label] of [[cases, 'Hồ sơ QA'], [notes, 'Ghi chú QA']]) {
    const response = await request.post('/api/custom-doctypes', {
      headers: { Authorization: 'Bearer ' + token },
      data: { name, label, version: 1, fields: [{ name: 'title', label: 'Tiêu đề bản nháp QA', field_type: 'text' }] },
    });
    await expect(response).toBeOK();
  }

  await loginToWorkbench(page, token);
  await page.goto('/website');
  await page.getByRole('tab', { name: 'Không gian theo vai trò', exact: true }).click();
  await page.getByLabel('Đường dẫn / mã', { exact: true }).fill('desk-' + suffix);
  await page.getByLabel('Tiêu đề', { exact: true }).fill('Bàn hỗ trợ QA');
  await page.getByRole('checkbox', { name: 'admin', exact: true }).check();
  const picker = page.getByRole('combobox', { name: 'Thêm lối tắt đến loại dữ liệu' });
  await picker.selectOption('custom/' + cases);
  await picker.selectOption('custom/' + notes);
  await page.getByRole('button', { name: 'Đưa lên Ghi chú QA', exact: true }).click();
  await page.getByRole('button', { name: 'Xuất bản', exact: true }).click();
  await expect(page.locator('.ovf-site-success')).toHaveText('Đã xuất bản.');
  await page.getByRole('link', { name: 'Về ứng dụng', exact: true }).click();

  const workspace = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Bàn hỗ trợ QA', exact: true }) });
  await expect(workspace.getByRole('link')).toHaveText(['Ghi chú QA', 'Hồ sơ QA']);
  await workspace.getByRole('link', { name: 'Ghi chú QA', exact: true }).click();
  await expect(page).toHaveURL('/app?app=custom&doctype=' + notes);
  await expect(page.locator('.wb-data-grid:visible')).toHaveCount(1);
  await page.getByRole('button', { name: '+ Tạo mới', exact: true }).first().click();
  await page.locator('input[name=title]:visible').fill('Unsaved shared workspace fixture');

  await page.keyboard.press('Escape');
  const launcher = page.getByRole('button', { name: 'Ứng dụng của tôi', exact: true });
  await launcher.click();
  await workspace.getByRole('link', { name: 'Hồ sơ QA', exact: true }).click();
  await expect(page).toHaveURL('/app?app=custom&doctype=' + cases);
  await expect(page.locator('.wb-data-grid:visible')).toHaveCount(1);
  await launcher.click();
  await workspace.getByRole('link', { name: 'Ghi chú QA', exact: true }).click();
  await expect(page).toHaveURL('/app?app=custom&doctype=' + notes);
  await page.getByRole('button', { name: '+ Tạo mới', exact: true }).first().click();
  await expect(page.locator('input[name=title]:visible')).toHaveValue('Unsaved shared workspace fixture');
});
