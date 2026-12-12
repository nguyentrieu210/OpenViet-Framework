import { expect, test } from '@playwright/test';
import { isolatedQaAdmin, loginToWorkbench } from './helpers.mjs';

const path = '/api/admin/ecosystem/sources';
const first = '11111111-1111-4111-8111-111111111111';
const withdrawn = '22222222-2222-4222-8222-222222222222';
const empty = '33333333-3333-4333-8333-333333333333';
const receivedEvent = '44444444-4444-4444-8444-444444444444';

test('Studio admin inspects event receipts without stale rows or business-mode requests', async ({ page }) => {
  const { token } = isolatedQaAdmin('ecosystem-receipts-ui');
  test.skip(!token, 'Requires the disposable GitHub development session');
  // The Studio session is real. The fixtures isolate UI rendering from intake storage.
  const requests = [];
  await page.route(url => url.pathname === path || url.pathname.startsWith(path + '/'), async route => {
    const request = route.request();
    const url = new URL(request.url());
    const authenticated = (await request.allHeaders()).authorization?.startsWith('Bearer ') ?? false;
    requests.push({ path: url.pathname + url.search, method: request.method(), authenticated });
    if (url.pathname === path) return route.fulfill({ json: [
      { id: first, source: 'OpenVietGIS' }, { id: withdrawn, source: 'Nguồn đã thu hồi' }, { id: empty, source: 'Nguồn thử khác' },
    ] });
    if (url.pathname === `${path}/${first}/receipts`) return route.fulfill({ json: [
      { event_id: receivedEvent, received_at: '2026-12-12T08:15:00Z', payload: 'UNRELATED_EVENT_PAYLOAD' },
    ] });
    if (url.pathname === `${path}/${empty}/receipts`) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { error: 'not_found' } });
  });

  await loginToWorkbench(page, token);
  const nav = page.locator('#workbench-nav');
  await nav.getByRole('button', { name: 'Thông báo', exact: true }).click();
  const tab = page.getByRole('tab', { name: 'Biên nhận sự kiện', exact: true });
  await expect(tab).toHaveCount(0);
  expect(requests).toEqual([]);

  await page.getByRole('button', { name: 'Developer Studio', exact: true }).click();
  await nav.getByRole('button', { name: 'Thông báo & Jobs', exact: true }).click();
  await expect(tab).toBeVisible();
  expect(requests).toEqual([]);
  await tab.click();
  const panel = page.getByRole('region', { name: 'Biên nhận sự kiện', exact: true });
  const source = panel.getByRole('combobox', { name: /Nguồn sự kiện/ });
  await expect(source.locator('option').filter({ hasText: 'OpenVietGIS' })).toHaveCount(1);
  expect([...new Set(requests.map(request => request.path))]).toEqual([path]);
  await source.selectOption(first);
  await expect(panel.getByRole('cell', { name: receivedEvent, exact: true })).toBeVisible();
  await expect(panel.locator('time')).toHaveAttribute('datetime', '2026-12-12T08:15:00Z');
  await expect(panel.getByText('UNRELATED_EVENT_PAYLOAD')).toHaveCount(0);

  await source.selectOption(withdrawn);
  await expect(panel.getByText('Nguồn sự kiện không còn khả dụng.', { exact: false })).toBeVisible();
  await expect(panel.getByRole('cell', { name: receivedEvent, exact: true })).toHaveCount(0);
  await source.selectOption(empty);
  await expect(panel.getByText('Nguồn này chưa có biên nhận.', { exact: true })).toBeVisible();
  expect(requests.every(request => request.method === 'GET' && request.authenticated)).toBe(true);
  expect([...new Set(requests.map(request => request.path))]).toEqual([
    path,
    `${path}/${first}/receipts?limit=50`,
    `${path}/${withdrawn}/receipts?limit=50`,
    `${path}/${empty}/receipts?limit=50`,
  ]);

  await page.getByRole('button', { name: 'Business Workbench', exact: true }).click();
  await expect(tab).toHaveCount(0);
  await expect(panel).toHaveCount(0);
});
