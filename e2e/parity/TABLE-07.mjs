import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {columns,delimited} from '../../packages/workbench/src/gis/tablePlan.ts';

test('TABLE-07 · only visible allowed fields and spreadsheet-safe delimited values',()=>{
  const fields=[{id:'name',type:'text',name:'Tên'},{id:'n',type:'decimal',name:'Giá'},{id:'other',name:'Ẩn'}];
  const layout=columns(JSON.stringify([{id:'n',width:10000},{id:'secret'},{id:'n'},{id:'name',width:1},{id:'other',hidden:true}]),fields);
  assert.deepEqual(layout.map(c=>[c.id,c.width]),[['n',600],['name',70],['other',150]]);
  assert.equal(columns('invalid',fields).length,3);
  const rows=[{id:'a',properties:{n:'-5.25',name:' =cmd\nA',other:'hidden',secret:'hidden'}}];
  const layer={readable:true,canExport:true,fields};
  const tsv=delimited(layer,layout,rows,false);
  assert.equal(tsv,"FID\tGiá\tTên\r\na\t-5.25\t' =cmd A");
  assert.equal(delimited(layer,layout,rows,true).includes('hidden'),false);
  assert.throws(()=>delimited({...layer,canExport:false},layout,rows,true));
  assert.throws(()=>delimited(layer,layout,[{id:'a',properties:{}}],false));
});

test('TABLE-07 · column width and visibility persist per account, project, layer and schema after reload',async t=>{
  const {page,service,button,open}=await session(t);
  const {wire,items}=service.layers[0],s=wire.source;
  await page.route('**/layers/'+wire.id+'/query',route=>route.fulfill({json:{
    layer_id:wire.id,source_id:s.id,stored_crs:4326,content_revision:s.content_revision,schema_revision:s.schema_revision,
    attribute_only:true,items:items.map(r=>({...r,geometry:null})),selection_feature_ids:items.map(r=>r.feature_id),
    query_fingerprint:'f'.repeat(64),total_count:items.length,offset:0,limit:100,has_more:false}}));
  const table=page.locator('.ovg-query'),modal=page.locator('dialog.ovg-sheet[open]'),head=table.locator('thead th');
  const show=async()=>{
    await page.locator('.gis-layer button[title="Điểm khảo sát"]').click();
    if(!await button('Truy vấn toàn lớp').isVisible())await button('Bảng thuộc tính').click();
    await button('Truy vấn toàn lớp').click();await expect(table.locator('tbody tr')).toHaveCount(2);
  };
  await show();
  await button('Cột').click();await modal.getByLabel('Độ rộng Tên').fill('320');
  await modal.getByRole('button',{name:'Áp dụng',exact:true}).click();
  await expect(head.nth(2)).toHaveAttribute('style',/width: 320px/);
  await open();await show();
  await expect(head.nth(2)).toHaveAttribute('style',/width: 320px/);
  await button('Cột').click();await modal.getByLabel('Tên',{exact:true}).uncheck();
  await modal.getByRole('button',{name:'Áp dụng',exact:true}).click();
  await expect(head).toHaveCount(2);
  const keys=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes(':columns:')));
  assert.equal(keys.length,1);
  for(const part of [wire.project_id,wire.organization_id,wire.id,s.schema_revision])assert.ok(keys[0].includes(part),part);
});
