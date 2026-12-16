import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {metadata,colorize,rasterForm,native} from '../../packages/workbench/src/gis/raster.ts';

const item={id:crypto.randomUUID(),name:'Cao độ 02',width:8,height:8,bands:3,output_bands:1,epsg:32648,method:'band',
  stats:{min:0,max:100,mean:40,std:3,valid:60,nodata:4},legend:[0,100],bounds:[105,10,107,12],maxzoom:12,tile_count:8,byte_size:3000};
test('PROC-07 · metadata and palette preserve NoData and never convert RGB to scalar',()=>{
  assert.equal(metadata(item),item);
  assert.throws(()=>metadata({...item,width:7}));assert.throws(()=>metadata({...item,bounds:[106,20,101,12]}));
  const bytes=new Uint8ClampedArray([0,0,0,0,255,255,255,255,0,0,0,255]);
  const paint={...native(item),palette:'elevation'};
  colorize(bytes,{...item,method:'rgb'},paint);assert.equal(bytes[4],255);
  colorize(bytes,item,paint);
  assert.deepEqual([...bytes],[0,0,0,0,248,246,235,255,20,79,115,255]);
});
test('PROC-07 · project raster overlays the active map using authenticated tiles with no key in URL',async t=>{
  const {page,button}=await session(t);
  let hits=0;
  const png=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]),'base64');
  await page.route('**/raster/layers',r=>r.fulfill({json:{items:[item]}}));
  await page.route('**/raster/layers/**/tiles/**',r=>{
    const req=r.request();
    assert.equal(new URL(req.url()).search,'');
    assert.equal(req.headers().authorization,'Bearer test-session');hits++;
    return r.fulfill({body:png,contentType:'image/png'});
  });
  await button('Xử lý').click();await page.getByRole('menuitem',{name:'Raster và nắn tọa độ'}).click();
  const dialog=page.locator('dialog.ovg-raster');
  await expect(dialog.getByText(/NoData 4/)).toBeVisible();
  await dialog.getByLabel('Bảng màu').selectOption('elevation');
  await button('Hiện trên bản đồ').click();
  await expect(page.locator('[data-raster] image').first()).toBeAttached();
  assert.ok(hits>0);
  await button('Xử lý').click();await page.getByRole('menuitem',{name:'Raster và nắn tọa độ'}).click();
  await button('Ẩn lớp').click();await expect(page.locator('[data-raster]')).toHaveCount(0);
});
