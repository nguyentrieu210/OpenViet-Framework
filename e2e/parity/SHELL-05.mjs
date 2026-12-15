import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

function controls(page,button){
  const dialog=page.locator('.ovg-personal');
  const show=async()=>{
    await button('Thiết lập').click();
    await page.getByRole('menuitem',{name:'Phím tắt và giao diện',exact:true}).click();
    await expect(dialog).toBeVisible();
  };
  const set=async (title,key)=>{
    await button('Phím cho '+title).click();
    await page.keyboard.press(key);
  };
  const display=()=>button('Màu và thanh công cụ').click();
  const apply=()=>dialog.getByRole('button',{name:'Áp dụng',exact:true}).click();
  return {show,set,display,apply,dialog,canvas:page.getByTestId('gis-map-canvas')};
}

test('SHELL-05 · profiles remain private on shared desktop, color, per-project toolbar and per-key restore',async t=>{
  const {page,button,service,open}=await session(t);
  const {show,set,display,apply,canvas,dialog}=controls(page,button);
  const table=page.locator('.ovg-table');
  const lower=page.getByRole('toolbar',{name:'Lớp và số hóa'});
  const head=page.locator('.ovg-desktop');
  const color=dialog.getByLabel('Màu đối tượng đang chọn');
  const me=async id=>{
    const tenant_id=service.projects[0].organization_id;
    const user={user_id:id,roles:['admin'],tenant_id};
    await page.route('**/api/auth/me',r=>r.fulfill({json:user}));
    await page.route('**/gis/api/v1/session/start',r=>r.fulfill({json:{...user,organization_id:tenant_id,setup:false}}));
    await open();
  };
  const selected=async hex=>{
    await expect(button('Xem đối tượng lớp Điểm khảo sát')).toHaveAttribute('title',/Đã tải 2/);
    await expect(button('Xem đối tượng lớp Ranh giới')).toHaveAttribute('title',/Đã tải 1/);
    await canvas.press('PageDown');
    await expect(canvas.locator('[stroke="'+hex+'"],[fill="'+hex+'"]').first()).toBeVisible();
  };
  await show();
  await set('Bảng thuộc tính','F8');
  await expect(dialog.getByRole('alert')).toContainText('Chỉ bản đồ');
  await page.keyboard.press('Alt+b');
  await expect(button('Phím cho Bảng thuộc tính')).toHaveText('Alt+B');
  await set('Di chuyển ↔ Chọn','g');
  await display();
  await color.fill('#ad28b1');
  await dialog.getByLabel('Biểu tượng công cụ').selectOption('large');
  await dialog.getByLabel('Thanh lớp và số hóa').uncheck();
  await apply();
  await expect(head).toHaveAttribute('data-icons','large');
  await expect(lower).toBeHidden();
  await page.reload();
  await expect(head).toHaveAttribute('data-icons','large');
  await expect(lower).toBeHidden();
  await selected('#ad28b1');
  await canvas.press('F6');
  await expect(table).toBeHidden();
  await canvas.press('Alt+b');
  await expect(table).toBeVisible();
  await me('other');
  await expect(head).toHaveAttribute('data-icons','medium');
  await expect(lower).toBeVisible();
  await expect(button('Bảng thuộc tính')).toHaveAttribute('title',/F6$/);
  await selected('#e6670a');
  await canvas.press('a');
  await expect(button('Di chuyển bản đồ')).toHaveAttribute('aria-pressed','true');
  await me('example');
  await expect(head).toHaveAttribute('data-icons','large');
  await expect(lower).toBeHidden();
  await show();
  await button('Đặt lại Bảng thuộc tính').click();
  await expect(button('Phím cho Di chuyển ↔ Chọn')).toHaveText('G');
  await display();
  await expect(color).toHaveValue('#ad28b1');
  await button('Đặt lại thanh công cụ').click();
  await expect(color).toHaveValue('#ad28b1');
  await button('Đặt lại màu chọn').click();
  await apply();
  await expect(head).toHaveAttribute('data-icons','medium');
  await expect(lower).toBeVisible();
  await expect(button('Bảng thuộc tính')).toHaveAttribute('title',/F6$/);
  await expect(button('Di chuyển bản đồ')).toHaveAttribute('title',/· G$/);
  await page.reload();
  await selected('#e6670a');
  await canvas.press('g');
  await expect(button('Di chuyển bản đồ')).toHaveAttribute('aria-pressed','true');
  await canvas.press('g');
  await expect(button('Chọn đối tượng')).toHaveAttribute('aria-pressed','true');
});

test('SHELL-05 · same registry on menu, toolbar and palette, blocked keys, IME, stale tab and revoked grant',async t=>{
  const {page,button,open,find,service}=await session(t);
  const {show,set,apply,canvas,dialog}=controls(page,button);
  await show();
  await set('Lớp mới','Control+k');
  await expect(dialog.getByRole('alert')).toContainText('Framework');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await set('Lớp mới','b');
  await button('Hủy').click();
  await expect(button('Lớp mới')).toHaveAttribute('title','Lớp mới');
  await show();
  await set('Lớp mới','b');
  await apply();
  await expect(button('Lớp mới')).toHaveAttribute('title','Lớp mới · B');
  await button('Lớp').click();
  await expect(page.getByRole('menuitem',{name:'Lớp mới',exact:true})).toContainText('B');
  await page.keyboard.press('Escape');
  await expect((await find('newlayer')).first()).toHaveAttribute('data-command','gis:layer.manage');
  await page.keyboard.press('Escape');
  const input=page.getByLabel('Tìm nguồn',{exact:true});
  await input.press('b');
  await expect(input).toHaveValue('b');
  await canvas.dispatchEvent('keydown',{bubbles:true,key:'b',isComposing:true});
  await canvas.dispatchEvent('keydown',{bubbles:true,key:'b',repeat:true});
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await canvas.press('b');
  await expect(page.getByLabel('Tên lớp',{exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await show();
  await button('Gỡ phím Lớp mới').click();
  await page.evaluate(()=>{
    const key=Object.keys(localStorage).find(k=>k.startsWith('ovf:gis:preferences:v1:'));
    localStorage.setItem(key,localStorage.getItem(key)+' ');
  });
  await apply();
  await expect(dialog.getByRole('alert')).toContainText('cửa sổ khác');
  await button('Hủy').click();
  service.readOnly=true;
  await open();
  await expect(button('Lớp mới')).toBeDisabled();
  await canvas.press('b');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(await find('newlayer')).toHaveCount(0);
});

test('SHELL-05 · modal inherits Workbench contrast and returns keyboard focus',async t=>{
  const {page,button}=await session(t);
  const {show,dialog}=controls(page,button);
  for(const [theme,palette] of [['light','classic'],['dark','classic'],['light','rose'],['dark','mint']]){
    await page.evaluate(([a,b])=>{
      localStorage.setItem('ovf:appearance:v1',a);
      localStorage.setItem('ovf:palette:v1',b);
    },[theme,palette]);
    await page.reload();
    await show();
    await expect(page.locator('body')).toHaveAttribute('arco-theme',theme);
    if(palette!=='classic')await expect(page.locator('html')).toHaveAttribute('data-ovf-palette',palette);
    const stats=await dialog.evaluate(d=>{
      const light=color=>color.match(/\d+/g).slice(0,3).reduce((sum,n,i)=>{
        const c=Number(n)/255;
        return sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
      },0);
      return [d,d.querySelector('.ovg-apply'),d.querySelector('.ovg-combo')].map(el=>{
        const style=getComputedStyle(el),fg=light(style.color),bg=light(style.backgroundColor);
        return {bg,ratio:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)};
      });
    });
    expect(stats[0].bg<.25).toBe(theme==='dark');
    for(const sample of stats)expect(sample.ratio).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press('Escape');
    await expect(button('Thiết lập')).toBeFocused();
  }
});
