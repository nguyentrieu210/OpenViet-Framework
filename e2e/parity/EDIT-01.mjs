import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('EDIT-01 · gestures, camera undo, layer fit, focus and IME do not eat Space',async t=>{
  const {page,button,find}=await session(t);
  const canvas=page.getByTestId('gis-map-canvas');
  await expect(page.locator('[data-engine=maplibre]')).toBeVisible();
  const center=()=>canvas.getAttribute('data-center');
  const zoom=async()=>Number(await canvas.getAttribute('data-resolution'));
  const start=await center();
  const box=await canvas.boundingBox();
  async function drag(){
    await page.mouse.move(box.x+135,box.y+135);
    await page.mouse.down();
    await page.mouse.move(box.x+410,box.y+370,{steps:5});
    await page.mouse.up();
  }
  await button('Di chuyển bản đồ').click();
  await drag();
  await expect(canvas).not.toHaveAttribute('data-center',start);
  const wide=await zoom();
  await page.mouse.wheel(0,-120);
  await expect.poll(zoom).toBeLessThan(wide);
  await button('Phóng theo khung').click();
  await drag();
  await expect.poll(zoom).toBeLessThan(wide*.65);
  const close=await zoom();
  await button('Phóng to').click();
  await button('Góc nhìn trước').click();
  await expect.poll(zoom).toBe(close);
  await button('Góc nhìn sau').click();
  await expect.poll(zoom).toBeLessThan(close);
  await button('Vừa lớp hiện tại').click();
  await (await find('feature: moc a')).first().click();
  await button('Đến đối tượng').click();
  await expect(canvas.locator('.ovg-selection circle').first()).toBeAttached();
  await button('Đo khoảng cách').click();
  await canvas.focus();
  await canvas.dispatchEvent('keydown',{key:' ',code:'Space',isComposing:true,bubbles:true});
  await expect(page.locator('.ovg-map[data-space]')).toHaveCount(0);
  const input=page.locator('.ovg-advanced input[name=x]');
  await input.focus();
  await canvas.hover({position:{x:120,y:120}});
  await page.keyboard.down('Space');
  await expect(page.locator('.ovg-map[data-space]')).toHaveCount(0);
  await page.keyboard.up('Space');
  await expect(input).toHaveValue(' ');
});
