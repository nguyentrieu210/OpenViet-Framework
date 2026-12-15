import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {mapPlane,project,unproject,readShape} from '../../packages/workbench/src/gis/mapGeometry.ts';
import {snapOptions} from '../../packages/workbench/src/gis/snapOptions.ts';
const hooks=registerHooks({resolve(name,ctx,next){
  return next(name==='./mapGeometry'?'./mapGeometry.ts':name,ctx);
}});
const {buildSnapIndex,draftIndex}=await import('../../packages/workbench/src/gis/mapSnap.ts');
hooks.deregister();

const xy=(x,y)=>unproject([x,y]);
const line=(id,...points)=>({ref:{layerId:id,featureId:id},shape:readShape({type:'LineString',coordinates:points})});
const horizontal=line('a',xy(-100,0),xy(100,0)),vertical=line('b',xy(40,-30),xy(40,100));
test('intersection requires two eligible segments and both tolerances, including pitched screen space',()=>{
  const snap=buildSnapIndex([horizontal,vertical]);
  const filter={mode:'intersection',tolerance:()=>5};
  const p=xy(43,1);
  assert.equal(snap(p,10,vertical.ref,filter),null);
  for(const radius of [0,2,3.1])assert.equal(snap(p,10,null,{...filter,tolerance:id=>id==='a'?5:radius}),null);
  const plane=mapPlane({width:400,height:300},30,55);
  const screen=p=>{const [x,y]=project(p);return plane.screen([200+x,150-y])};
  for(const pixels of [undefined,{screen,cursor:screen(p)}]){
    const hit=snap(p,55,null,{...filter,pixels});
    assert.equal(hit.kind,'intersection');
    assert.ok(Math.hypot(...project(hit.position).map((n,i)=>n-(i?0:40)))<1e-5);
  }
  const joint=buildSnapIndex([horizontal,line('c',xy(100,0),xy(100,30))]);
  assert.equal(joint(xy(100,0),6,null,filter),null);
});
test('smart snaps to special points, resolves ties to vertices, then falls back to edges',()=>{
  const snap=buildSnapIndex([horizontal,vertical]);
  const smart={mode:'smart',tolerance:()=>5};
  assert.equal(snap(xy(2,0),10,null,smart).kind,'midpoint');
  assert.equal(snap(xy(39,1),10,null,smart).kind,'intersection');
  assert.equal(snap(xy(-20,1),10,null,smart).kind,'edge');
  assert.equal(snap(xy(-20,1),10,null,{...smart,origin:xy(-21,120)}).kind,'perpendicular');
  assert.equal(snap(xy(-20,1),10,null,{...smart,mode:'perpendicular'}),null);
  const tied=buildSnapIndex([horizontal,line('c',xy(0,0),xy(0,50))]);
  assert.equal(tied(xy(0,0),10,null,smart).kind,'vertex');
  assert.equal(snapOptions({target:'smart',draft:true}).draft,true);
  assert.equal(snapOptions({target:'unknown',draft:1}).target,'both');
  assert.equal(snapOptions({draft:1}).draft,false);
});
test('draft index skips the moving vertex and incident edges, keeps the other edges',()=>{
  const pts=[xy(0,0),xy(100,0),xy(100,100),xy(200,100)];
  const snap=buildSnapIndex([]);
  const hit=(mode,point,skip=1,drag=true)=>snap(point,10,null,{mode,tolerance:()=>5,draft:draftIndex(pts,'a',skip,drag)});
  assert.equal(hit('vertex',pts[1]),null);
  assert.equal(hit('midpoint',xy(50,0)),null);
  assert.equal(hit('midpoint',xy(100,50)),null);
  assert.equal(hit('midpoint',xy(150,100)).kind,'midpoint');
  assert.equal(hit('vertex',pts[3],3,false),null);
  assert.equal(hit('vertex',pts[0],3,false).kind,'vertex');
});
test('draft midpoint is opt-in in the workbench',async t=>{
  const {page,button}=await session(t);
  await button('Đo khoảng cách').click();
  await button('Thiết lập bắt dính').click();
  const snap=page.locator('.ovg-snap-settings');
  await snap.getByLabel('Bật bắt dính').check();
  await snap.getByLabel('Điểm bắt').selectOption('midpoint');
  await snap.getByLabel('Bắt vào nét đang vẽ').check();
  await page.locator('.ovf-dock-tab').filter({hasText:'Thiết lập bắt dính'}).locator('button').last().click();
  const canvas=page.getByTestId('gis-map-canvas');
  for(const x of [220,420])await canvas.click({position:{x,y:210}});
  await canvas.hover({position:{x:320,y:210}});
  await expect(canvas.locator('.ovg-snap[data-kind=midpoint]')).toBeVisible();
  await expect(canvas.locator('[data-vertex-index]')).toHaveCount(2);
});
