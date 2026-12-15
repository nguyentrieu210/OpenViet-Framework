import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('STYLE-03 · first matching rule, fallback, data-driven radius and persisted order',async t=>{
  const {page,button,service}=await session(t);
  const [points]=service.layers;
  points.wire.source.schema.fields=[{...points.wire.source.schema.fields[0],nullable:true}];
  points.items.push({feature_id:'c',attributes:{name:null},geometry_state:'present',geometry:{type:'Point',coordinates:[108.449,11.943]}});
  points.wire.source.feature_count=3;
  service.layers.splice(1);
  await page.reload();
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  const open=async()=>{
    await name.dblclick();
    await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
    await dlg.locator('summary').filter({hasText:'Ký hiệu theo quy tắc'}).click();
  };
  await open();
  for(const [title,when,color] of [['Có tên','"name" IS NOT NULL','#123456'],['Riêng A',`"name" = 'Mốc A'`,'#abcdef']]){
    await button('+ Quy tắc').click();
    await dlg.getByLabel('Tên quy tắc').fill(title);
    await dlg.getByLabel('Điều kiện ký hiệu').fill(when);
    await dlg.getByLabel('Màu',{exact:true}).fill(color);
  }
  await expect(dlg.getByText('1 · Có tên (2)')).toBeVisible();
  await expect(dlg.getByText('2 · Riêng A (0)')).toBeVisible();
  await button('Ưu tiên hơn').click();
  await dlg.locator('summary').filter({hasText:'Ghi đè theo thuộc tính'}).click();
  await dlg.getByLabel('Thuộc tính ký hiệu').selectOption('size');
  await dlg.getByLabel('Giá trị ký hiệu').fill(`if("name" = 'Mốc A', 11, 4)`);
  await expect(dlg.getByText('Số · 11')).toBeVisible();
  await button('Dùng quy tắc').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  const list=page.locator('.ovg-layer-dock .ovg-class-legend');
  await expect(list.locator('small')).toHaveText(['1','1','1']);
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await expect(list.locator('em')).toContainText('Ký hiệu thay đổi theo dữ liệu');
  await expect(list.locator('i').first()).toHaveCSS('color','rgb(171, 205, 239)');
  await expect(list.locator('span')).toHaveText(['Riêng A','Có tên','Mặc định']);
  await expect(list.locator('small')).toHaveText(['1','1','1']);
  const surface=page.locator('.ovg-surface').first();
  await expect(surface).toHaveAttribute('data-engine','maplibre');
  await expect.poll(async()=>page.evaluate(async data=>{
    const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();
    const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
    const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
    const rgba=ctx.getImageData(0,0,c.width,c.height).data;
    let a=0,b=0;
    for(let i=0;i<rgba.length;i+=4){
      const rgb=rgba[i]*65536+rgba[i+1]*256+rgba[i+2];
      if(rgb===0xabcdef)a++;
      if(rgb===0x123456)b++;
    }
    return a>150&&b>10&&b*3<a;
  },(await surface.screenshot()).toString('base64'))).toBe(true);
  await open();
  await button('Xóa quy tắc').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await expect(list).toHaveCount(0);
});
