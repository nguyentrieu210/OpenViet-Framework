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

test('OUTPUT-08 · project configuration, compressed and XML, reject stale version, macro and changed permissions',async t=>{
  const {page,button,service}=await session(t);
  await expect(page.locator('[data-tree-layer]').first()).toBeVisible();
  const {crs,panel}=await settings(page,button);
  await crs.selectOption('5899');await save(page,button);
  await panel.locator('summary').filter({hasText:'Trao đổi cấu hình QGIS'}).click();
  const box=panel.locator('.ovg-qgis-project');
  const upload=(name,buffer)=>box.getByLabel('Cấu hình QGIS').setInputFiles({name,mimeType:'application/octet-stream',buffer});
  const files={};
  for(const ext of ['qgs','qgz']){
    await button('Xuất '+ext.toUpperCase()).click();
    await expect(box).toContainText('lớp trống');
    const [file]=await Promise.all([page.waitForEvent('download'),button('Tải cấu hình').click()]);
    const data=await readFile(await file.path());files[ext]=data;
    if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,'ov.'+ext),data,{flag:'wx'});
    await upload('ov.'+ext,data);await expect(button('Áp dụng vào bản nháp')).toBeEnabled();await box.getByText('Bỏ qua').click();
  }
  const xml=files.qgs.toString();
  assert.ok(!xml.includes('Mốc A')&&!xml.includes('Mốc B')&&!xml.includes('http'));
  assert.match(xml,/<projectCrs><spatialrefsys><srsid>60151<\/srsid><authid>EPSG:5899/);
  assert.ok(xml.includes('<ProjectionsEnabled type="int">1</ProjectionsEnabled>'));
  if(process.env.OVF_QGIS_RETURN_DIR){
    for(const ext of ['qgs','qgz']){
      const file=await readFile(join(process.env.OVF_QGIS_RETURN_DIR,'returned.'+ext));
      await upload('real.'+ext,file);
      await expect(box).toContainText('EPSG:9210 · 2 lớp');
      await box.getByText('Bỏ qua').click();
    }
  }
  await upload('macro.qgs',Buffer.from(xml.replace('</qgis>','<macros/></qgis>')));
  await expect(box.getByRole('alert')).toContainText('macro');
  await upload('other.qgs',Buffer.from(xml.replace(service.projects[0].id,crypto.randomUUID())));
  await expect(box.getByRole('alert')).toContainText('Khác dự án');
  await upload('update.qgs',Buffer.from(xml.replace('EPSG:5899','EPSG:9210')));
  await button('Áp dụng vào bản nháp').click();await expect(crs).toHaveValue('9210');
  await save(page,button);await upload('old.qgz',files.qgz);
  await expect(box.getByRole('alert')).toContainText('phiên bản');
  await button('Xuất QGS').click();
  service.layers[1].wire.capabilities.find(c=>c.name==='export').actor_authorized=false;
  await button('Tải cấu hình').click();
  await expect(box.getByRole('alert')).toBeVisible();
});
