import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {registerHooks} from 'node:module';
import {project} from '../../packages/workbench/src/gis/mapGeometry.ts';
const hooks=registerHooks({resolve(name,ctx,next){
  return next(name==='./mapGeometry'?'./mapGeometry.ts':name,ctx);
}});
const {relativeXY}=await import('../../packages/workbench/src/gis/sketchConstraints.ts');
hooks.deregister();

test('projected delta keeps sign at high latitude and rejects invalid projected positions',()=>{
  const origin=[108,72];
  const [x,y]=project(origin),[u,v]=project(relativeXY(origin,-550.25,1150));
  assert.ok(Math.abs(u-x+550.25)<1e-5&&Math.abs(v-y-1150)<1e-5);
  assert.equal(relativeXY([180,0],1,0),null);
  assert.equal(relativeXY(origin,NaN,0),null);
});
test('relative coordinates, temporary continuation line and undo do not change the layer',async t=>{
  const {page,button}=await session(t);
  await button('Đo khoảng cách').click();
  const panel=page.locator('.ovg-advanced'),canvas=page.getByTestId('gis-map-canvas');
  const vertices=canvas.locator('[data-vertex-index]');
  const field=name=>panel.getByLabel(name,{exact:true});
  const add=button('Thêm đỉnh theo thông số');
  await expect(button('Tọa độ tương đối')).toBeDisabled();
  await field('X').fill('108,44');await field('Y').fill('11.941');
  await add.click();
  await button('Tọa độ tương đối').click();
  await field('ΔX').fill('-100,5');
  await expect(add).toBeDisabled();
  await field('ΔY').fill('25');
  await field('ΔY').press('Enter');
  await expect(vertices).toHaveCount(2);
  await button('Đường dựng').click();
  await canvas.hover({position:{x:240,y:240}});
  await expect(canvas.locator('.ovg-construction')).toHaveCount(1);
  await expect(vertices).toHaveCount(2);
  await button('Đường dựng').click();
  await expect(canvas.locator('.ovg-construction')).toHaveCount(0);
  await button('Hoàn tác đỉnh').click();await expect(vertices).toHaveCount(1);
  await button('Làm lại đỉnh').click();await expect(vertices).toHaveCount(2);
  await canvas.press('x');
  await expect(field('X')).toBeFocused();
  await expect(field('X')).toHaveValue('');
});
