import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(id,c,next){return next(id==='./processing'?id+'.ts':id,c)}});
const {alias,available,append,prepare,readLog,reserve,resolveLog,validate}=await import('../../packages/workbench/src/gis/processingQueue.ts');
hook.deregister();
import {expect} from '@playwright/test';
import {session} from './session.mjs';
const buffer={provider_id:'openvietgis',provider_name:'Lõi GIS',id:'buffer',name:'Buffer',category:'vector',capabilities:['vector.read'],
  required_inputs:['input_layer_id'],parameters_schema:{distance_meters:{type:'number',min:1,max:200}}};
const register=async page=>page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[buffer,{...buffer,id:'dbscan',name:'DBSCAN'}]}}));

test('PROC-01 · provider and alias discovery, favorite persists, read restrictions win',async t=>{
  const {page,service,button}=await session(t);
  await register(page);await button('Công cụ PostGIS').click();
  const d=page.locator('.ovg-process');
  await d.getByLabel('Tìm công cụ').fill('loi gis BUFFER');
  await expect(d.locator('aside button')).toHaveCount(1);
  await d.getByLabel('Yêu thích',{exact:true}).click();
  await page.reload();await button('Công cụ PostGIS').click();
  await d.getByLabel('Nhóm công cụ').selectOption('star');
  await expect(d.locator('aside button')).toHaveText('Tạo vùng đệm');
  service.readOnly=true;await page.reload();await button('Công cụ PostGIS').click();
  await expect(d.locator('section')).toContainText('Cần quyền sửa dự án');
  await expect(d.locator('form')).toHaveCount(0);
});
