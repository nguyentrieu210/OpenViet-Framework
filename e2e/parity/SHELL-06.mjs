import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('SHELL-06 · F7, F8 and GIS fullscreen preserve drafts, focus and dock state',async t=>{
  const {page,button}=await session(t);
  const left=button('Tách khung Lớp dữ liệu');
  const tools=page.getByRole('toolbar',{name:'Dự án GIS'});
  const canvas=page.getByTestId('gis-map-canvas');
  const map=page.locator('.ovg-project-map');
  const width=(await map.boundingBox()).width;
  await left.press('F7');
  await expect(canvas).toBeFocused();
  await expect(tools).toBeVisible();
  await expect.poll(async()=>(await map.boundingBox()).width).toBeGreaterThan(width);
  await page.keyboard.press('F7');
  await expect(left).toBeFocused();
  await expect.poll(async()=>(await map.boundingBox()).width).toBe(width);
  await button('Vẽ đối tượng').click();
  await page.getByLabel('Chốt nhanh').uncheck();
  await canvas.click({position:{x:234,y:211}});
  await expect(canvas.locator('[data-vertex-index]')).toHaveCount(1);
  await canvas.press('F8');
  await expect(tools).toBeHidden();
  await expect(canvas).toBeFocused();
  await page.keyboard.press('Shift+F11');
  const full=()=>page.evaluate(()=>document.fullscreenElement?.matches('.ovg-online')??false);
  await expect.poll(full).toBe(true);
  await expect(tools).toBeHidden();
  await button('Thoát toàn màn hình').click();
  await expect.poll(full).toBe(false);
  await expect(tools).toBeHidden();
  await page.keyboard.press('F8');
  await expect(tools).toBeVisible();
  await expect(canvas.locator('[data-vertex-index]')).toHaveCount(1);
  await expect(canvas).toBeFocused();
  await expect.poll(async()=>(await map.boundingBox()).width).toBe(width);
});

test('SHELL-06 · focus follows the active globe, Space and arrows, then restores the layer button',async t=>{
  const {page,button}=await session(t);
  const left=button('Tách khung Lớp dữ liệu'),globe=page.getByTestId('gis-globe-canvas');
  const main=page.getByTestId('gis-map-canvas');
  await button('Địa cầu').click();
  await button('Về Việt Nam').click();
  await expect(globe).toHaveAttribute('data-lon','107.0000');
  await left.press('F7');
  await expect(globe).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(globe).toHaveAttribute('data-lon','112.0000');
  await page.keyboard.press('Space');
  await expect(page.locator('.ov-globe')).toHaveAttribute('data-spinning','true');
  await page.keyboard.press('Space');
  await expect(page.locator('.ov-globe')).toHaveAttribute('data-spinning','false');
  const longitude=await globe.getAttribute('data-lon');
  await button('2D').click();
  await expect(main).toBeFocused();
  await button('Địa cầu').click();
  await expect(globe).toBeFocused();
  await expect(globe).toHaveAttribute('data-lon',longitude);
  await page.keyboard.press('F8');
  await expect(globe).toBeFocused();
  await expect(page.getByRole('toolbar',{name:'Dự án GIS'})).toBeHidden();
  await page.keyboard.press('F8');
  await expect(left).toBeFocused();
});

for(const moved of [false,true])test('SHELL-06 · lazy globe respects keyboard ownership, moved='+moved,async t=>{
  const {page,button}=await session(t);
  const globe=page.getByTestId('gis-globe-canvas');
  const asset=/\/assets\/GlobeView-[^/]+\.js$/;
  let release,delayed=false;
  const waiting=new Promise(resolve=>{release=resolve});
  await page.route(asset,async route=>{delayed=true;await waiting;await route.fallback()});
  const target=button('Địa cầu');
  try{
    await button('Tách khung Lớp dữ liệu').press('F7');
    await expect(page.getByTestId('gis-map-canvas')).toBeFocused();
    await target.click();
    await expect.poll(()=>delayed).toBe(true);
    await expect(globe).toHaveCount(0);
    if(moved)await button('2D').focus();
  }finally{release()}
  await expect(globe).toBeVisible();
  await expect(globe).toHaveAttribute('data-lon',/\d/);
  await expect(moved?button('2D'):globe).toBeFocused();
});
