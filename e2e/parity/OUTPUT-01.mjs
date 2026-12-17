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

test('OUTPUT-01 · independent frames, scale lock, portrait and reopening the remote page',async t=>{
  const {btn,input,rows,dialog}=await studio(t);
  await btn('1 · Bản đồ').click();
  const scale=await input('Mẫu số tỷ lệ').inputValue();
  await input('Cố định').check();
  await input('Rộng').fill('180');
  assert.equal(await input('Mẫu số tỷ lệ').inputValue(),scale);
  await input('Vật phẩm mới').selectOption('map');await btn('Thêm').click();
  await input('Xoay khung').fill('45');
  await btn('Ngang').click();
  await btn('Lưu trang').click();await expect(dialog.getByRole('status')).toContainText('phiên bản 1');
  const maps=rows[0].document.items.filter(i=>i.camera);
  assert.equal(maps.length,2);assert.equal(maps[1].camera.bearing,45);assert.notEqual(maps[0].camera.bearing,45);
  await btn('+ Trang').click();await btn('Mở').click();await expect(btn('Dọc')).toBeVisible();
  await expect(btn('7 · Bản đồ')).toBeVisible();
});

test('OUTPUT-01 · two saved pages reopen after F5 with their own names, orientation and frames',async t=>{
  const {page,btn,input,rows,dialog}=await studio(t);
  const status=dialog.getByRole('status'),size=dialog.locator('header small');
  await input('Tên trang').fill('Trang A ngang');
  await input('Vật phẩm mới').selectOption('map');await btn('Thêm').click();
  await btn('Lưu trang').click();await expect(status).toContainText('phiên bản 1');
  await btn('+ Trang').click();
  await input('Tên trang').fill('Trang B dọc');
  await btn('Ngang').click();
  await btn('Lưu trang').click();await expect(status).toContainText('phiên bản 1');
  assert.deepEqual(rows.map(r=>[r.name,r.document.landscape,r.document.items.filter(i=>i.camera).length]),
    [['Trang A ngang',true,2],['Trang B dọc',false,1]]);
  await page.reload();
  await page.getByRole('button',{name:'Dự án',exact:true}).click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  await expect(dialog.getByText(/2 lớp vector/)).toBeVisible();
  for(const r of rows){await dialog.getByLabel('Trang đã lưu').selectOption(r.id);await btn('Mở').click()}
  await btn('2 · Trang A ngang').click();
  await expect(size).toContainText('297 × 210 mm');await expect(btn('7 · Bản đồ')).toBeVisible();
  await btn('3 · Trang B dọc').click();
  await expect(size).toContainText('210 × 297 mm');await expect(btn('7 · Bản đồ')).toHaveCount(0);
  await expect(btn('Dọc')).toBeVisible();
});
