import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {readFile} from 'node:fs/promises';
import {timeline} from '../../packages/workbench/src/gis/timeSeries.ts';
test('PROC-10 · empty intervals and times with offsets',()=>{
  const plan=timeline([{properties:{t:'2026-02-01T08:00:00+07:00'}}],'t',
    {from:'2026-02-01T00:00:00Z',until:'2026-02-01T03:00:00Z',minutes:60,endField:''});
  assert.deepEqual(plan.frames.map((_,i)=>plan.at(i).length),[0,1,0]);
});
test('PROC-10 · unique UTC observations, speed and time zone on a project raster',async t=>{
  const {button,page}=await session(t);
  const item={name:'Ảnh A',width:8,height:8,bands:1,epsg:4326,method:'band',stats:{min:0,max:2,valid:62,nodata:2,mean:1,std:1},
    bounds:[105,10,107,12],maxzoom:10,tile_count:1,byte_size:512,legend:[0,2]};
  const items=['Ảnh A','Ảnh B'].map(name=>({...item,name,id:crypto.randomUUID()}));
  await page.route('**/raster/layers',r=>r.fulfill({json:{items}}));
  await page.route('**/raster/layers/**/tiles/**',r=>r.fulfill({status:404}));
  await button('Xem').click();await page.getByRole('menuitem',{name:'Bản đồ theo thời gian'}).click();
  await button('Chuỗi raster').click();
  const panel=page.locator('.ovg-review-panel').filter({hasText:'Chuỗi raster'});
  await panel.locator('summary').click();
  await panel.locator('details').evaluate(d=>d.open=true);
  await panel.getByLabel('Ảnh A',{exact:true}).fill('2026-01-03T00:00');
  await panel.locator('details').evaluate(d=>d.open=true);
  await panel.getByLabel('Ảnh B',{exact:true}).fill('2026-01-01T00:00');
  await panel.getByLabel('Tốc độ phát').selectOption('4');
  await panel.getByLabel('Múi hiển thị').selectOption('Asia/Ho_Chi_Minh');
  await expect(panel.locator('time')).toContainText('07:00:00');
  await panel.getByRole('button',{name:'Phát',exact:true}).click();
  await expect(panel.locator('time')).toHaveAttribute('datetime','2026-01-03T00:00:00.000Z');
});
test('PROC-10 · vector frames export as UTC-named SVGs with the empty gap, whatever the display zone',async t=>{
  const {button,page,service}=await session(t);
  const row=service.layers[0],schema=row.wire.source.schema;
  row.wire.source.schema={...schema,fields:[...schema.fields,{field_id:'at',name:'Thời điểm',type:'timestamp',nullable:true,ordinal:1}]};
  row.items[0].attributes.at='2026-01-01T07:30:00+07:00';
  row.items[1].attributes.at='2026-01-03T12:00:00Z';
  await page.reload();
  await button('Xem').click();await page.getByRole('menuitem',{name:'Bản đồ theo thời gian'}).click();
  const panel=page.locator('.ovg-review-panel').filter({hasText:'Lớp thời gian'});
  await panel.getByRole('button',{name:'Khoảng tùy chọn'}).click();
  await expect(panel.locator('output')).toContainText('1/2 đối tượng');
  await panel.getByLabel('Khung thời gian').fill('1');
  await expect(panel.locator('output')).toContainText('0/2 đối tượng');
  await panel.getByLabel('Múi hiển thị').selectOption('Asia/Ho_Chi_Minh');
  await expect(panel.locator('time')).toContainText('07:00:00');
  const [file]=await Promise.all([page.waitForEvent('download'),panel.getByRole('button',{name:'Xuất khung SVG'}).click()]);
  assert.equal(file.suggestedFilename(),'khung-UTC.zip');
  const zip=await readFile(await file.path());
  // Frames are stored uncompressed, so names and SVG titles are plain bytes.
  assert.deepEqual([...new Set(zip.toString('latin1').match(/[\d-]+T[\d-]+\.\d{3}Z\.svg/g))],
    ['2026-01-01T00-00-00.000Z.svg','2026-01-02T00-00-00.000Z.svg','2026-01-03T00-00-00.000Z.svg']);
  for(const day of ['01','02','03'])assert.ok(zip.toString('utf8').includes('Điểm khảo sát · 2026-01-'+day+'T00:00:00.000Z'));
});
