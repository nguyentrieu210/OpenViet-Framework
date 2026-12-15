import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function properties(page,title){
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  await name.dblclick();
  await dlg.getByRole('button',{name:title,exact:true}).click();
  return dlg;
}

import {related,cell,checkForm,profile} from '../../packages/workbench/src/gis/layerProfiles.ts';
test('STYLE-07 · invalid targets, schema changes, false, zero, null and extra form constraints',()=>{
  const field={id:'x',name:'Mã',type:'text',nullable:true};
  const meta={id:'a',projectId:'p',organizationId:'o',readable:true,fields:[field]};
  const relation={target:'b',local:'x',foreign:'x',source:'s',schema:'v1'};
  const row={meta,ref:{display:{profile:{relation,required:['x'],action:'http://invalid.local/'}}}};
  const target={...meta,id:'b',sourceId:'s',schemaRevision:'v1'};
  assert.ok(related(row,[{meta:target}]));
  for(const patch of [{readable:false},{projectId:'q'},{organizationId:'z'},{schemaRevision:'v2'},{sourceId:'s2'}]){
    assert.equal(related(row,[{meta:{...target,...patch}}]),undefined);
  }
  assert.equal(profile(row).action,'');
  for(const x of [null,'','   ']){
    assert.equal(cell({x},'x'),null);
    assert.throws(()=>checkForm(row,{x},new Set(['y'])));
  }
  for(const x of [0,false,' A '])assert.equal(cell({x},'x'),x);
});
test('STYLE-07 · one-to-many query pinned to current target, no write on selection',async t=>{
  const {page,button,service}=await session(t);
  const {wire}=service.layers[1];
  let calls=0;
  await page.route('**/layers/'+wire.id+'/query',route=>{
    const body=route.request().postDataJSON();
    calls++;
    assert.deepEqual(body.attribute_filter,{field:'name',op:'eq',value:'Mốc A'});
    assert.equal(body.expected_content_revision,wire.source.content_revision);
    const ids=['z1','z2'];
    return route.fulfill({json:{items:ids.map(feature_id=>({feature_id,attributes:{name:'Mốc A'},geometry:null})),
      total_count:2,offset:0,limit:100,has_more:false,query_fingerprint:'b'.repeat(64),selection_feature_ids:ids,
      attribute_only:true,stored_crs:4326,layer_id:wire.id,source_id:wire.source.id,
      content_revision:wire.source.content_revision,schema_revision:wire.source.schema_revision}});
  });
  const dlg=await properties(page,'Trường dữ liệu');
  await dlg.getByText('Biểu mẫu và liên kết',{exact:true}).click();
  await expect(dlg.getByLabel('Bắt buộc Tên')).toBeDisabled();
  await dlg.getByLabel('Lớp liên kết').selectOption(wire.id);
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await button('Lưu bản đồ').click();await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await page.locator('[data-tree-layer]').first().click();
  await button('Bảng thuộc tính').click();
  await page.locator('.ovg-table').getByRole('button',{name:'a',exact:true}).click();
  const rel=page.locator('.gis-inspect .ovg-relations');
  await expect(rel).toContainText('Ranh giới');
  assert.equal(calls,0);
  await rel.locator('summary').first().click();
  await expect(rel).toContainText('2 bản ghi liên kết');
  await expect(rel.locator('details')).toHaveCount(2);
  assert.equal(calls,1);
  assert.equal(service.writes.length,0);
});
