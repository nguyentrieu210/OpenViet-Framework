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
