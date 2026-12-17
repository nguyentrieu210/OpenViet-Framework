import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

const compare=async (page,button)=>{
  await button('Xem').click();
  await page.getByRole('menuitem',{name:'Bản đồ so sánh',exact:true}).click();
  const panel=page.locator('.ovg-review-panel');
  await expect(panel.getByTestId('gis-compare-canvas')).toBeVisible();
  return panel;
};

test('DOCK-08 · independent themes, named color and visibility, removal keeps data',async t=>{
  const {page,button,service}=await session(t);
  const dock=page.locator('.ovg-themes');
  const save=async name=>{
    await dock.getByLabel('Tên chủ đề mới').fill(name);
    await dock.getByRole('button',{name:'Lưu',exact:true}).click();
    await expect(button('Áp dụng chủ đề '+name)).toBeVisible();
  };
  const a=page.getByLabel('Hiển thị Điểm khảo sát',{exact:true}),b=page.getByLabel('Hiển thị Ranh giới',{exact:true});
  const color=page.getByLabel('Màu Điểm khảo sát',{exact:true});
  await button('Chủ đề bản đồ').click();
  await b.uncheck();await color.fill('#10734e');await save('Trạm');
  await a.uncheck();await b.check();await color.fill('#d17b42');await save('Thửa đất');
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();await button('Chủ đề bản đồ').click();
  await expect(button('Áp dụng chủ đề Trạm')).toBeVisible();
  const panel=await compare(page,button);
  const select=panel.getByLabel('Chủ đề khung so sánh');
  await select.selectOption('Trạm');
  await expect(panel.locator('output')).toContainText('1 lớp · 2 đối tượng');
  await expect(a).not.toBeChecked();await expect(b).toBeChecked();
  await expect(color).toHaveValue('#d17b42');
  await button('Áp dụng chủ đề Trạm').click();
  await expect(color).toHaveValue('#10734e');
  await select.selectOption('Thửa đất');
  await expect(panel.locator('output')).toContainText('1 lớp · 1 đối tượng');
  await expect(a).toBeChecked();await expect(b).not.toBeChecked();
  await button('Xóa chủ đề Thửa đất').click();
  await dock.getByRole('button',{name:'Hủy',exact:true}).click();
  await button('Xóa chủ đề Thửa đất').click();
  await dock.getByRole('button',{name:'Xóa',exact:true}).click();
  await expect(button('Áp dụng chủ đề Thửa đất')).toHaveCount(0);
  await expect(page.locator('.gis-layer')).toHaveCount(2);
  expect(service.history.length).toBe(1);
});

test('DOCK-08 · mutually exclusive group survives rename, show all and project reload',async t=>{
  const {page,button}=await session(t);
  const names=page.locator('[data-tree-layer]');
  await names.first().click();await names.last().click({modifiers:['Control']});
  await button('Gộp 2 lớp đã chọn').click();
  const group=async name=>{
    await page.getByLabel('Đường dẫn nhóm').fill(name);
    await page.getByRole('dialog').getByRole('button',{name:'Áp dụng'}).click();
  };
  await group('Khảo sát');
  const heading=page.locator('[data-tree-group]').first();
  await heading.click({button:'right'});
  await page.getByRole('menuitem',{name:'Chỉ hiện một lớp trong nhóm'}).click();
  const a=page.getByLabel('Hiển thị Điểm khảo sát',{exact:true}),b=page.getByLabel('Hiển thị Ranh giới',{exact:true});
  const checked=page.locator('.gis-layer input[type=checkbox]:checked');
  await expect(checked).toHaveCount(1);
  await a.check();await expect(b).not.toBeChecked();
  await b.check();await expect(a).not.toBeChecked();
  await heading.press('F2');await group('Đo vẽ');
  await button('Hiện tất cả lớp').click();
  await expect(checked).toHaveCount(1);
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await expect(heading).toContainText('Đo vẽ');
  await expect(checked).toHaveCount(1);
  await a.check();await expect(b).not.toBeChecked();
  await heading.click({button:'right'});
  await page.getByRole('menuitem',{name:'Cho hiện nhiều lớp'}).click();
  await b.check();await expect(checked).toHaveCount(2);
});

test('DOCK-08 · read-only presets cannot publish or apply after layer read revocation',async t=>{
  const {page,button,service}=await session(t);
  service.readOnly=true;
  await page.reload();
  const hidden=page.getByLabel('Hiển thị Ranh giới',{exact:true});
  await hidden.uncheck();
  await button('Chủ đề bản đồ').click();
  const dock=page.locator('.ovg-themes');
  await dock.getByLabel('Tên chủ đề mới').fill('Riêng');
  await dock.getByRole('button',{name:'Lưu',exact:true}).click();
  await hidden.check();
  await button('Áp dụng chủ đề Riêng').click();
  await expect(hidden).not.toBeChecked();
  await expect(button('Lưu bản đồ')).toBeDisabled();
  service.layers[1].wire.capabilities.find(c=>c.name==='feature_read').actor_authorized=false;
  await page.reload();
  await button('Chủ đề bản đồ').click();
  await button('Áp dụng chủ đề Riêng').click();
  await expect(dock).toContainText('Chưa áp dụng');
  expect(service.history.length).toBe(0);
});

test('DOCK-08 · a denied lazy page is removed from both views without hiding allowed layers',async t=>{
  const {page,button,service}=await session(t);
  const show=page.getByLabel('Hiển thị Ranh giới',{exact:true});
  await show.uncheck();
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  const id=service.layers[1].wire.id;
  let hits=0;
  await page.route('**/layers/'+id+'/features?*',r=>{hits++;return r.fulfill({status:403,json:{}})});
  await page.reload();await expect(show).not.toBeChecked();
  const panel=await compare(page,button);
  await panel.locator('summary').click();
  expect(hits).toBe(0);
  // A 403 can remove the checkbox before Playwright checks its new state.
  await panel.getByLabel('Ranh giới',{exact:true}).click();
  await expect(show).toBeDisabled();
  await expect(panel.getByLabel('Ranh giới',{exact:true})).toHaveCount(0);
  await expect(panel.locator('output')).toContainText('1 lớp · 2 đối tượng');
  expect(hits).toBe(1);
});

test('DOCK-08 · legacy HIDE hides the active layer and SHOW restores every readable layer',async t=>{
  const {page,find,service}=await session(t);
  const shown=page.getByLabel('Hiển thị Ranh giới',{exact:true}),other=page.getByLabel('Hiển thị Điểm khảo sát',{exact:true});
  await page.locator('[data-tree-layer="'+service.layers[1].wire.id+'"]').click();
  await expect((await find('HIDE')).first()).toHaveAttribute('data-command','gis:layer.hide');
  await page.keyboard.press('Enter');
  await expect(shown).not.toBeChecked();
  await expect(other).toBeChecked();
  await find('HIDE');
  await expect(page.locator('dialog[open] [data-command="gis:layer.hide"]')).toHaveCount(0);
  await expect((await find('SHOW')).first()).toHaveAttribute('data-command','gis:layer.show_all');
  await page.keyboard.press('Enter');
  await expect(shown).toBeChecked();
  await find('SHOW');
  await expect(page.locator('dialog[open] [data-command="gis:layer.show_all"]')).toHaveCount(0);
});
