import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('EXT-09 · real registry fields and unavailable provider without offering a command',async t=>{
  const {page,button}=await session(t);
  await page.route('**/extensions/**',r=>r.fulfill({json:{items:[]}}));
  await page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[{
    provider_id:'gdal',provider_name:'GDAL',provider_version:'3.10',name:'Warp',category:'raster',id:'warp',available:false,
    required_inputs:['raster'],parameters_schema:{srid:{type:'integer'}},outputs:['GeoTIFF']
  }]}}));
  await button('Xử lý').click();await page.getByRole('menuitem',{name:'Tiện ích GIS'}).click();
  const dialog=page.locator('.ovg-plugins');
  await button('Nhà cung cấp').click();await expect(dialog).toContainText('GRASS · Dự án chưa công bố');
  await dialog.locator('summary').click();for(const s of ['Chưa khả dụng','3.10','GeoTIFF','srid'])await expect(dialog).toContainText(s);
  await dialog.getByRole('searchbox').fill('absent');await expect(dialog).toContainText('0 thuật toán');
});
