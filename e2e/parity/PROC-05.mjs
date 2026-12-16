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

test('PROC-05 · cap at 20, reject operation and output collisions',()=>{
  let rows=[];
  for(let i=0;i<20;i++){
    if(i===1){
      assert.throws(()=>append(rows,{operation:'x',name:'Lô 0'}));
      assert.throws(()=>append(rows,{operation:'0',name:'Lô mới'}));
    }
    rows=append(rows,{operation:String(i),name:'Lô '+i});
  }
  assert.throws(()=>append(rows,{operation:'21',name:'Lô 21'}));
});
test('PROC-05 · three independent sources, one rejection, retry just that row',async t=>{
  const {page,button,service}=await session(t);
  const third=structuredClone(service.layers[0]);
  third.wire.id=crypto.randomUUID();third.wire.source_id=third.wire.source.id=crypto.randomUUID();
  third.wire.name=third.wire.source.name='Trạm phụ';
  service.layers.push(third);
  await register(page);await page.reload();await expect(page.locator('.gis-layer')).toHaveCount(3);
  const calls=[];
  await page.route('**/processing/jobs',r=>{
    const b=r.request().postDataJSON();calls.push(b);
    if(calls.length===2)return r.fulfill({status:422,json:{detail:'rejected'}});
    const w=service.layers[0].wire,pin=b.expected_input;
    return r.fulfill({json:{organization_id:w.organization_id,project_id:w.project_id,operation_id:b.operation_id,
      id:crypto.randomUUID(),algorithm_id:b.algorithm_id,output_name:b.output_name,status:'queued',
      created_at:new Date().toISOString(),input_refs:{input_layer_id:b.input_layer_id,input_source_id:pin.source_id,
        input_content_revision:pin.content_revision,input_schema_revision:pin.schema_revision}}});
  });
  await button('Công cụ PostGIS').click();
  const d=page.locator('.ovg-process');
  for(const [i,l] of service.layers.entries()){
    await d.getByLabel('Lớp đầu vào').selectOption(l.wire.id);
    await button(i===2?'Xem kế hoạch':'Thêm vào lô').click();
    await expect(button('Lô ('+(i+1)+')')).toBeEnabled();
  }
  assert.equal(calls.length,0);
  await button('Chạy 3 tác vụ').click();
  await expect(button('Thử lại')).toBeEnabled();assert.equal(calls.length,3);
  await button('Thử lại').click();await expect(d.getByText('Đang chờ',{exact:true})).toHaveCount(3);
  assert.equal(calls.length,4);assert.deepEqual(calls[1],calls[3]);
  assert.equal(new Set(calls.map(c=>c.input_layer_id)).size,3);
});
