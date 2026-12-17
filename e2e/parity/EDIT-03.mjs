import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('EDIT-03 · interrupted commit keeps a locked draft until a matching receipt is found',async t=>{
  const {page,button,service,find}=await session(t);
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
  await expect(button('Đối soát')).toBeEnabled({timeout:12000});
  assert.equal(body.operations[0].properties.name,'Điểm mới');
  await expect(page.locator('.gis-inspect h3')).toHaveText('Điểm mới');
  await expect(button('Tải bản nháp')).toBeEnabled();
  await expect(button('Đồng bộ ngay')).toHaveCount(0);
  await button('Đối soát').click();
  await expect(page.getByText(/Chưa xác nhận được giao dịch/)).toBeVisible();
  assert.equal(writes,1);
  await page.reload();
  await expect(button('Đối soát')).toBeEnabled();
  await expect(button('Đồng bộ ngay')).toHaveCount(0);
  // Leaving for the project list and reopening keeps the held batch without a resend.
  await (await find('mở dự án')).first().click();
  await page.locator('.ovg-welcome button').filter({hasText:service.projects[0].name}).click();
  await expect(button('Đối soát')).toBeEnabled();
  await expect(button('Đồng bộ ngay')).toHaveCount(0);
  assert.equal(writes,1);
  await page.route('**/sources/*/changesets?limit=200',r=>r.fulfill({status:404,json:{}}),{times:1});
  await button('Đối soát').click();
  await expect(button('Đối soát')).toBeEnabled();
  await expect(button('Đồng bộ ngay')).toHaveCount(0);
  assert.equal(writes,1);
  wire.access_actions=['export'];
  ready=true;await button('Đối soát').click();
  await expect(button('Bỏ lô')).toHaveCount(0);assert.equal(writes,1);
});

for(const permission of ['read','create','export']){
  test('EDIT-03 · permission revoked with open form · '+permission,async t=>{
    const {page,service,button}=await session(t);
    const row=service.layers[0].wire;
    await button('Chỉnh sửa Điểm khảo sát').click();
    await page.getByTestId('gis-map-canvas').click({position:{x:220,y:205}});
    const dialog=page.getByRole('dialog',{name:'Đối tượng mới'});
    await dialog.getByLabel(/^Tên/).fill('Nháp thử quyền');
    if(permission==='create')row.access_actions=['attributes','export'];
    else row.capabilities.find(c=>c.name===(permission==='read'?'feature_read':'export')).actor_authorized=false;
    let writes=0,downloads=0;
    page.on('download',()=>downloads++);
    await page.route('**/changesets',r=>{writes++;return r.abort()});
    await button('Lưu thay đổi').click();
    await expect(button('Bỏ lô')).toBeVisible();
    if(permission==='export'){
      await button('Tải bản nháp').click();
      await expect(page.getByText(/Không có quyền xuất bản nháp/)).toBeVisible();
      await expect(button('Tải bản nháp')).toBeDisabled();
    }else{
      await button('Đồng bộ ngay').click();
      const warning=page.getByText(permission==='read'?/Không còn quyền đọc lớp/:/Quyền chỉnh sửa đã thay đổi/);
      await expect(warning.first()).toBeVisible();
      if(permission==='read'){
        await expect(button('Đồng bộ ngay')).toBeDisabled();
        await expect(button('Tải bản nháp')).toBeDisabled();
        await expect(page.locator('.gis-inspect h3')).toHaveCount(0);
      }else{
        await expect(button('Tải bản nháp')).toBeEnabled();
        row.access_actions=undefined;
        await page.reload();
        await expect(warning.first()).toBeVisible();
        await page.waitForTimeout(3400);
      }
    }
    assert.equal(writes,0);
    assert.equal(downloads,0);
  });
}
