import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('COLLAB-01 · project DEM via authenticated tiles, visible feature, linked pitch and return',async t=>{
  const {page,button}=await session(t,{imagePolicy:true});
  const canvas=page.getByTestId('gis-map-canvas');
  const id=crypto.randomUUID(),dem={id,name:'Đồi 1',width:8,height:8,bands:1,epsg:4326,method:'band',
    stats:{min:0,max:200,valid:62,nodata:2,mean:100,std:55},bounds:[108,11,109,13],maxzoom:12,tile_count:50,byte_size:60000,legend:[0,200]};
  let requests=0;
  await page.route('**/raster/layers',r=>r.fulfill({json:{items:[dem]}}));
  const tile=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=c.height=256;
    const ctx=c.getContext('2d');ctx.fillStyle='#808080';ctx.fillRect(0,0,256,256);
    return c.toDataURL().split(',')[1];
  }),'base64');
  const photos=[];
  await page.route('https://mt0.google.com/**',r=>{
    photos.push(r.request().resourceType());
    return r.fulfill({contentType:'image/png',headers:{'access-control-allow-origin':'*'},body:tile});
  });
  await page.route('**/raster/layers/'+id+'/tiles/**',r=>{
    if(r.request().headers().authorization)requests++;
    return r.fulfill({contentType:'image/png',body:tile});
  });
  await expect(canvas).toHaveAttribute('data-pitch','0');
  await button('Xem').click();await page.getByRole('menuitem',{name:'Cảnh 3D'}).click();
  const dock=page.locator('.ovg-spatial-review');
  const scene=dock.locator('.ovg-relief');
  await expect(scene).toHaveAttribute('data-ready','true',{timeout:14000});
  await expect.poll(()=>photos.filter(type=>type==='image').length).toBeGreaterThan(0);
  await expect(dock).toContainText('3 đối tượng');
  await page.getByLabel('Hiển thị Ranh giới',{exact:true}).uncheck();
  await expect(dock).toContainText('2 đối tượng');
  await page.getByLabel('Hiển thị Ranh giới',{exact:true}).check();
  // 2D → 3D: pan the main map; the linked scene follows, so applying its camera back keeps the new centre.
  const center=async()=>(await canvas.getAttribute('data-center')).split(',').map(Number);
  const start=await center();
  for(let i=0;i<3;i++)await canvas.press('ArrowLeft');
  await expect.poll(async()=>Math.hypot(...(await center()).map((v,i)=>v-start[i]))).toBeGreaterThan(1);
  const panned=await center();
  await page.getByLabel('Độ nghiêng 3D').fill('33');
  await button('Áp góc sang 2D').click();
  await expect(canvas).toHaveAttribute('data-pitch','33');
  const applied=await center();
  assert.ok(Math.hypot(...applied.map((v,i)=>v-panned[i]))<.5,'3D did not follow the 2D centre: '+[start,panned,applied].join(' | '));
  await button('Góc ban đầu').click();await expect(canvas).toHaveAttribute('data-pitch','0');
  assert.ok(Math.hypot(...(await center()).map((v,i)=>v-start[i]))<.5,'original view not restored');
  await button('Địa hình').click();
  page.once('dialog',d=>d.accept());
  await dock.getByLabel('Băng cao độ mét').selectOption(id);
  await expect.poll(()=>requests,{timeout:14000}).toBeGreaterThan(0);
  await expect(dock).toContainText('0.78 m');
  await expect(scene).toHaveAttribute('data-ready','true');
  await scene.locator('canvas').click();
  await expect(page.locator('.ovg-picked')).toBeVisible({timeout:8500});
});
