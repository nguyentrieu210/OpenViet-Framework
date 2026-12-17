import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('STYLE-09 · gear edits a single layer without opening either property view',async t=>{
  const {page,button}=await session(t);
  const dock=page.locator('.ovg-quick-style');
  const open=async()=>{
    await button('Kiểu lớp Điểm khảo sát').click();
    await expect(dock).toBeVisible();
    await expect(page.locator('.ovg-layer-dialog')).toHaveCount(0);
    await expect(page.locator('.ovf-dock-tab').filter({hasText:'Thuộc tính'})).toHaveCount(0);
    await dock.locator('summary').filter({hasText:'Lọc và mức zoom'}).click();
  };
  await open();
  const [box,map]=await Promise.all([dock.boundingBox(),page.locator('.ovg-surface').first().boundingBox()]);
  assert.ok(box.x>=map.x+map.width-2,'Kiểu lớp opens to the right of the map');
  await dock.getByLabel('Màu ký hiệu').fill('#658733');
  await dock.getByLabel('Trường lọc').selectOption('name');
  await dock.getByLabel('Điều kiện lọc').selectOption('equals');
  await dock.getByLabel('Giá trị lọc').fill('Mốc A');
  await expect(dock.getByText(/1 \/ 2 đối tượng/)).toBeVisible();
  const range=dock.getByLabel('Zoom tối thiểu',{exact:true});
  await range.press('Home');await range.press('ArrowRight');
  await expect(range).toHaveValue('1');
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await open();
  await expect(range).toHaveValue('1');
  await expect(dock.getByLabel('Màu ký hiệu')).toHaveValue('#658733');
  await expect(dock.getByLabel('Giá trị lọc')).toHaveValue('Mốc A');
  await button('Kiểu lớp Ranh giới').click();
  await expect(dock.getByLabel('Trường lọc')).toHaveValue('');
});
