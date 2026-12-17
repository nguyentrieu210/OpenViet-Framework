import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('COLLAB-07 · constrain keyboard focus, narrow results, ignore IME and open history with Enter',async t=>{
  const {page,button,input}=await session(t);
  await expect(button('Lịch sử chỉnh sửa lớp')).toBeEnabled();
  const journal=page.locator('dialog.ovg-journal[open]');
  await page.keyboard.press('Control+k');
  await expect(input).toBeFocused();
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await input.fill('EDITHISTORY');
  await input.dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true});
  await expect(journal).toHaveCount(0);
  await expect(page.locator('dialog[open] [role=option][aria-selected=true]')).toHaveAttribute('data-command','gis:edit.history');
  await input.press('Enter');
  await expect(journal).toBeVisible();
  await expect(input).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(journal.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(journal).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(input).toHaveCount(0);
});
test('COLLAB-07 · readable palette in light, dark and colour themes, focus returns on close',async t=>{
  const {page,button,input}=await session(t);
  const origin=button('Lịch sử chỉnh sửa lớp');
  for(const [theme,palette] of [['light','classic'],['dark','classic'],['light','rose'],['dark','mint']]){
    await page.evaluate(([a,b])=>{
      localStorage.setItem('ovf:appearance:v1',a);
      localStorage.setItem('ovf:palette:v1',b);
    },[theme,palette]);
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('arco-theme',theme);
    await expect(origin).toBeEnabled();
    await origin.focus();
    await page.keyboard.press('Control+k');
    await expect(input).toBeFocused();
    await input.fill('EDITHISTORY');
    const stats=await page.locator('dialog.command-dialog[open]').evaluate(d=>{
      // Palettes mix colours, so computed values may be color(srgb r g b / a) with 0–1 channels.
      const rgb=c=>{const n=c.match(/[\d.]+/g).map(Number);return c.startsWith('color(')?[...n.slice(0,3).map(v=>v*255),n[3]??1]:n};
      const lum=([r,g,b])=>[r,g,b].reduce((s,n,i)=>{const c=n/255;return s+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4)},0);
      // Text sits on the first ancestor that paints an opaque-enough background.
      const ground=el=>{for(;el;el=el.parentElement){const c=rgb(getComputedStyle(el).backgroundColor);if((c[3]??1)>.5)return c}return [255,255,255]};
      return ['.command-dialog-title','.command-search-input','.command-search-status span','[aria-selected=true] .command-item-title',
        '[aria-selected=true] .command-group-pill','.command-dialog-footer span'].map(sel=>{
        const el=d.querySelector(sel);
        if(!el)return {sel,ratio:0};
        const fg=lum(rgb(getComputedStyle(el).color)),bg=lum(ground(el));
        return {sel,ratio:+((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)).toFixed(2)};
      });
    });
    console.log('COLLAB-07 contrast',theme,palette,JSON.stringify(stats));
    for(const s of stats)assert.ok(s.ratio>=4.5,theme+'/'+palette+' '+s.sel+' '+s.ratio);
    await input.press('Escape');
    await expect(input).toHaveCount(0);
    await expect(origin).toBeFocused();
  }
});
