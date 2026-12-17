import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

const focus=page=>page.evaluate(()=>window.dispatchEvent(new Event('focus')));

test('SHELL-08 · offline stays usable, server faults lock, revoked access is not retained',async t=>{
  const {page,service,button}=await session(t);
  const url='**/gis/api/v1/session/start';
  const canvas=page.getByTestId('gis-map-canvas');
  const body=page.locator('.ovg-online-body');
  const offline=page.locator('.ovg-online>[role=status]');
  await expect(button('Chỉnh sửa Điểm khảo sát')).toBeEnabled();
  // Since 78b5718 (SPEC 114) a lost network keeps the project open for local edits; only the banner changes.
  await page.route(url,r=>r.abort());
  await focus(page);
  await expect(offline).toContainText('Mất kết nối');
  await expect(body).not.toHaveAttribute('inert','');
  await expect(canvas).toBeVisible();
  await expect(button('Chỉnh sửa Điểm khảo sát')).toBeEnabled();
  await page.unroute(url);
  await focus(page);
  await expect(offline).toHaveCount(0);
  // A reachable server that fails locks the workspace until the user reconnects.
  await page.route(url,r=>r.fulfill({status:503}));
  await focus(page);
  await expect(button('Kết nối lại')).toBeVisible();
  await expect(body).toHaveAttribute('inert','');
  await page.unroute(url);
  await button('Kết nối lại').click();
  await expect(body).not.toHaveAttribute('inert','');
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
test('SHELL-08 · a session for another organization or account drops the open project',async t=>{
  const {page,service,button}=await session(t);
  const url='**/gis/api/v1/session/start';
  const tenant_id=service.projects[0].organization_id;
  const canvas=page.getByTestId('gis-map-canvas'),layers=page.locator('.gis-layer'),empty=page.locator('.gis-empty');
  const reply=json=>page.route(url,r=>r.fulfill({json:{user_id:'example',roles:['admin'],tenant_id,organization_id:tenant_id,setup:false,...json}}));
  await reply({organization_id:'org-moved'});
  await focus(page);
  await expect(empty).toContainText('Tổ chức GIS đã thay đổi');
  await expect(canvas).toHaveCount(0);
  await expect(layers).toHaveCount(0);
  await page.unroute(url);
  await reply({user_id:'someone-else'});
  await button('Thử lại').click();
  await expect(empty).toContainText('không thuộc tài khoản');
  await expect(layers).toHaveCount(0);
  await page.unroute(url);
  await button('Thử lại').click();
  await expect(canvas).toBeVisible();
  await expect(layers).toHaveCount(2);
});
