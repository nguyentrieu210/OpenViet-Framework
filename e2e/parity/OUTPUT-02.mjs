import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {initial,lens,arrange,position,valid,scale,groundScale} from '../../packages/workbench/src/gis/printPlan.ts';
test('OUTPUT-02 · physical coordinates, distribution, locking and bounds',()=>{
  const p=initial(lens(null)).document;
  const items=[0,8,64].map(x=>({...p.items[1],x,w:10}));
  assert.deepEqual(arrange(items,'x',true).map(i=>i.x),[0,32,64]);
  assert.deepEqual(arrange(items,'x',false).map(i=>i.x),[0,0,0]);
  items[0].locked=true;assert.equal(arrange(items,'x',false),items);
  assert.equal(position(p,items[1],{x:1000}).x,287);
  assert.equal(valid({...p,items:[...p.items,p.items[0]]}),false);
  assert.equal(valid({...p,items:p.items.slice(1)}),false);
});

test('OUTPUT-02 · projected QGIS 3.44.16 scale differs from ground at 10° and 60°',()=>{
  for(const lat of [0,10,60]){
    const item=initial(lens({center:[0,lat],resolution:5,pitch:0,bearing:37})).document.items[0];
    assert.ok(Math.abs(scale(item)-18483.754512635376)<1e-8);
    assert.ok(Math.abs(scale({...item,w:161})-31801.24223602484)<1e-8);
    if(lat===60)assert.ok(Math.abs(groundScale(item)-9241.877256317688)<1e-8);
  }
});

test('OUTPUT-02 · grouped drag snaps to the 5 mm grid, moves both items, undo and redo restore exact positions',async t=>{
  const {page,button}=await session(t);
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  await button('Dự án').click();await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const dialog=page.locator('dialog.ovg-paper'),preview=dialog.locator('.ovg-print-preview');
  const btn=name=>dialog.getByRole('button',{name,exact:true});
  await expect(dialog.getByText(/2 lớp vector/)).toBeVisible();
  const legend=preview.getByRole('button',{name:'Chọn Chú giải 4'}),bar=preview.getByRole('button',{name:'Chọn Thước tỷ lệ 5'});
  // Overlay boxes are percentages of the A4 landscape sheet, 297 × 210 mm.
  const mm=l=>l.evaluate(e=>[parseFloat(e.style.left)*2.97,parseFloat(e.style.top)*2.1].map(v=>Math.round(v*1000)/1000));
  const both=async()=>[await mm(legend),await mm(bar)];
  const start=await both();
  assert.deepEqual(start,[[16,140],[10,187]]);
  await btn('4 · Chú giải').click();await btn('5 · Thước tỷ lệ').click({modifiers:['Shift']});
  await btn('Nhóm').click();
  await dialog.getByLabel('Lưới 5 mm').check();
  const sheet=await preview.boundingBox(),unit=sheet.width/297,box=await legend.boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+31*unit,y-19*unit,{steps:6});await page.mouse.up();
  const moved=[[46,120],[40,167]];
  await expect.poll(both).toEqual(moved);
  await btn('Hoàn tác').click();await expect.poll(both).toEqual(start);
  await btn('Làm lại').click();await expect.poll(both).toEqual(moved);
});
