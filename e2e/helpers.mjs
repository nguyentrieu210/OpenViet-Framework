import { expect } from '@playwright/test';

/** Real development identity entry; the API verifies the caller's minted token. */
export async function loginToWorkbench(page, token) {
  await page.goto('/login?next=%2Fapp');
  await page.getByText('Đăng nhập phát triển', { exact: true }).click();
  await page.getByLabel('Mã truy cập phát triển', { exact: true }).fill(token);
  await page.getByRole('button', { name: 'Xác minh và đăng nhập', exact: true }).click();
  await expect(page.locator('.ovf-workbench')).toBeVisible();
  await expect(page.locator('.session-pill')).toHaveClass(/is-authenticated/);
}
