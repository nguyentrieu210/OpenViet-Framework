import { expect, test } from '@playwright/test';

const ADMIN_TOKEN = process.env.OVF_E2E_TOKEN || '';

test.describe('OpenViet-Framework Workbench E2E', () => {
  test('boots metadata, authenticates via SessionDialog, runs CRUD and opens admin panels', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByText('OpenVietFramework Workbench').first()).toBeVisible();
    await expect(page.locator('#workbench-nav').getByRole('button', { name: /Danh mục/ })).toBeVisible();

    // 1. Authenticate using the minted dev JWT in SessionDialog
    test.skip(!ADMIN_TOKEN, 'OVF_E2E_TOKEN must be provided by CI or caller');
    await page.locator('.session-pill').click();
    const dialog = page.locator('dialog.session-dialog');
    await expect(dialog).toBeVisible();
    await dialog.locator('textarea').fill(ADMIN_TOKEN);
    await dialog.getByRole('button', { name: 'Xác minh & Áp dụng' }).click();
    await expect(dialog.getByText('alice', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Đóng (Esc)' }).click();
    await expect(page.locator('.session-pill')).toContainText('alice (admin)');

    // 2. Open Command Palette with Ctrl+K and navigate to Danh mục (Category)
    await page.keyboard.press('Control+k');
    const palette = page.locator('dialog.command-dialog:not(.session-dialog)');
    await expect(palette).toBeVisible();
    await palette.locator('input').fill('Danh mục');
    await palette.getByRole('option', { name: /Danh mục/ }).first().click();

    // 3. Create a real Category record and verify it appears in the List tab
    await page.getByRole('button', { name: '+ Tạo mới' }).first().click();
    await page.locator('input[name="category_code"]').fill('E2E01');
    await page.locator('input[name="category_name"]').fill('Playwright Category');
    await page.getByRole('button', { name: 'Lưu bản nháp' }).click();

    await expect(page.getByText('Đã tạo chứng từ mới')).toBeVisible();
    await page.getByText(/Danh sách \(1\)/).first().click();
    await expect(page.getByRole('cell', { name: 'E2E01', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Playwright Category', exact: true })).toBeVisible();

    // Studio tools are deliberately separate from business navigation.
    await page.getByRole('button', { name: 'Developer Studio', exact: true }).click();
    // 4. Open DocType Builder & RBAC Permissions panels
    await page.locator('#workbench-nav').getByRole('button', { name: /DocType Builder/ }).click();
    await expect(page.getByRole('heading', { name: /DocType Builder/ }).first()).toBeVisible();

    await page.locator('#workbench-nav').getByRole('button', { name: /Phân quyền RBAC/ }).click();
    await expect(page.getByRole('heading', { name: /Phân quyền DocType/ }).first()).toBeVisible();

    // 5. Open v1.1.0 Platform Panels: Report Builder, Workflow Designer, Notifications & Jobs, Plugin Manager
    await page.locator('#workbench-nav').getByRole('button', { name: /Báo cáo & Dashboard/ }).click();
    await expect(page.getByRole('heading', { name: /Report & Dashboard Builder/ }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Chạy báo cáo' }).click();
    await expect(page.getByText('Tổng bản ghi: 1')).toBeVisible();

    await page.locator('#workbench-nav').getByRole('button', { name: /Workflow Designer/ }).click();
    await expect(page.getByRole('heading', { name: /Visual Workflow Designer/ }).first()).toBeVisible();

    await page.locator('#workbench-nav').getByRole('button', { name: /Thông báo & Jobs/ }).click();
    await expect(page.getByRole('heading', { name: /Notification Center/ }).first()).toBeVisible();

    await page.locator('#workbench-nav').getByRole('button', { name: /Plugin Manager/ }).click();
    await expect(page.getByRole('heading', { name: /Wasmtime Plugin Manager/ }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Chạy hook validate' }).click();
    await expect(page.getByText(/sample-audit-tagger invoked/)).toBeVisible();

    // 6. Open v1.2.0 Platform Admin Panel: Identity Users, App Installer/Upgrade, Backup & Restore
    await page.locator('#workbench-nav').getByRole('button', { name: /Quản trị nền tảng/ }).click();
    await expect(page.getByRole('heading', { name: /Quản trị nền tảng/ }).first()).toBeVisible();
    await page.getByLabel('User ID').fill('e2e_user');
    await page.getByLabel('Họ và tên').fill('E2E Tester');
    await page.getByRole('button', { name: 'Lưu người dùng' }).click();
    await expect(page.getByText(/Đã lưu người dùng e2e_user/)).toBeVisible();

    await page.getByText(/Ứng dụng & Nâng cấp/).first().click();
    await page.getByRole('button', { name: 'Cài đặt ứng dụng' }).first().click();
    await expect(page.getByText(/Đã cài đặt\/đồng bộ ứng dụng demo/)).toBeVisible();

    await page.getByText(/Sao lưu & Khôi phục/).first().click();
    await page.getByLabel('Nhãn bản sao lưu').fill('E2E Snapshot');
    await page.getByRole('button', { name: 'Tạo bản sao lưu' }).click();
    await expect(page.getByText(/Đã tạo bản sao lưu "E2E Snapshot"/)).toBeVisible();
    await page.getByRole('button', { name: 'Khôi phục' }).first().click();
    await expect(page.getByText(/Khôi phục thành công/)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
