import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {expect} from '@playwright/test';
import {GisClient} from '../../packages/workbench/src/gis/api.ts';
import {session} from './session.mjs';
const hook=registerHooks({resolve(id,c,next){
  return next(['./mapSelection','./mapGeometry'].includes(id)?id+'.ts':id,c);
}});
const {planShapes}=await import('../../packages/workbench/src/gis/geometryPlan.ts');
hook.deregister();

const rect=(x,w=1,y=0,h=1)=>({type:'Polygon',coordinates:[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]]});
const layer={geometryType:'Polygon',readable:true,processable:true,canDelete:true,canCreate:true,canGeometry:true,nativeCrs:4326};
const row=(id,x)=>({id,geometry:rect(x),properties:{name:id}});
const a=row('a',0),b=row('b',1);

test('EDIT-06 · chosen identity survives split/merge, holes and parts preserve untouched data',()=>{
  const pieces=[rect(0,.4),rect(.4,.6)];
  const ops=planShapes({kind:'split',layer,rows:[a]},pieces,1);
  assert.equal(ops[1].id,'a');assert.notEqual(ops[0].id,'a');
  assert.deepEqual(ops[0].properties,a.properties);
  assert.deepEqual(planShapes({kind:'merge',layer,rows:[a,b]},[rect(0,2)],1),[
    {kind:'update',id:'b',geometry:rect(0,2)},{kind:'delete',id:'a'}]);
  const work={kind:'hole',layer,rows:[a],sketch:rect(.2,.1,.2,.1)};
  const [cut]=planShapes(work,[],0);assert.equal(cut.geometry.coordinates.length,2);
  assert.deepEqual(planShapes({kind:'fill',layer,rows:[cut]},[],1)[0].geometry,a.geometry);
  for(const sketch of [rect(-1),rect(.9,.2,.5,.1),rect(0,.2,.2,.2),{type:'Polygon',coordinates:[[[.1,.1],[.9,.9],[.9,.1],[.1,.9],[.1,.1]]]}])
    assert.throws(()=>planShapes({...work,sketch},[],0));
  const multi={id:'ab',geometry:{type:'MultiPolygon',coordinates:[a.geometry.coordinates,b.geometry.coordinates]}};
  const collection={layer:{...layer,geometryType:'MultiPolygon'},rows:[multi]};
  const [part]=planShapes({...collection,kind:'detach'},[],0);
  assert.deepEqual(part.geometry.coordinates,[b.geometry.coordinates]);
  assert.equal(multi.geometry.coordinates.length,2);
  assert.throws(()=>planShapes({...collection,kind:'detach',rows:[part]},[],0));
  assert.throws(()=>planShapes({...work,layer:{...layer,canGeometry:false}},[],0));
  assert.throws(()=>planShapes({...work,layer:{...layer,nativeCrs:3857}},[],0));
});

test('EDIT-06 · reject duplicates, invalid blades and mixed privileges before submitting',async()=>{
  const api=new GisClient(()=>{throw Error('unexpected network')});
  await assert.rejects(api.geometryPreview(layer,'merge',['a','a'],[]),e=>e.status===422);
  await assert.rejects(api.geometryPreview(layer,'split',['a'],[[0,0],[NaN,1]]),e=>e.status===422);
  const ops=planShapes({kind:'merge',layer,rows:[a,b]},[rect(0,2)],0);
  await assert.rejects(api.saveGeometryPlan({...layer,editable:true,canDelete:false},ops,crypto.randomUUID(),'Ghép'),e=>e.status===403);
});

test('EDIT-06 · map cut previews both parts, supports retaining part two, cancel writes nothing',async t=>{
  const {page,button,service}=await session(t);
  const {wire}=service.layers[1];
  wire.capabilities=structuredClone(service.layers[0].wire.capabilities);
  wire.source.kind='manual';await page.reload();
  await page.locator('.gis-layer button[title="Ranh giới"]').click();
  await button('Bảng thuộc tính').click();
  await page.locator('.ovg-table').getByLabel('Chọn dòng boundary',{exact:true}).check();
  let body;
  await page.route('**/layers/*/geometry-preview',r=>{
    body=r.request().postDataJSON();return r.fulfill({json:{source_id:wire.source.id,content_revision:wire.source.content_revision,geometries:[rect(0),rect(1)]}});
  });
  await button('Chia đối tượng').click();
  const canvas=page.getByTestId('gis-map-canvas');
  await canvas.click({position:{x:250,y:120}});await canvas.click({position:{x:410,y:268}});
  await button('Áp dụng').click();
  const dialog=page.locator('.ovg-geometry');
  await expect(dialog.locator('svg[role=img]')).toHaveCount(2);
  assert.equal(body.action,'split');assert.deepEqual(body.feature_ids,['boundary']);assert.equal(body.blade.length,2);
  await dialog.getByRole('checkbox').check();await expect(button('Ghi giao dịch')).toBeEnabled();
  await dialog.locator('select').selectOption('1');
  await expect(button('Ghi giao dịch')).toBeDisabled();
  await expect(dialog).toContainText('Giữ mã · Phần 2');
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
});

test('Direct WASM split with precise WGS84 inputs and no preview request',async t=>{
 const {page,button,service}=await session(t);
 const {wire}=service.layers[1];
 wire.capabilities=structuredClone(service.layers[0].wire.capabilities);
 wire.source.kind='manual';await page.reload();
 await page.locator('.gis-layer button[title="Ranh giới"]').click();
 await button('Bảng thuộc tính').click();
 await page.locator('.ovg-table').getByLabel('Chọn dòng boundary',{exact:true}).check();
 let sent=0;await page.route('**/geometry-preview',r=>{sent++;return r.abort()});
 await button('Chia đối tượng').click();
 await expect(page.locator('.ovg-map-editor')).toHaveAttribute('data-engine','wasm');
 for(const lat of ['11.93','11.95']){
   await button('Nhập tọa độ').click();
   const loc=page.locator('.ovg-map-locate');
   await loc.getByLabel('Kinh độ').fill('108.441');
   await loc.getByLabel('Vĩ độ').fill(lat);
   await button('Dùng điểm').click();
 }
 await button('Áp dụng').click();
 await expect(page.locator('.ovg-geometry')).toContainText('Xem trước · WASM');
 await expect(page.locator('.ovg-shape-row')).toHaveCount(2);
 assert.equal(sent,0);
 await page.keyboard.press('Escape');
});
test('Translate, undo, redo and save one point through local journal',async t=>{
 const {page,button,find,service}=await session(t,{expectedWrites:1});
 await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
 await page.keyboard.press('Enter');await button('Sửa hình học').click();
 await button('Dịch / xoay').click();
 const modal=page.getByRole('dialog',{name:'Dịch và xoay'});
 await modal.locator('[name=dx]').fill('100');await button('Cập nhật bản nháp').click();
 await page.locator('.ovg-map-editor').getByText('Hoàn tác',{exact:true}).click();
 await page.getByTestId('gis-map-canvas').focus();await page.keyboard.press('Control+y');
 await button('Áp dụng').click();
 await button('Lưu thay đổi').click();
 await expect.poll(()=>service.writes.length,{timeout:12000}).toBe(1);
 const op=service.writes[0].operations[0];assert.equal(op.feature_id,'a');
 assert(Math.abs(op.geometry.coordinates[0]-108.438-100*180/Math.PI/6378137)<1e-9);
 assert(!('properties' in op));
});
