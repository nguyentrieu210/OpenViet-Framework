import test from 'node:test';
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
