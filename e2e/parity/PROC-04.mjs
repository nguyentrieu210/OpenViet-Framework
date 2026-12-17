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

test('PROC-04 · durable reservation contains no field values and fails closed on collision or corruption',()=>{
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
  const r={digest:'a'.repeat(64),operation:crypto.randomUUID(),name:'sensitive'};
  reserve('dev',r,storage);assert.ok(!store.get('dev').includes('sensitive'));
  assert.throws(()=>reserve('dev',{...r,operation:crypto.randomUUID()},storage));
  assert.deepEqual(readLog('other',storage),{});resolveLog('dev',[r.operation],storage);assert.deepEqual(readLog('dev',storage),{});
  store.set('dev','[]');assert.throws(()=>readLog('dev',storage));
});
test('PROC-04 · lost response, F5, inspect, replay the original ID only',async t=>{
  const {page,button,service}=await session(t);
  await register(page);
  const calls=[];
  await page.route('**/processing/jobs',r=>{calls.push(r.request().postDataJSON());return r.abort()});
  await page.route('**/processing/jobs?limit=50',r=>r.fulfill({json:{items:[]}}));
  const d=page.locator('.ovg-process');
  async function stage(){
    await page.locator('.gis-layer button[title="Điểm khảo sát"]').click();
    await button('Công cụ PostGIS').click();await button('Xem kế hoạch').click();
  }
  await stage();await button('Chạy 1 tác vụ').click();
  await expect(button('Đối soát')).toBeEnabled();
  await page.reload();await stage();await expect(button('Đối soát')).toBeEnabled();
  assert.equal(calls.length,1);
  await button('Đối soát').click();await button('Gửi lại cùng mã').click();
  await expect(button('Đối soát')).toBeEnabled();
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
});
test('PROC-04 · cancel a running job, then retry the same job ID and operation from history',async t=>{
  const {page,button,service}=await session(t);
  await register(page);
  const w=service.layers[0].wire,actions=[];
  let job={organization_id:w.organization_id,project_id:w.project_id,id:crypto.randomUUID(),operation_id:crypto.randomUUID(),
    algorithm_id:'buffer',output_name:'Vùng đệm lớn',status:'running',created_at:new Date().toISOString()};
  await page.route('**/processing/jobs?limit=50',r=>r.fulfill({json:{items:[job]}}));
  await page.route('**/processing/jobs/*/*',r=>{
    const [id,action]=new URL(r.request().url()).pathname.split('/').slice(-2);
    assert.equal(id,job.id);assert.equal(r.request().method(),'POST');actions.push(action);
    job={...job,status:action==='cancel'?'cancelled':'queued'};
    return r.fulfill({json:job});
  });
  await button('Công cụ PostGIS').click();
  const d=page.locator('.ovg-process');
  await button('Lịch sử').click();
  const row=d.locator('article').filter({hasText:'Vùng đệm lớn'});
  await expect(row).toContainText('Đang chạy');
  await row.getByRole('button',{name:'Hủy'}).click();
  await expect(row).toContainText('Đã hủy');
  await row.getByRole('button',{name:'Chạy lại'}).click();
  await expect(row).toContainText('Đang chờ');
  await expect(d.locator('article')).toHaveCount(1);
  assert.deepEqual(actions,['cancel','retry']);
});
