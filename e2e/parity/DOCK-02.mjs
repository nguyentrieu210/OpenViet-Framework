import test from 'node:test';
import {expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {session} from './session.mjs';

test('DOCK-02 · stack, float, resize, exchange profiles, reload and reattach inside the viewport',async t=>{
  const {page,button}=await session(t);
  const layers=page.locator('.ovg-layer-dock'),browser=page.locator('.ovg-browser');
  const source=page.locator('.ovg-dock-title').filter({hasText:'Trình duyệt'});
  const stack=page.locator('.dv-tabs-container').filter({hasText:'Lớp dữ liệu'});
  const frame=page.locator('.ovg-online .dv-resize-container');
  const map=page.locator('.ovg-project-map');
  const dialog=page.getByRole('dialog',{name:'Bố cục làm việc'});
  const name=dialog.getByLabel('Tên bố cục');
  const library=async()=>{
    await button('Thiết lập').click();
    await page.getByRole('menuitem',{name:'Bố cục làm việc',exact:true}).click();
    await expect(dialog).toBeVisible();
  };
  async function contained(){
    await expect(frame).toBeVisible();
    await expect.poll(()=>frame.evaluate(el=>{
      const r=el.getBoundingClientRect(),box=el.closest('.dv-shell').getBoundingClientRect();
      return r.left>=box.left-1&&r.top>=box.top-1&&r.right<=box.right+1&&r.bottom<=box.bottom+1;
    })).toBe(true);
    await expect(button('Gắn lại Trình duyệt')).toBeInViewport();
    assert.ok((await map.boundingBox()).width>255);
  }
  await source.dragTo(layers,{sourcePosition:{x:18,y:11}});
  await expect(stack).toContainText('Trình duyệt');
  await page.reload();
  await expect(stack).toContainText('Trình duyệt');
  await button('Tách khung Trình duyệt').click();
  await contained();
  await expect(layers).toBeVisible();
  const grip=await frame.locator('.dv-resize-handle-right').boundingBox();
  const w=(await frame.boundingBox()).width;
  await page.mouse.move(grip.x+grip.width/2,grip.y+70);
  await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2+72,grip.y+70,{steps:8});
  await page.mouse.up();
  await expect.poll(async()=>(await frame.boundingBox()).width).toBeGreaterThan(w+60);
  await library();
  await name.fill('Lớp và nguồn');
  await button('Lưu bố cục').click();
  await dialog.getByTitle('Đổi tên Lớp và nguồn').click();
  await name.fill('Biên tập');
  await button('Đổi tên').click();
  const pending=page.waitForEvent('download');
  await dialog.getByTitle('Xuất Biên tập').click();
  const file=await pending;
  await button('Đóng thư viện').click();
  await page.setViewportSize({width:1024,height:560});
  await contained();
  t.diagnostic('Narrow desktop '+JSON.stringify(await frame.boundingBox()));
  await page.reload();
  await contained();
  await button('Gắn lại Trình duyệt').click();
  await expect(frame).toHaveCount(0);
  await library();
  await name.fill('Nhập lại');
  await dialog.getByLabel('Tệp bố cục').setInputFiles(await file.path());
  await dialog.getByTitle('Mở Nhập lại').click();
  await file.delete();
  await contained();
  await expect.poll(async()=>(await frame.boundingBox()).width).toBeGreaterThan(w+60);
  await page.setViewportSize({width:1440,height:870});
  await button('Khôi phục bố cục QGIS').click();
  await expect(frame).toHaveCount(0);
  await expect(map).toBeVisible();
  await expect(browser).toBeVisible();
  await expect(layers).toBeVisible();
  assert.ok((await browser.boundingBox()).y<(await layers.boundingBox()).y);
  await library();
  await dialog.getByTitle('Mở Biên tập').click();
  await contained();
});

test('DOCK-02 · built-in layouts keep the selected point and camera, with a separate named layout',async t=>{
  const {page,button,find}=await session(t);
  const library=async()=>{
    await button('Thiết lập').click();
    await page.getByRole('menuitem',{name:'Bố cục làm việc',exact:true}).click();
  };
  await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
  await page.locator('dialog[open] [role=option]').first().click();
  const selected=page.locator('.ovg-selection circle').last();
  await expect(selected).toHaveAttribute('r','7');
  const pos=page.getByLabel('Giá trị tọa độ');
  const scale=page.getByLabel('Mẫu số tỷ lệ');
  const center=await pos.inputValue(),denominator=await scale.inputValue();
  const map=page.locator('.ovg-project-map'),table=page.locator('.ovg-table');
  const details=page.locator('.gis-inspect'),layers=page.locator('.ovg-layer-dock');
  const box=async node=>{await expect(node).toBeVisible();return node.boundingBox()};
  const analysis=async()=>{
    const a=await box(details),b=await box(map),c=await box(layers),d=await box(table);
    assert.ok(a.x+a.width<=b.x&&b.x+b.width<=c.x&&c.y+c.height<=d.y&&d.x===c.x);
  };
  await library();
  await page.getByLabel('Tên bố cục').fill('Khảo sát');
  await button('Lưu bố cục').click();
  for(const choice of ['QGIS','Bản đồ','Phân tích']){
    await button('Dùng bố cục '+choice).click();
    await expect(page.getByRole('dialog',{name:'Bố cục làm việc'})).toHaveCount(0);
    await expect(selected).toHaveAttribute('r','7');
    await expect(pos).toHaveValue(center);
    await expect(scale).toHaveValue(denominator);
    if(choice==='QGIS'){
      const a=await box(page.locator('.ovg-browser')),b=await box(layers),c=await box(map),d=await box(table);
      assert.ok(a.y+a.height<=b.y&&b.x+b.width<=c.x&&d.x===c.x&&d.y>=c.y+c.height);
    }else if(choice==='Bản đồ'){
      await expect(page.locator('.ovg-browser,.gis-inspect,.ovg-table')).toHaveCount(0);
      await expect(page.locator('.ovg-desktop')).toHaveAttribute('data-icons','small');
    }else await analysis();
    if(choice!=='Phân tích')await library();
  }
  await page.reload();
  await analysis();
  await library();
  await page.getByTitle('Mở Khảo sát',{exact:true}).click();
  await expect(table).toHaveCount(0);
  const canvas=await box(map);
  assert.ok((await box(details)).x>=canvas.x+canvas.width);
});
