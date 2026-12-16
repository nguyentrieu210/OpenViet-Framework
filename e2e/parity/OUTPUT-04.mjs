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

test('OUTPUT-04 · sorted atlas and empty Unicode filters',async t=>{
  const {btn,input,preview,dialog,service}=await studio(t);
  await input('Lớp phủ atlas').selectOption(service.layers[0].wire.id);
  await input('Tiêu đề atlas').selectOption('name');
  await expect(preview).toContainText('Mốc A · 1/2');
  await input('Giảm dần').check();await expect(preview).toContainText('Mốc B · 1/2');
  await input('Lọc atlas').fill('mốc a');await expect(preview).toContainText('Mốc A · 1/1');
  await input('Lọc atlas').fill('Mốc C');
  await expect(dialog).toContainText('Không có đối tượng phù hợp');
  await expect(btn('In atlas PDF')).toBeDisabled();
});
