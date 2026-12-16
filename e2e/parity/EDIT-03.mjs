import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('EDIT-03 · interrupted commit keeps a locked draft until a matching receipt is found',async t=>{
  const {page,button,service}=await session(t);
  const {wire}=service.layers[0],id=crypto.randomUUID();
  let body,writes=0,ready=false;
  await page.route('**/sources/'+wire.source.id+'/changesets',route=>{
    body=route.request().postDataJSON();writes++;return route.abort();
  });
  const receipt=()=>({organization_id:wire.organization_id,project_id:wire.project_id,
    source_id:wire.source.id,id,operation_id:body.operation_id,status:'committed',
    base_content_revision:body.base_content_revision,resulting_content_revision:'c'.repeat(64),
    created_at:new Date().toISOString(),operation_count:1,summary:body.summary,
    actor_display_snapshot:'Test',reverted_from_changeset_id:null,operations:[]});
  await page.route('**/sources/*/changesets?limit=200',r=>r.fulfill({json:{items:ready?[receipt()]:[]}}));
  await page.route('**/changesets/'+id,r=>{
    const op=body.operations[0];
    return r.fulfill({json:{...receipt(),operations:[{ordinal:0,feature_id:op.feature_id,op_type:op.op_type,
      before_properties:null,before_geometry:null,after_properties:op.properties,after_geometry:op.geometry}]}});
  });
  const create=async()=>{
    await button('Chỉnh sửa Điểm khảo sát').click();
    await page.getByTestId('gis-map-canvas').click({position:{x:220,y:200}});
    await expect(page.getByRole('dialog',{name:'Đối tượng mới'})).toBeVisible();
  };
  const dlg=page.getByRole('dialog',{name:'Đối tượng mới'}),name=dlg.getByLabel(/^Tên/);
  await create();await name.fill('Bỏ nháp');await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);assert.equal(writes,0);
  await create();await name.fill('Điểm mới');await button('Lưu thay đổi').click();
  await expect(dlg).toHaveCount(0);
  await button('Đồng bộ ngay').click();
  const verify=button('Đối soát');
  await expect(verify).toBeEnabled();
  assert.equal(writes,1);
  assert.equal(body.operations[0].properties.name,'Điểm mới');
  await verify.click();
  await expect(page.getByText(/Chưa xác nhận được giao dịch/)).toBeVisible();
  await expect(page.locator('.gis-inspect h3')).toHaveText('Điểm mới');
  await expect(button('Đồng bộ ngay')).toHaveCount(0);
  await expect(button('Tải bản nháp')).toBeEnabled();
  assert.equal(writes,1);
  ready=true;await verify.click();
  await expect(button('Bỏ lô')).toHaveCount(0);
  assert.equal(writes,1);
});
