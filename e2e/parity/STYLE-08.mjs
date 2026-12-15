import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function properties(page,title){
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  await name.dblclick();
  await dlg.getByRole('button',{name:title,exact:true}).click();
  return dlg;
}

test('STYLE-08 · chart, inert description, hover, built-in action and persistence',async t=>{
  const {page,button}=await session(t);
  const dlg=await properties(page,'Hiển thị');
  await dlg.getByText('Thông tin bản đồ',{exact:true}).click();
  await dlg.getByLabel('Mô tả lớp').fill('Điểm đo <b>Lotus</b>');
  await dlg.getByLabel('Chú thích khi trỏ').selectOption('name');
  await dlg.getByLabel('Biểu đồ tần suất').selectOption('name');
  await dlg.getByLabel('Thao tác trên phiếu').selectOption('table');
  await expect(dlg.locator('.ovg-frequency meter')).toHaveCount(2);
  await dlg.getByRole('button',{name:'Nhãn',exact:true}).click();
  await dlg.getByLabel('Trường nhãn').selectOption('name');
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await button('Lưu bản đồ').click();await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  const text=page.locator('.ovg-labels text').filter({hasText:'Mốc A'}).first();
  await expect(text).toBeVisible();
  const pos=await text.evaluate(t=>{
    const p=new DOMPoint(+t.getAttribute('x')-14,+t.getAttribute('y')).matrixTransform(t.getScreenCTM());
    return {x:p.x,y:p.y};
  });
  await page.mouse.move(pos.x,pos.y);
  await expect(page.locator('.ovg-map-tip')).toHaveText('Mốc A');
  await page.mouse.click(pos.x,pos.y);
  const detail=page.locator('.gis-inspect');
  await expect(detail).toContainText('Điểm đo <b>Lotus</b>');
  await expect(detail.locator('p b')).toHaveCount(0);
  await detail.getByRole('button',{name:'Xem bảng lớp'}).click();
  await expect(page.locator('.ovg-table').first()).toBeVisible();
});
