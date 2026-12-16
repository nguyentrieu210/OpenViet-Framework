import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {GisClient,isTableChange} from '../../packages/workbench/src/gis/api.ts';

test('EDIT-08 · stale writer cannot overwrite a competing edit',async t=>{
  const {page,button,service}=await session(t);
  const {wire}=service.layers[0];
  let attempts=0;
  await page.route('**/sources/'+wire.source.id+'/changesets',r=>{
    attempts++;
    assert.equal(r.request().postDataJSON().base_content_revision,wire.source.content_revision);
    return r.fulfill({status:409,json:{detail:'stale'}});
  });
  await button('Chỉnh sửa Điểm khảo sát').click();
  await page.getByTestId('gis-map-canvas').click({position:{x:256,y:210}});
  await expect(page.getByRole('dialog',{name:'Đối tượng mới'})).toBeVisible();
  const dlg=page.getByRole('dialog',{name:'Đối tượng mới'}),name=dlg.getByLabel(/^Tên/);
  await name.fill('Giao dịch 2');await button('Lưu thay đổi').click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(()=>attempts,{timeout:12000}).toBe(1);
  await expect(button('Đồng bộ ngay')).toBeEnabled();
  await expect(page.getByText(/Dữ liệu GIS đã thay đổi/)).toBeVisible();
  await expect(page.locator('.gis-inspect h3')).toHaveText('Giao dịch 2');
  await expect(button('Đối soát')).toHaveCount(0);
  const download=page.waitForEvent('download');
  await button('Tải bản nháp').click();
  const draft=JSON.parse((await import('node:fs')).readFileSync(await(await download).path(),'utf8'));
  assert.equal(draft.items[0].feature.properties.name,'Giao dịch 2');
  assert.equal(draft.base,wire.source.content_revision);
  assert.ok(!draft.sent);
  await page.waitForTimeout(3200);
  assert.equal(attempts,1);
  page.once('dialog',d=>d.dismiss());
  await button('Bỏ lô').click();
  await expect(button('Tải bản nháp')).toBeEnabled();
  page.once('dialog',d=>d.accept());
  await button('Bỏ lô').click();
  await expect(button('Bỏ lô')).toHaveCount(0);
  assert.equal(attempts,1);
});

test('EDIT-08 · same operation must also match the scope, snapshot, FID, kind and content',async()=>{
  const id=()=>crypto.randomUUID(),operation=id(),client=new GisClient();
  const layer={sourceId:id(),projectId:id(),organizationId:id(),contentRevision:'c'.repeat(64)};
  const item={id:'point',properties:{name:'A'},geometry:{type:'Point',coordinates:[100.11111111112,9]}};
  const row={...layer,id:id(),base:layer.contentRevision,count:1,operation,summary:'Sửa thuộc tính',reverts:null};
  const op={feature:item.id,kind:'update',after:item.properties,afterGeometry:item.geometry};
  let log=[row],detail=op;
  client.editHistory=async()=>log;
  client.changeDetails=async()=>({...row,operations:[detail]});
  const read=(action='save')=>client.featureReceipt(layer,operation,action,item);
  assert.ok(await read());assert.ok(isTableChange(row));
  assert.ok(isTableChange({...row,summary:'Tính trường name = upper("name") (1/1)'}));
  assert.ok(!isTableChange({...row,summary:'Sửa hình học'}));
  for(const wrong of [{kind:'delete'},{feature:'neighbor'},{after:{name:'B'}}]){
    detail={...op,...wrong};await assert.rejects(read());
  }
  detail={...op,afterGeometry:{type:'Point',coordinates:[100.111111111,9]}};
  assert.ok(await read('move'));detail.afterGeometry.coordinates[1]=8;
  await assert.rejects(read('move'));
  detail={...op,kind:'delete',after:null,afterGeometry:null};assert.ok(await read('remove'));
  log=[{...row,base:'d'.repeat(64)}];await assert.rejects(read('remove'));
  log=[{...row,sourceId:id()}];await assert.rejects(read('remove'));
  log=[row,row];await assert.rejects(read('remove'));
  log=[{...row,operation:id()}];assert.equal(await read(),false);
});

for(const status of [403,409]){
  test('EDIT-08 · explicit rejection '+status+' survives reload and reconnect without a retry',async t=>{
    const {page,service,button}=await session(t);
    const attempts=[];
    await page.route('**/sources/'+service.layers[0].wire.source.id+'/changesets',r=>{
      attempts.push(r.request().postDataJSON());
      return r.fulfill({status,json:{detail:'rejected'}});
    });
    await button('Chỉnh sửa Điểm khảo sát').click();
    await page.getByTestId('gis-map-canvas').click({position:{x:256,y:210}});
    await page.getByRole('dialog',{name:'Đối tượng mới'}).getByLabel(/^Tên/).fill('Chờ kiểm tra');
    await button('Lưu thay đổi').click();
    await button('Đồng bộ ngay').click();
    const warning=page.getByText(status===403?/Máy chủ từ chối ghi/:/Dữ liệu GIS đã thay đổi/);
    await expect(warning.first()).toBeVisible();
    await page.reload();
    await expect(warning.first()).toBeVisible();
    await page.context().setOffline(true);
    await page.context().setOffline(false);
    await page.waitForTimeout(3350);
    assert.equal(attempts.length,1);
    await button('Đồng bộ ngay').click();
    await expect.poll(()=>attempts.length).toBe(2);
    await expect(button('Đồng bộ ngay')).toBeEnabled();
    assert.deepEqual(attempts[0],attempts[1]);
  });
}
