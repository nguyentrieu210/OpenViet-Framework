import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('TABLE-01 · keep selection across pages and forms, search last row and clear across views',async t=>{
  const {page,service,button}=await session(t);
  const {wire,items}=service.layers[0];
  const records=items.concat(Array.from({length:99},(_,i)=>({feature_id:'p'+i,attributes:{name:i===98?'Đồi Cừu':'Đồi '+i}})));
  const hash='b'.repeat(64);
  let calls=0;
  await page.route('**/layers/'+wire.id+'/query',route=>{
    const req=route.request(),body=req.postDataJSON();
    calls++;
    assert.equal(req.method(),'POST');
    assert.ok(req.headers()['x-openvietgis-csrf']);
    assert.equal(body.expected_content_revision,wire.source.content_revision);
    if(body.offset)assert.equal(body.expected_query_fingerprint,hash);
    const rows=records.filter(f=>!body.attribute_filter||f.attributes.name.includes(body.attribute_filter.value));
    const offset=body.offset,chunk=rows.slice(offset,offset+100).map(r=>({...r,geometry:null}));
    return route.fulfill({json:{items:chunk,total_count:rows.length,offset,limit:100,has_more:offset+chunk.length<rows.length,
      query_fingerprint:hash,selection_feature_ids:chunk.map(r=>r.feature_id),attribute_only:true,stored_crs:4326,layer_id:wire.id,
      source_id:wire.source.id,content_revision:wire.source.content_revision,schema_revision:wire.source.schema_revision}});
  });
  await page.locator('.gis-layer button[title="Điểm khảo sát"]').click();
  await button('Bảng thuộc tính').click();
  await page.locator('.ovg-table').getByLabel('Chọn dòng a',{exact:true}).check();
  await button('Truy vấn toàn lớp').click();
  const table=page.locator('.ovg-query');
  await expect(table.getByLabel('Chọn dòng a',{exact:true})).toBeChecked();
  await button('Trang sau').click();
  await expect(table).toContainText('101–101 / 101');
  await expect(table).toContainText('Đồi Cừu');
  await button('Dạng phiếu').click();
  await expect(table.locator('dd')).toHaveText('Đồi Cừu');
  await button('Trang trước').click();
  await expect(table.getByLabel('Chọn dòng a',{exact:true})).toBeChecked();
  await button('Bỏ chọn (1)').click();
  await expect(table.getByLabel('Chọn dòng a',{exact:true})).not.toBeChecked();
  await table.getByLabel('Trường lọc').selectOption('name');
  await table.getByLabel('Giá trị lọc').fill('Cừu');
  await button('Truy vấn').click();
  await expect(table.locator('dd')).toHaveText('Đồi Cừu');
  await expect(table.locator('output')).toHaveText('1–1 / 1');
  assert.equal(calls,4);
  await button('‹ Đã tải').click();
  await expect(page.locator('.ovg-table').getByLabel('Chọn dòng a',{exact:true})).not.toBeChecked();
});

test('TABLE-01 · a map pick stays checked across query pages and clearing one place clears the other',async t=>{
  const {page,service,button}=await session(t);
  const {wire,items}=service.layers[0],s=wire.source;
  const records=items.concat(Array.from({length:99},(_,i)=>({feature_id:'p'+i,attributes:{name:'Đồi '+i}})));
  await page.route('**/layers/'+wire.id+'/query',route=>{
    const {offset}=route.request().postDataJSON(),chunk=records.slice(offset,offset+100).map(r=>({...r,geometry:null}));
    return route.fulfill({json:{items:chunk,total_count:records.length,offset,limit:100,has_more:offset+chunk.length<records.length,
      query_fingerprint:'e'.repeat(64),selection_feature_ids:chunk.map(r=>r.feature_id),attribute_only:true,stored_crs:4326,
      layer_id:wire.id,source_id:s.id,content_revision:s.content_revision,schema_revision:s.schema_revision}});
  });
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){return type.startsWith('webgl')?null:original.call(this,type,...args)};
  });
  await page.reload();
  const welcome=page.locator('.ovg-welcome button').filter({hasText:service.projects[0].name});
  await expect(welcome.or(page.locator('.gis-layer').first()).first()).toBeVisible();
  if(await welcome.isVisible())await welcome.click();
  await button('Nhận diện tất cả lớp').click();
  const dot=page.getByTestId('gis-map-canvas').locator('[data-feature-id=a]');
  await expect(dot).toHaveCount(1);
  const box=await dot.boundingBox();
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
  const picked=page.locator('.ovg-picked span');
  await expect(picked).toHaveText('Đã chọn 2 · 2 lớp');
  await expect(page.locator('.gis-layer[data-active=true] button[title="Điểm khảo sát"]')).toHaveCount(1);
  await button('Bảng thuộc tính').click();await button('Truy vấn toàn lớp').click();
  const table=page.locator('.ovg-query'),row=table.getByLabel('Chọn dòng a',{exact:true});
  await expect(row).toBeChecked();
  await button('Trang sau').click();await expect(table.locator('output')).toHaveText('101–101 / 101');
  await button('Trang trước').click();await expect(row).toBeChecked();
  await button('Bỏ chọn (1)').click();
  await expect(row).not.toBeChecked();await expect(picked).toHaveText('Đã chọn 1');
  await row.check();await expect(picked).toHaveText('Đã chọn 2 · 2 lớp');
  await page.locator('.ovg-picked').getByRole('button',{name:'Bỏ chọn',exact:true}).click();
  await expect(row).not.toBeChecked();await expect(page.locator('.ovg-picked')).toHaveCount(0);
});
