import { chromium, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const dist = resolve(process.env.FLY_SITE || 'apps/web/dist');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 870 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => sessionStorage.setItem('ovf:session:token', 'framework-only'));
  await page.route('**/*', async route => {
    const { pathname: path } = new URL(route.request().url());
    if (path.includes('/api/')) {
      const json = {
        '/api/auth/me': { user_id: 'example', roles: ['admin'], tenant_id: '00000000-0000-4000-8000-000000000001' },
        "/api/auth/config": {}, "/erp/api/erp/apps": ["inventory"],
        '/api/health': { status: 'ok', documents_enabled: true },
        '/erp/api/accounting/companies': [{ code: 'VN', name: 'VN', version: 0 }],
        '/erp/api/erp/modules': { company: 'VN', modules: [], pins: [] },
      };
      return route.fulfill({ json: json[path] ?? [] });
    }
    if (/^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({ path: dist + path });
    if (path !== '/app') return route.abort();
    const html = await readFile(dist + '/index.html', 'utf8');
    return route.fulfill({ contentType: 'text/html', body: html.replace('<head>', '<head><meta name="openviet-login" content="inline"><meta name="openviet-erp" content="hosted"><meta name="openviet-spatial" content="local">') });
  });
  await page.goto('http://localhost/app?app=openviet_flycam');
  const pane = id => page.locator('.fly-space [data-pane="' + id + '"]');
  const select = async name => {
    await page.getByRole('menuitem', { name: 'Xem', exact: true }).click({ timeout: 3000 });
    await page.getByRole('menuitem', { name }).click({ timeout: 3000 });
  };
  async function checkLayout() {
    for (const id of ['workspace', 'photo', 'photos']) await expect(pane(id)).toBeVisible();
    await expect(page.locator('.fly-space .dv-tabs-and-actions-container:visible, .fly-space .dv-tab:visible')).toHaveCount(0);
    const [tree, main, strip] = await Promise.all(['workspace', 'photo', 'photos'].map(id => pane(id).boundingBox()));
    expect(tree.x + tree.width).toBeLessThanOrEqual(main.x + 1);
    expect(main.y + main.height).toBeLessThanOrEqual(strip.y + 1);
    expect(main.width).toBeGreaterThan(tree.width);
  }
  await checkLayout();
  const bar = page.getByRole('toolbar', { name: 'Thanh công cụ Flycam' });
  const buttons = bar.getByRole('button');
  expect(await buttons.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))))
    .toEqual(['Thêm ảnh…', 'Xử lý', 'Chạy tiếp', 'Xuất…', 'Cài đặt']);
  const open = name => bar.getByRole('button', { name, exact: true }).click({timeout:3000});
  await open('Xử lý');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('Hệ tọa độ');
  await expect(dialog).not.toContainText('Bộ xử lý');
  await expect(dialog.getByText('Bắt đầu', {exact:true})).toBeDisabled();
  await dialog.getByText('Cài đặt nâng cao').click();
  await expect(dialog).toContainText('Tự lưu trên máy');
  await page.keyboard.press('Escape');
  await open('Chạy tiếp');
  await expect(dialog).toContainText('Chưa có bản tự lưu');
  await page.keyboard.press('Escape');
  await select(/^Tham chiếu/);
  await expect(pane('reference')).toBeVisible();
  await select(/^Không gian làm việc/);
  await select(/^Báo cáo/);
  await expect(pane('console')).toBeVisible();
  await select(/^Xuất sản phẩm/);
  await expect(pane('export')).toBeVisible();
  await select(/^Xuất sản phẩm/);
  await page.setViewportSize({ width: 1152, height: 720 });
  await checkLayout();
  await select(/^Báo cáo/);
  await select(/^Khôi phục bố cục/);
  await checkLayout();
  expect(errors).toEqual([]);
  console.log('PASS fixed Flycam');
} finally {
  await browser.close();
}
