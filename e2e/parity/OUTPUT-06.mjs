import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
async function settings(page,button){
  const panel=page.locator('.ovg-doc');
  if(!await panel.isVisible()){
    await button('Dự án').click();
    await page.getByRole('menuitem',{name:'Cấu hình dự án',exact:true}).click();
  }
  const crs=panel.getByLabel('Hệ tọa độ dự án');
  await expect(crs).toBeEnabled();
  return {panel,crs};
}
async function save(page,button){
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
}

import {catalog,conversion,exchange,projectCode,outside} from '../../packages/workbench/src/gis/displayCrs.ts';
test('OUTPUT-06 · all display projections, explicit zone bounds, map defaults and reference coordinates',async()=>{
  assert.equal(exchange.length,25);
  assert.equal(catalog.length,24);
  assert.equal(projectCode([]),4326);
  assert.equal(projectCode([{display:{projectCrs:9210}}]),9210);
  assert.equal(projectCode([{display:{projectCrs:9999}}]),4326);
  const rows=[];
  for(const c of catalog){
    const convert=await conversion(c);
    const lon=c.meridian??106;
    if(c.meridian)assert.ok(outside(c,[lon+(c.tm3?1.51:3.01),15]));
    for(const lat of [10.78,17,21]){
      const point=[lon+.15,lat],output=convert(point);
      assert.ok(output.every(Number.isFinite));
      if(c.code===4326)assert.deepEqual(output,point);
      assert.deepEqual(point,[lon+.15,lat]);
      rows.push({code:c.code,point,output});
    }
  }
  if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,'coords.json'),JSON.stringify(rows),{flag:'wx'});
});
test('OUTPUT-06 · project defaults, independent display override, DXF metre units and WGS84 source',async t=>{
  const {page,button}=await session(t);
  await expect(page.locator('[data-tree-layer]').first()).toBeVisible();
  const {crs,panel}=await settings(page,button);
  await crs.selectOption('5899');
  await expect(panel).toContainText('EPSG:4326');
  await save(page,button);await page.reload();
  const readout=button('Hệ tọa độ hiển thị');
  await expect(readout).toHaveText('EPSG:5899');
  const next=await settings(page,button);
  await expect(next.crs).toHaveValue('5899');
  await button('Hiện theo lớp').click();
  await expect(readout).toHaveText('EPSG:4326');
  await expect(next.crs).toHaveValue('5899');
  await page.locator('[data-tree-layer]').first().click({button:'right'});
  await page.getByRole('menuitem',{name:'Xuất đối tượng…'}).click();
  const dlg=page.getByRole('dialog',{name:'Xuất đối tượng'});
  await dlg.getByLabel('Định dạng').selectOption('dxf');
  const target=dlg.getByLabel('Hệ tọa độ đầu ra');
  await target.selectOption('9205');
  await button('Tải xuống').click();
  await expect(dlg.getByRole('alert')).toContainText('ngoài múi');
  await target.selectOption('5899');
  const [download]=await Promise.all([page.waitForEvent('download'),button('Tải xuống').click()]);
  const data=await readFile(await download.path(),'utf8');
  assert.ok(data.includes('$INSUNITS\r\n70\r\n6'));
  const convert=await conversion(catalog.find(c=>c.code===5899));
  const xy=convert([108.438,11.942]);
  const point=data.match(/POINT\r\n8\r\n0\r\n10\r\n([\d.]+)\r\n20\r\n([\d.]+)/);
  assert.ok(point&&Math.abs(+point[1]-xy[0])<.01&&Math.abs(+point[2]-xy[1])<.01);
});
