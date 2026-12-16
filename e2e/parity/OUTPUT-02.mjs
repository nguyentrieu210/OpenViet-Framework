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
