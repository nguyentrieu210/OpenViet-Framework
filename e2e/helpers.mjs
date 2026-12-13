import { expect } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';

/** Isolate fixture data and request quotas on the disposable GitHub dev server. */
export function isolatedQaAdmin(subject) {
  return isolatedQaUser(subject, randomUUID(), 'admin');
}

export function isolatedQaUser(subject, tenant, role) {
  const secret = process.env.OVF_AUTH_SECRET;
  if (!secret) return { token: '', tenant };
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({
    iss: 'openviet-framework', aud: 'ovf-api', sub: subject, tenant_id: tenant, roles: [role],
    iat: now, exp: now + 3600,
  })).toString('base64url');
  const signed = header + '.' + claims;
  return { token: signed + '.' + createHmac('sha256', secret).update(signed).digest('base64url'), tenant };
}

/** Real development identity entry; the API verifies the caller's minted token. */
export async function loginToWorkbench(page, token) {
  await page.addInitScript(() => { if (!localStorage.getItem('ovf:appearance:v1')) localStorage.setItem('ovf:appearance:v1', 'light'); });
  await page.goto('/login?next=%2Fapp%3Fview%3Dworkspace');
  await page.getByText('Đăng nhập phát triển', { exact: true }).click();
  await page.getByLabel('Mã truy cập phát triển', { exact: true }).fill(token);
  await page.getByRole('button', { name: 'Xác minh và đăng nhập', exact: true }).click();
  await expect(page.locator('.ovf-workbench')).toBeVisible();
  await expect(page.locator('.session-pill')).toHaveClass(/is-authenticated/);
  const expand = page.getByRole('button', { name: 'Mở thanh điều hướng', exact: true });
  if (await expand.isVisible()) await expand.click();
}
