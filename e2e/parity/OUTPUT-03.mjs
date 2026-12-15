import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function studio(t){
  const {page,button,service}=await session(t);
  const rows=[];
  await page.route('**/cartography/designer',r=>{
    const req=r.request();
    if(req.method()==='GET')return r.fulfill({json:{items:rows}});
    assert.equal(req.headers()['x-openvietgis-csrf'],'csrf-local-gis-test');
    const entry={...req.postDataJSON(),id:crypto.randomUUID(),revision:1};rows.push(entry);
    return r.fulfill({json:entry,status:201});
  });
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const dialog=page.locator('dialog.ovg-paper');
  await expect(dialog.getByText(/2 lớp vector/)).toBeVisible();
  const btn=name=>dialog.getByRole('button',{name,exact:true}),input=name=>dialog.getByLabel(name,{exact:true});
  return {page,dialog,btn,input,rows,service,preview:dialog.locator('.ovg-print-preview')};
}

test('OUTPUT-03 · linked north, graticule, labels and undo on the same frame',async t=>{
  const {btn,input,preview}=await studio(t);
  await btn('1 · Bản đồ').click();await input('Xoay khung').fill('37');
  await expect(preview.locator('g[transform*="rotate(-37)"]')).toHaveCount(1);
  await input('Lưới').check();await input('Lưới tọa độ').selectOption('4326');
  await expect(preview).toContainText('°');await expect(preview).toContainText('EPSG:3857');
  await expect(preview).toContainText('Điểm khảo sát');
  await btn('Hoàn tác').click();await expect(preview).not.toContainText('°');
  await btn('Làm lại').click();await expect(preview).toContainText('°');
});

test('OUTPUT-03 · filtered classes, atlas, polygon label and zoom follow the same display settings',async t=>{
  const {page,button,service}=await session(t);
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  const dlg=page.locator('.ovg-layer-dialog');
  const tab=name=>dlg.getByRole('button',{name,exact:true}).click();
  const layers=page.locator('[data-tree-layer]');
  await layers.first().dblclick();
  await tab('Ký hiệu');
  await dlg.getByLabel('Kiểu ký hiệu').selectOption('category');
  await dlg.getByLabel('Màu nhóm Mốc A',{exact:true}).fill('#bf4411');
  await tab('Bộ lọc');
  await dlg.getByLabel('Trường lọc').selectOption('name');
  await dlg.getByLabel('Giá trị lọc').fill('Mốc A');
  await tab('Hiển thị');
  const min=dlg.getByLabel('Zoom tối thiểu',{exact:true});
  await min.press('Home');
  for(let j=0;j<9;j++)await min.press('ArrowRight');
  await tab('OK');
  await expect(page.locator('.ovg-layer-dock .ovg-class-legend small')).toHaveText(['1','0']);
  await layers.last().dblclick();
  await tab('Nhãn');
  await dlg.getByLabel('Trường nhãn',{exact:true}).selectOption('name');
  await tab('OK');
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const d=page.locator('dialog.ovg-paper'),preview=d.locator('.ovg-print-preview');
  const atlas=d.getByLabel('Lớp phủ atlas',{exact:true});
  await atlas.selectOption(service.layers[0].wire.id);
  await expect(preview.locator('circle[fill="#bf4411"]')).toHaveCount(1);
  await expect(preview).toContainText('Mốc A');
  await expect(preview).not.toContainText('Mốc B');
  await d.getByLabel('Tiêu đề atlas',{exact:true}).selectOption('name');
  await expect(preview).toContainText('Mốc A · 1/1');
  await atlas.selectOption(service.layers[1].wire.id);
  await expect(preview.locator('text[text-anchor="middle"]').filter({hasText:'Khu khảo sát'})).toHaveCount(1);
  await atlas.selectOption('');
  await d.getByRole('button',{name:'1 · Bản đồ',exact:true}).click();
  const scale=d.getByLabel('Mẫu số tỷ lệ');
  await scale.fill('20000000');await scale.blur();
  await expect(preview).not.toContainText('Điểm khảo sát');
  await scale.fill('10000');await scale.blur();
  await expect(preview).toContainText('Điểm khảo sát');
  await expect(preview).not.toContainText('Mốc B');
});
