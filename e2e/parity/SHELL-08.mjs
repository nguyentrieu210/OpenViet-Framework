import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

const focus=page=>page.evaluate(()=>window.dispatchEvent(new Event('focus')));

test('SHELL-08 · offline is recoverable, revoked access is not retained',async t=>{
  const {page,service,button}=await session(t);
  const url='**/gis/api/v1/session/start';
  const canvas=page.getByTestId('gis-map-canvas');
  await expect(button('Chỉnh sửa Điểm khảo sát')).toBeEnabled();
  await page.route(url,r=>r.abort());
  await focus(page);
  await expect(button('Kết nối lại')).toBeVisible();
  await expect(page.locator('.ovg-online-body')).toHaveAttribute('inert','');
  await page.unroute(url);
  await button('Kết nối lại').click();
  await expect(page.locator('.ovg-online-body')).not.toHaveAttribute('inert','');
  await expect(canvas).toBeVisible();
  service.readOnly=true;
  await focus(page);
  await expect(canvas).toHaveCount(0);
  await expect(page.locator('.gis-empty')).toContainText('Quyền dự án đã thay đổi');
  await button('Thử lại').click();
  await expect(button('Chỉnh sửa Điểm khảo sát')).toBeDisabled();
  await page.route(url,r=>r.fulfill({status:401}));
  await focus(page);
  await expect(canvas).toHaveCount(0);
  await expect(page.locator('.gis-empty')).toContainText('hết hạn');
});
test('SHELL-08 · empty project and membership removal',async t=>{
  const {page,service,button}=await session(t);
  service.layers.length=0;
  await page.reload();
  await expect(button('Lưới tọa độ')).toBeVisible();
  await expect(page.locator('.gis-layer')).toHaveCount(0);
  await expect(button('Tạo lớp đầu tiên')).toBeEnabled();
  service.projects.length=0;
  await expect.poll(async()=>{await focus(page);return page.locator('.gis-empty').textContent({timeout:500}).catch(()=>'')}).toContain('không còn quyền');
  await expect(page.getByTestId('gis-map-canvas')).toHaveCount(0);
});
