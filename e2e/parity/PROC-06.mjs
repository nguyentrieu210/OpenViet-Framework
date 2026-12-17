import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {readModel} from '../../packages/workbench/src/gis/api.ts';
const hook=registerHooks({resolve(id,c,next){return next(['./processingQueue','./processing'].includes(id)?id+'.ts':id,c)}});
const {planSteps,executeModel}=await import('../../packages/workbench/src/gis/processingModel.ts');
hook.deregister();
const id=()=>crypto.randomUUID();
const base={id:id(),sourceId:id(),nativeCrs:4326,geometryType:'Point',schemaRevision:'a'.repeat(64),
  contentRevision:'1'.repeat(64),readable:true,processable:true,featureCount:1};
const algorithms=[{id:'buffer',params:[{key:'distance_meters',type:'number',min:1,max:200}],pair:false}];
const step=(src,type='step')=>({id:id(),name:'Vùng đệm',algorithm:'buffer',parameters:{distance_meters:100},a:{type,id:src},x:5,y:15});
const parent=step(base.id,'layer'),left=step(parent.id),right=step(parent.id);
const model=readModel({id:id(),name:'Kế hoạch',revision:1,graph:{version:1,nodes:[left,right,parent]}});
test('PROC-06 · order both branches, reject cycles, missing inputs, invalid parameters and versions',()=>{
  const plan=nodes=>planSteps(nodes,algorithms,[base]);
  assert.deepEqual(plan([left,right,parent]),[parent,left,right]);
  assert.throws(()=>plan([left]));
  assert.throws(()=>plan([left,{...parent,a:{type:'step',id:left.id}}]),/vòng lặp/);
  assert.throws(()=>plan([{...parent,parameters:{distance_meters:-10}}]));
  assert.throws(()=>plan(Array.from({length:13},()=>step(base.id,'layer'))));
  assert.throws(()=>readModel({...model,revision:0}));
});
test('PROC-06 · lost second response, stale source refusal, recover by ID and run last sibling once',async()=>{
  const data=new Map(),layers=[base],receipts=new Map(),sent=[];
  const storage={setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k)??null,removeItem:k=>data.delete(k)};
  const gis={catalog:async()=>({edit:true,layers}),models:async()=>[model],
    processReceipt:async(s,p)=>receipts.get(p.operation),
    process:async(s,p)=>{
      sent.push(p.input.id);
      const l={...base,id:id(),sourceId:id(),geometryType:'Polygon'};
      layers.push(l);
      const job={id:id(),output:l.id,version:l.contentRevision,source:l.sourceId,status:'succeeded'};
      receipts.set(p.operation,job);
      if(sent.length===2)throw Error('lost');
      return job;
    }};
  const args={storage,key:'plan',layers:[base],gis,algorithms,model,scope:{},stop:()=>false,progress:()=>{},signal:new AbortController().signal};
  await assert.rejects(executeModel(args),/lost/);
  assert.ok(!data.get('plan').includes('Vùng đệm'));
  await assert.rejects(executeModel({...args,layers:[{...base,contentRevision:'2'.repeat(64)}]}),/nhật ký/);
  layers[1].contentRevision='3'.repeat(64);
  await assert.rejects(executeModel(args),/Nguồn/);
  layers[1].contentRevision=base.contentRevision;
  assert.equal(await executeModel(args),true);assert.deepEqual(sent,[base.id,layers[1].id,layers[1].id]);
  assert.equal(data.size,0);
});
test('PROC-06 · create and reopen saved branches after reload, refuse cycle before write',async t=>{
  const {page,button,find}=await session(t);
  const buffer={provider_id:'openvietgis',provider_name:'Lõi GIS',id:'buffer',name:'Buffer',category:'vector',
    capabilities:['vector.read'],required_inputs:['input_layer_id'],parameters_schema:{distance_meters:{type:'number',min:1,max:200}}};
  await page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[buffer]}}));
  const saved=[];
  await page.route('**/processing/models',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{items:saved}});
    saved.push({...r.request().postDataJSON(),id:id(),revision:1});
    return r.fulfill({json:saved[0]});
  });
  const open=async()=>{await button('Công cụ PostGIS').click();await button('Mô hình').click()};
  const d=page.locator('.ovg-model');
  await open();
  const add=()=>d.getByLabel('Thêm bước').selectOption('buffer');
  await add();await add();
  await d.locator('li button').first().click();await add();
  await expect(d.locator('svg path')).toHaveCount(2);
  await d.locator('li button').first().click();
  const a=d.getByLabel('Nguồn A'),old=await a.inputValue();
  await a.selectOption({label:'Bước 2 · Tạo vùng đệm 2'});
  await expect(d.getByText(/vòng lặp/)).toBeVisible();
  await expect(button('Lưu mô hình')).toBeDisabled();
  await a.selectOption(old);await button('Lưu mô hình').click();
  await expect(button('Chạy mô hình')).toBeEnabled();
  assert.equal(saved.length,1);
  await page.reload();
  await expect(button('Thiết kế mô hình')).toHaveAttribute('data-command','gis:workspace.modeler');
  await button('Xử lý').click();
  await expect(page.getByRole('menuitem',{name:'Thiết kế mô hình'})).toHaveAttribute('data-command','gis:workspace.modeler');
  await page.keyboard.press('Escape');
  await expect((await find('MODELER')).first()).toHaveAttribute('data-command','gis:workspace.modeler');
  await page.keyboard.press('Enter');
  await expect(d).toBeVisible();
  await d.getByLabel('Mở mô hình').selectOption(saved[0].id);
  await expect(d.locator('svg path')).toHaveCount(2);
  await expect(button('Chạy mô hình')).toBeEnabled();
});
test('PROC-06 · a stale revision is refused without overwrite, then the draft is saved as a copy',async t=>{
  const {page,button}=await session(t);
  const buffer={provider_id:'openvietgis',provider_name:'Lõi GIS',id:'buffer',name:'Buffer',category:'vector',
    capabilities:['vector.read'],required_inputs:['input_layer_id'],parameters_schema:{distance_meters:{type:'number',min:1,max:200}}};
  await page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[buffer]}}));
  const saved=[],writes=[];
  await page.route(/\/processing\/models(\/[^/?]+)?$/,r=>{
    const req=r.request(),body=req.postDataJSON();
    if(req.method()==='GET')return r.fulfill({json:{items:saved}});
    writes.push([req.method(),body.revision??null]);
    // Another session already moved the saved model to revision 2.
    if(req.method()==='PUT'){saved[0]={...saved[0],revision:2};return r.fulfill({status:409,json:{code:'STALE_REVISION'}})}
    const row={...body,id:id(),revision:1};saved.push(row);return r.fulfill({status:201,json:row});
  });
  await button('Công cụ PostGIS').click();await button('Mô hình').click();
  const d=page.locator('.ovg-model');
  await d.getByLabel('Thêm bước').selectOption('buffer');
  await d.getByLabel('Tên mô hình').fill('Vùng đệm Đà Lạt');
  await button('Lưu mô hình').click();await expect(d).toContainText('Đã lưu phiên bản 1');
  await d.getByLabel('Tên mô hình').fill('Vùng đệm Đà Lạt sửa');
  await button('Lưu mô hình').click();
  await expect(d).toContainText('Phiên bản đã đổi');
  await expect(d.getByLabel('Mở mô hình').locator('option')).toHaveText(['Mô hình mới','Vùng đệm Đà Lạt · v2']);
  await button('Lưu bản sao').click();
  await expect(d).toContainText('Đã lưu phiên bản 1');
  assert.deepEqual(writes,[['POST',null],['PUT',1],['POST',null]]);
  assert.deepEqual(saved.map(m=>[m.name,m.revision]),[['Vùng đệm Đà Lạt',2],['Vùng đệm Đà Lạt sửa',1]]);
});
