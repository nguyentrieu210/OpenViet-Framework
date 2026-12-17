import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function edit(t,expectedWrites=0){
  const ctx=await session(t,{expectedWrites});
  const {page,find,button}=ctx;
  await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
  await page.keyboard.press('Enter');
  await button('Sửa thuộc tính').click();
  const dlg=page.getByRole('dialog',{name:'Sửa thuộc tính'});
  const field=dlg.getByLabel(/^Tên/);
  await field.fill('Bản nháp');
  await expect(dlg.locator('button[type=submit]')).toHaveCount(1);
  return {...ctx,dlg,field,save:button('Lưu thay đổi')};
}
test('COLLAB-09 · Enter queues once and automatically syncs online',async t=>{
  const {field,service,button,save}=await edit(t,1);
  await expect(save).toBeEnabled();
  await field.press('Enter');
  await expect(button('Bỏ lô')).toBeVisible();
  assert.equal(service.writes.length,0);
  await expect.poll(()=>service.writes.length,{timeout:10000}).toBe(1);
  await expect(button('Bỏ lô')).toHaveCount(0);
});
test('COLLAB-09 · changed source on reconnect retains local batch without posting',async t=>{
  const {page,service,save,button}=await edit(t);
  let attempts=0;
  await page.route('**/changesets',r=>{attempts++;return r.abort()});
  await page.context().setOffline(true);
  await save.click();
  await expect(button('Bỏ lô')).toBeVisible();
  service.layers[0].wire.source.content_revision='d'.repeat(64);
  await page.context().setOffline(false);
  await expect(page.getByText(/Xung đột phiên bản/)).toBeVisible({timeout:10000});
  await expect(button('Tải bản nháp')).toBeVisible();
  assert.equal(attempts,0);
});
test('COLLAB-09 · edit access revoked offline holds the batch, no POST, stays on the online project',async t=>{
  const {page,service,save,button}=await edit(t);
  let attempts=0;
  await page.route('**/changesets',r=>{attempts++;return r.abort()});
  await page.context().setOffline(true);
  await save.click();
  await expect(button('Bỏ lô')).toBeVisible();
  service.readOnly=true;
  await page.context().setOffline(false);
  await expect(page.getByText('Quyền dự án đã thay đổi')).toBeVisible({timeout:10000});
  await expect(page.locator('.ovg-local-project')).toHaveCount(0);
  await button('Thử lại').click();
  await expect(page.locator('.ovg-online')).toHaveCount(1);
  await expect(page.getByText(/Quyền chỉnh sửa đã thay đổi\. Chưa gửi/)).toBeVisible({timeout:10000});
  await expect(button('Bỏ lô')).toBeVisible();
  await expect(page.locator('.ovg-local-project')).toHaveCount(0);
  assert.equal(attempts,0);
});
test('COLLAB-09 · failed storage transaction keeps the form without direct POST',async t=>{
  const {page,field,dlg,save}=await edit(t);
  let attempts=0;
  await page.route('**/changesets',r=>{attempts++;return r.abort()});
  await page.evaluate(()=>{IDBObjectStore.prototype.put=function(){this.transaction.abort()}});
  await save.click();
  await expect(dlg).toContainText('Kho đầy');
  await expect(field).toHaveValue('Bản nháp');
  await expect(save).toBeEnabled();
  assert.equal(attempts,0);
});
