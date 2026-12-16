import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import assert from 'node:assert/strict';

async function removal(page,count=1){
  const rows=page.locator('[data-tree-layer]');
  await rows.first().click();
  if(count===2)await rows.last().click({modifiers:['Shift']});
  await rows.first().click({button:'right'});
  return page.getByRole('menuitem',{name:count===1?'Gỡ lớp khỏi bản đồ…':'Gỡ 2 lớp khỏi bản đồ…',exact:true});
}
async function detach(page,button,count){
  await (await removal(page,count)).click();
  await expect(page.getByRole('dialog')).toContainText('Nguồn PostGIS');
  await button('Gỡ khỏi bản đồ').click();
}
async function save(page,button){
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
}
test('DOCK-10 · cancel, detach, recover receipt and add back without mutating a source',async t=>{
  const {page,button,service}=await session(t);
  const rows=page.locator('[data-tree-layer]');
  const snapshot=structuredClone(service.layers);
  const writes=[];
  page.on('request',req=>{if(req.method()!=='GET'&&req.url().includes('/gis/api/')&&!req.url().endsWith('/session/start'))writes.push([req.method(),new URL(req.url()).pathname.split('/').pop()])});
  await (await removal(page)).click();
  await expect(page.getByRole('dialog')).toContainText('Điểm khảo sát');
  await button('Hủy').click();
  await expect(rows).toHaveCount(2);
  await expect(button('Lưu bản đồ')).toBeDisabled();
  await detach(page,button,1);
  await expect(rows).toHaveText([/^Ranh giới/]);
  await expect(button('Hiện tất cả lớp')).toBeDisabled();
  assert.equal(service.history.length,0);
  service.loseReceipt=true;
  await save(page,button);
  await page.reload();
  await expect(rows).toHaveText([/^Ranh giới/]);
  assert.deepEqual(service.history[0].after_configuration.layers.map(r=>r.layer_id),[snapshot[1].wire.id]);
  await page.locator('.ovg-browser summary').filter({hasText:'Điểm khảo sát'}).click();
  await button('Thêm lại lớp Điểm khảo sát').click();
  await expect(rows).toHaveCount(2);
  await save(page,button);
  await page.reload();
  await expect(rows).toHaveCount(2);
  assert.deepEqual(writes,[['PUT','map'],['PUT','map']]);
  assert.deepEqual(service.layers,snapshot);
});

test('DOCK-10 · batch removal, stale version, reader and revocation at save',async t=>{
  const {page,button,service,open}=await session(t);
  service.readOnly=true;
  await open();
  await expect(await removal(page)).toBeDisabled();
  service.readOnly=false;
  await open();
  await detach(page,button,2);
  await expect(button('Chọn lớp từ PostGIS')).toBeVisible();
  service.mapConflict=true;
  await button('Lưu bản đồ').click();
  await button('Kiểm tra bản lưu').click();await expect(page.getByText(/Bản đồ đã thay đổi/).first()).toBeVisible();
  assert.equal(service.history.length,0);
  service.mapConflict=false;
  page.on('dialog',d=>d.accept());
  await open();
  await detach(page,button,2);
  service.readOnly=true;
  await button('Lưu bản đồ').click();
  await button('Kiểm tra bản lưu').click();await expect(page.getByText(/không có quyền/i).first()).toBeVisible();
  assert.equal(service.history.length,0);
  service.readOnly=false;
  await open();
  await detach(page,button,2);
  await save(page,button);
  await page.reload();
  await expect(button('Chọn lớp từ PostGIS')).toBeVisible();
  assert.deepEqual(service.history[0].after_configuration.layers,[]);
  assert.equal(service.layers.length,2);
});
