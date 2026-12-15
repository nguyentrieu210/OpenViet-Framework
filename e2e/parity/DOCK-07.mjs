import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('DOCK-07 · display rules, legend and collapsed group selection',async t=>{
  const {page,button}=await session(t);
  const polygon=page.locator('[data-tree-layer][title="Ranh giới"]');
  await polygon.dblclick();
  const dialog=page.getByRole('dialog',{name:/Thuộc tính lớp/});
  await dialog.getByLabel('Nhóm lớp').fill('Vùng đo');
  await dialog.getByRole('button',{name:'Hiển thị',exact:true}).click();
  await dialog.getByLabel('Zoom tối thiểu').press('ArrowRight');
  await dialog.getByRole('button',{name:'OK',exact:true}).click();
  await expect(page.locator('.ovg-rule')).toHaveText('Z1–22');
  await button('Xem').click();
  await page.getByRole('menuitem',{name:'Chú giải',exact:true}).click();
  const legend=page.locator('.ovg-legend');
  await expect(legend).toContainText('Z1–22');
  const color=async el=>el.evaluate(s=>s.style.color);
  expect(await color(legend.locator('svg:has(path)').first())).toEqual(await color(page.locator('.gis-layer svg.ovg-layer-key:has(path)')));
  await polygon.press('Control+a');
  await page.locator('[data-tree-group]').click();
  await expect(polygon).toBeHidden();
  await page.locator('[data-tree-layer]').press('Shift+F10');
  await expect(page.locator('.ovg-row-menu strong')).toHaveText('Điểm khảo sát');
  await page.keyboard.press('Escape');
  await button('Lọc cây lớp').click();
  await page.getByLabel('Tìm lớp',{exact:true}).fill('khảo');
  await expect(legend).toContainText('Ranh giới');
  await page.getByTestId('gis-map-canvas').click();
  await expect(page.locator('.ovg-selection path').first()).toBeVisible();
});

import {anchorFor} from '../../packages/workbench/src/gis/mapLabels.ts';
test('DOCK-07 · polygon anchor stays on the surface, outside interior rings',()=>{
  const ring=(lo,hi)=>[[lo,lo],[lo,hi],[hi,hi],[hi,lo],[lo,lo]];
  const [x,y]=anchorFor({points:[],lines:[],polygons:[[ring(0,100),ring(20,80)]]},p=>p,{width:100,height:100},false);
  expect(x>0&&x<100&&y>0&&y<100).toBeTruthy();
  expect(x>20&&x<80&&y>20&&y<80).toBeFalsy();
});
