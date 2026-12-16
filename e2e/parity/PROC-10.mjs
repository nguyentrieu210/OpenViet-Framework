import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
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
