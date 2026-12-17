import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {planEdit} from '../../packages/workbench/src/gis/tablePlan.ts';

test('TABLE-05 · keyed paste rejects invalid rows, duplicate IDs and partial edits before submitting',()=>{
  const layer={readable:true,canAttributes:true,fields:[{id:'n',type:'decimal',nullable:true,name:'Giá'}]};
  const rows=['a','b'].map(id=>({id,properties:{n:'5'}}));
  const edit=s=>planEdit(layer,rows,'n',s,'paste');
  assert.throws(()=>edit('a\t1\nb\tNaN'),/#b/);
  assert.throws(()=>edit('a\t1\na\t2'),/Dòng 2/);
  assert.throws(()=>edit('a\t1'),/#b/);
  assert.throws(()=>planEdit(layer,Array(2001).fill(rows[0]),'n','1','value'),/2.000/);
  assert.throws(()=>planEdit({...layer,canAttributes:false},rows,'n','1','value'));
  assert.deepEqual(edit('b\t12345678901234567890,67\na\t-1.25').map(r=>r.after),['-1.25','12345678901234567890.67']);
  assert.deepEqual(rows.map(r=>r.properties.n),['5','5']);
  assert.deepEqual(planEdit(layer,rows,'n','','null').map(r=>r.after),[null,null]);
});

test('TABLE-05 · preview, edit one, virtual column, batch snapshot, lost receipt cannot replay',async t=>{
  const {page,service,button}=await session(t);
  const {wire,items}=service.layers[0],s=wire.source;
  let posts=0,body;
  await page.route('**/layers/'+wire.id+'/query',route=>route.fulfill({json:{
    layer_id:wire.id,source_id:s.id,stored_crs:4326,content_revision:s.content_revision,schema_revision:s.schema_revision,
    attribute_only:true,items:items.map(r=>({...r,geometry:null})),selection_feature_ids:['a','b'],query_fingerprint:'c'.repeat(64),
    total_count:2,offset:0,limit:100,has_more:false}}));
  await page.route('**/sources/'+s.id+'/changesets',route=>{posts++;body=route.request().postDataJSON();return route.abort()});
  await page.locator('.gis-layer button[title="Điểm khảo sát"]').click();
  await button('Bảng thuộc tính').click();await button('Truy vấn toàn lớp').click();
  const table=page.locator('.ovg-query'),modal=page.locator('dialog.ovg-sheet[open]');
  await button('Sửa dòng a').click();
  await modal.getByLabel('Giá trị mới').fill('Thử');
  await button('Xem trước').click();await expect(modal.locator('tbody')).toContainText('Thử');
  await modal.press('Escape');assert.equal(posts,0);
  await button('Trường ảo').click();await modal.getByLabel('Tên trường ảo').fill('Tổng');
  await modal.getByLabel('Biểu thức số').fill('0.1 + 0.2');
  await button('Hiện cột').click();
  await expect(table.locator('tbody tr').first().locator('td').last()).toHaveText('0.3');
  await button('Thống kê').click();await button('Tính thống kê').click();
  await expect(modal.locator('td')).toHaveText('2');await modal.press('Escape');
  for(const id of ['a','b'])await table.getByLabel('Chọn dòng '+id,{exact:true}).check();
  await button('Sửa đã chọn').click();await modal.getByLabel('Cách nhập').selectOption('paste');
  await modal.locator('textarea').fill('b\tNhà B\na\tNhà A');
  await button('Xem trước').click();await expect(modal.locator('tbody tr')).toHaveCount(2);
  await button('Ghi 2 thay đổi').click();
  await expect(button('Kiểm tra lịch sử')).toBeVisible();
  assert.equal(posts,1);assert.equal(body.base_content_revision,s.content_revision);
  assert.deepEqual(body.operations.map(r=>[r.feature_id,r.properties.name]),[['a','Nhà A'],['b','Nhà B']]);
  assert.ok(body.operations.every(r=>r.op_type==='update'&&!('geometry' in r)&&Object.keys(r.properties).length===1));
  await expect(button('Ghi 2 thay đổi')).toHaveCount(0);
  await modal.press('Escape');assert.equal(posts,1);
});

import {GisClient,isReversal,reversalMode} from '../../packages/workbench/src/gis/api.ts';
test('TABLE-05 · linked restore checks revision, permission and details, never replays geometry',async()=>{
  const id=()=>crypto.randomUUID(),base='a'.repeat(64),result='b'.repeat(64);
  const layer={readable:true,editable:true,canAttributes:true,fields:[{id:'n',nullable:false}],
    organizationId:id(),projectId:id(),sourceId:id(),contentRevision:result,schemaRevision:base};
  const entry={...layer,id:id(),operation:id(),result,base,reverts:null,count:1,summary:'Sửa bảng thuộc tính'};
  const geo={type:'Point',coordinates:[1,2]};
  const op={op_type:'update',ordinal:0,feature_id:'u',before_properties:{n:1},after_properties:{n:2},
    before_geometry:geo,after_geometry:geo};
  const wire={id:entry.id,status:'committed',operation_id:entry.operation,organization_id:layer.organizationId,
    project_id:layer.projectId,source_id:layer.sourceId,reverted_from_changeset_id:null,operation_count:1,
    summary:entry.summary,created_at:new Date().toISOString(),actor_display_snapshot:'Test',operations:[op],
    base_content_revision:base,resulting_content_revision:result};
  let writes=0,detail=wire,want={n:1},receipt;
  const client=new GisClient(async(path,init)=>{
    if(path.endsWith('/auth/csrf'))return Response.json({token:'dev'});
    if(init.method==='GET')return Response.json(detail);
    writes++;
    assert.ok(path.endsWith('/sources/'+layer.sourceId+'/changesets'));
    const body=JSON.parse(init.body);
    assert.deepEqual(body.operations,[{op_type:'update',feature_id:'u',properties:want}]);
    assert.equal(body.base_content_revision,detail.resulting_content_revision);
    receipt={...detail,id:id(),summary:body.summary,operation_id:body.operation_id,base_content_revision:body.base_content_revision,
      resulting_content_revision:id().replaceAll('-','').repeat(2),operations:[{...op,before_properties:detail.operations[0].after_properties,after_properties:want}]};
    return Response.json(receipt);
  });
  await assert.rejects(client.reverse({...layer,canAttributes:false},entry,id()),e=>e.status===403);
  await assert.rejects(client.reverse({...layer,contentRevision:base},entry,id()),e=>e.status===409);
  op.after_geometry={...geo,coordinates:[2,3]};
  await assert.rejects(client.reverse(layer,entry,id()),e=>e.status===422);
  op.after_geometry=geo;op.before_properties={};
  await assert.rejects(client.reverse(layer,entry,id()),e=>e.status===422);
  op.before_properties={n:1};assert.equal(writes,0);
  const token=id(),row=await client.reverse(layer,entry,token);
  assert.equal(writes,1);assert.equal(row.reverts,null);
  assert.ok(isReversal(row,entry,token));assert.equal(reversalMode(row),'REDO');
  assert.ok(!isReversal(row,entry,id()));assert.ok(!isReversal({...row,summary:'UNDO_TABLE · '+id()},entry,token));
  // Redo reverses the restore itself: attributes only, pinned to the restore result, receipt checked again.
  detail=receipt;want={n:2};
  await assert.rejects(client.reverse(layer,row,id()),e=>e.status===409);
  const again=id(),redo=await client.reverse({...layer,contentRevision:row.result},row,again);
  assert.equal(writes,2);assert.equal(redo.summary,'REDO_TABLE · '+row.id);assert.equal(redo.base,row.result);
  assert.ok(isReversal(redo,row,again));assert.equal(reversalMode(redo),'UNDO');
});
