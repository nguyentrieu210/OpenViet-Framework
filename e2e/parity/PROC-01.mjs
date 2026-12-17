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

test('PROC-01 · recent lists only tools that returned a job, survives F5, and help states the scope',async t=>{
  const {page,service,button}=await session(t);
  await register(page);
  await page.route('**/processing/jobs',r=>{
    const b=r.request().postDataJSON(),w=service.layers[0].wire,pin=b.expected_input;
    return r.fulfill({json:{organization_id:w.organization_id,project_id:w.project_id,operation_id:b.operation_id,
      id:crypto.randomUUID(),algorithm_id:b.algorithm_id,output_name:b.output_name,status:'queued',
      created_at:new Date().toISOString(),input_refs:{input_layer_id:b.input_layer_id,input_source_id:pin.source_id,
        input_content_revision:pin.content_revision,input_schema_revision:pin.schema_revision}}});
  });
  await button('Công cụ PostGIS').click();
  const d=page.locator('.ovg-process'),group=d.getByLabel('Nhóm công cụ');
  await group.selectOption('recent');
  await expect(d.locator('aside button')).toHaveCount(0);
  await group.selectOption('all');
  await expect(d.locator('aside button')).toHaveText(['Tạo vùng đệm','Phân cụm DBSCAN']);
  const help=d.locator('details').filter({hasText:'Hướng dẫn'});
  await help.locator('summary').click();
  await expect(help).toContainText('kể cả phần chưa tải');
  await expect(help).toContainText('Lớp gốc được giữ nguyên');
  await button('Xem kế hoạch').click();
  await button('Chạy 1 tác vụ').click();
  await expect(d.getByText('Đang chờ',{exact:true})).toHaveCount(1);
  await button('Thêm công cụ').click();
  await group.selectOption('recent');
  await expect(d.locator('aside button')).toHaveText(['Tạo vùng đệm']);
  await page.reload();await button('Công cụ PostGIS').click();
  await group.selectOption('recent');
  await expect(d.locator('aside button')).toHaveText(['Tạo vùng đệm']);
});
