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

test('EDIT-01 · blur, hidden tab, lost capture and Escape roll back only the unfinished drag, Space preserves vertices',async t=>{
  const {page,button,service}=await session(t);
  const row=service.layers[1];
  row.wire.capabilities=structuredClone(service.layers[0].wire.capabilities);
  row.wire.source.kind='manual';
  await page.reload();
  await button('Chỉnh sửa Ranh giới').click();
  const canvas=page.getByTestId('gis-map-canvas');
  const vertices=canvas.locator('[data-vertex-index]');
  for(const x of [136,285,410])await canvas.click({position:{x,y:x===285?365:216}});
  await expect(vertices).toHaveCount(3);
  const handle=vertices.nth(1);
  const start=await handle.getAttribute('cx'),pos=await handle.boundingBox();
  const hide=()=>{
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
    document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;
  };
  for(const exit of ['blur','hidden','capture','Escape']){
    await page.mouse.move(pos.x+pos.width/2,pos.y+pos.height/2);
    await page.mouse.down();
    await page.mouse.move(pos.x+45,pos.y-24,{steps:4});
    await expect(handle).not.toHaveAttribute('cx',start);
    if(exit==='blur')await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    else if(exit==='hidden')await page.evaluate(hide);
    // Chromium mouse is pointer 1. Releasing it fires a real lostpointercapture.
    else if(exit==='capture')await canvas.evaluate(svg=>svg.releasePointerCapture(1));
    else await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(handle).toHaveAttribute('cx',start);
    await expect(vertices).toHaveCount(3);
  }
  await canvas.focus();await page.keyboard.down('Space');
  const panning=page.locator('.ovg-map[data-space]');
  await expect(panning).toHaveCount(1);
  await page.mouse.move(pos.x+90,pos.y+40,{steps:3});
  // A hidden tab ends the temporary pan, never the tool or its vertices.
  await page.evaluate(hide);
  await expect(panning).toHaveCount(0);
  await page.keyboard.up('Space');
  await expect(vertices).toHaveCount(3);
  await canvas.press('Control+z');
  await expect(vertices).toHaveCount(2);
  await canvas.press('Escape');
  await expect(vertices).toHaveCount(0);
});
