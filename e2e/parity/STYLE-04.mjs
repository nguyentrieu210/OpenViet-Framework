import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import {anchorFor,placeLabel} from '../../packages/workbench/src/gis/mapLabels.ts';
test('STYLE-04 · anchors and collisions',()=>{
  const size={width:200,height:200},empty={points:[],lines:[],polygons:[]};
  const anchor=data=>anchorFor({...empty,...data},p=>p,size,true);
  assert.deepEqual(anchor({points:[[32,37]]}),[32,37]);
  assert.deepEqual(anchor({lines:[[[5,15],[65,15],[165,15]]]}),[85,15]);
  const ring=(a,b)=>[[a,a],[b,a],[b,b],[a,b],[a,a]];
  const [x,y]=anchor({polygons:[[ring(0,200),ring(50,150).reverse()]]});
  assert.ok(x<50||y<50||x>150||y>150);
  const boxes=[];
  assert.ok(placeLabel(boxes,size,[100,100],0,60,20));
  assert.equal(placeLabel(boxes,size,[100,100],0,60,20),undefined);
});
test('STYLE-04 · label expression with unicode, type preview, null and rejected field',async t=>{
  const {page,button}=await session(t);
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  await name.dblclick();
  await dlg.getByRole('button',{name:'Nhãn',exact:true}).click();
  await dlg.locator('summary').filter({hasText:'Nhãn theo biểu thức'}).click();
  const box=dlg.getByLabel('Biểu thức nhãn');
  await box.fill('"private"');
  await expect(button('Dùng biểu thức')).toBeDisabled();
  await box.fill('NULL');
  await expect(dlg.locator('.ovg-expression-sample span')).toHaveText('NULL');
  await box.fill('"name"+2');
  await expect(dlg.locator('.ovg-expression-sample [role=alert]')).toBeVisible();
  await box.fill('upper("name")');
  await expect(dlg.locator('.ovg-expression-sample span')).toContainText('MỐC A');
  await button('Dùng biểu thức').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  const labels=page.locator('.ovg-labels').first();
  await expect(labels).toContainText('MỐC A');
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await expect(labels).toContainText('MỐC A');
});

async function labelModal(page){
  await page.locator('[data-tree-layer]').first().dblclick();
  const dlg=page.locator('.ovg-layer-dialog');
  await dlg.getByRole('button',{name:'Nhãn',exact:true}).click();
  return dlg;
}
async function paper(page,button){
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const d=page.locator('dialog.ovg-paper'),preview=d.locator('.ovg-print-preview');
  async function setScale(value){
    await d.getByRole('button',{name:'1 · Bản đồ',exact:true}).click();
    const scale=d.getByLabel('Mẫu số tỷ lệ');
    await scale.fill(value);await scale.blur();
  }
  return {d,preview,setScale};
}
test('STYLE-04 · T165 zoom bands, globe, saved map and OUTPUT-03 atlas',async t=>{
  const {page,button,service}=await session(t);
  const dlg=await labelModal(page),panel=dlg.locator('.ovg-label-options-extra').first();
  await panel.locator('summary').click();
  const add=panel.getByRole('button',{name:'+ Dải zoom',exact:true});
  const apply=panel.getByRole('button',{name:'Dùng các dải'});
  async function expression(fn){
    await add.click();
    await panel.getByLabel('Nội dung dải').selectOption('');
    await panel.getByLabel('Biểu thức dải').fill(fn+'("name")');
  }
  await expression('lower');await expression('upper');
  const min=panel.getByLabel('Từ zoom',{exact:true});
  await min.fill('11');
  await expect(apply).toBeDisabled();
  await expect(panel.getByText(/chồng lấn/)).toBeVisible();
  await min.fill('12');await apply.click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  const labels=page.locator('.ovg-labels').first();
  await expect(labels).toContainText('MỐC A');
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();await expect(labels).toContainText('MỐC A');
  await page.evaluate(()=>{
    const fn=CanvasRenderingContext2D.prototype.fillText;
    window.globeLabels=new Set();
    CanvasRenderingContext2D.prototype.fillText=function(...args){
      if(this.canvas.dataset.testid==='gis-globe-canvas')window.globeLabels.add(args[0]);
      return fn.apply(this,args);
    };
  });
  await button('Địa cầu').click();
  await button('Về Việt Nam').click();
  await expect.poll(()=>page.evaluate(()=>[...window.globeLabels].some(v=>/^mốc [ab]$/.test(v)))).toBe(true);
  await button('2D').click();
  const {d,preview,setScale}=await paper(page,button);
  const atlas=d.getByLabel('Lớp phủ atlas',{exact:true});
  await atlas.selectOption(service.layers[0].wire.id);
  await expect(preview).toContainText('MỐC A');
  await atlas.selectOption('');
  await setScale('2000000');await expect(preview).toContainText(/mốc [ab]/);
});
test('STYLE-04 · T165 pinned caption, leader, print, stale source revision',async t=>{
  const {page,button,service}=await session(t);
  const dlg=await labelModal(page),panel=dlg.locator('.ovg-label-options-extra').last();
  await dlg.getByLabel('Trường nhãn',{exact:true}).selectOption('name');
  await panel.locator('summary').click();
  await panel.getByLabel('Đối tượng đặt nhãn').selectOption('a');
  await panel.getByLabel('Nội dung nhãn riêng').fill('Điểm gốc <1>');
  await panel.getByLabel('Kinh độ').fill('108.440');
  await expect(button('Dùng nhãn riêng')).toBeDisabled();
  await panel.getByLabel('Vĩ độ').fill('11.941');
  await panel.getByLabel('Xoay (°)').fill('30');await panel.getByLabel('Đường dẫn').check();
  await button('Dùng nhãn riêng').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  const labels=page.locator('.ovg-labels').first();
  await expect(labels.locator('g[transform^="rotate(30"]')).toContainText('Điểm gốc <1>');
  await expect(labels.locator('line')).toHaveCount(1);
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();await expect(labels).toContainText('Điểm gốc <1>');
  const {preview,setScale}=await paper(page,button);
  await setScale('15000');
  await expect(preview.locator('g[transform^="rotate(30"]')).toContainText('Điểm gốc <1>');
  await expect(preview.locator('line[stroke-width=".25"]')).toHaveCount(1);
  service.layers[0].wire.source.content_revision='b'.repeat(64);
  await page.reload();
  await expect(labels).toContainText('Mốc A');
  await expect(labels).not.toContainText('Điểm gốc');
  await labelModal(page);await panel.locator('summary').click();
  await expect(panel.getByText(/không còn khớp phiên bản/)).toBeVisible();
  await button('Bỏ cấu hình cũ').click();
  await expect(panel.getByLabel('Đối tượng đặt nhãn')).toBeVisible();
});
