import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('STYLE-01 · layer dialog preserves applied values and discards uncommitted changes',async t=>{
  const {page,button}=await session(t);
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  await name.click();
  await expect(dlg).toHaveCount(0);
  await name.press('Alt+Enter');
  const pages=['Thông tin','Nguồn dữ liệu','Ký hiệu','Nhãn','Trường dữ liệu','Bộ lọc','Hiển thị'];
  const select=title=>dlg.getByRole('button',{name:title,exact:true}).click();
  for(const title of pages){
    await select(title);
    await expect(dlg.getByRole('heading',{name:title,exact:true})).toBeVisible();
  }
  await select('Ký hiệu');
  const color=dlg.getByLabel('Màu ký hiệu');
  await color.fill('#112233');
  await select('Áp dụng');
  await color.fill('#334455');
  await select('Hủy');
  await expect(page.getByLabel('Màu Điểm khảo sát',{exact:true})).toHaveValue('#112233');
  await name.dblclick();
  await select('Ký hiệu');
  await expect(color).toHaveValue('#112233');
  await color.fill('#554433');
  await select('OK');
  await expect(page.getByLabel('Màu Điểm khảo sát',{exact:true})).toHaveValue('#554433');
  await expect(page.locator('.ovf-dock-tab').filter({hasText:'Thuộc tính'})).toHaveCount(0);
});
