import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { session } from './session.mjs';
import { fixture } from '../spatial-jpeg.mjs';

import {audit,assess} from '../../apps/web/src/flycam/survey.ts';
import {readPhoto} from '../../apps/web/src/flycam/photos.ts';
import {fit,sha} from '../../packages/workbench/src/gis/controlPoints.ts';
import {flightPoints} from '../../packages/workbench/src/gis/flightPoints.ts';
test('EXT-03 · duplicate bytes vs names, GPS omissions and independent GCP residual',async()=>{
  const file=fixture(),missing=new File([new Uint8Array([255,216,255,217])],file.name);
  const photos=await Promise.all([file,file,missing].map(readPhoto));
  const rows=await audit(photos,sha,new AbortController().signal);
  assert.equal(rows[1].duplicate,0);assert.equal(rows[2].duplicate,null);assert.ok(rows[2].sameName);assert.equal(rows[2].position,null);
  const marks=[[0,0],[100,0],[0,100],[80,90]].map(([x,y],i)=>({id:String(i),x,y,role:i===3?'check':'control',
    lon:106+x*.00001,lat:10-y*.00001+(i===3?.0001:0)}));
  const a=assess(marks,fit);
  assert.ok(a.controlRms<.0001&&a.checkRms>11&&a.checkRms<11.2);
  assert.throws(()=>assess(marks.slice(0,3),fit));
  assert.throws(()=>assess([...marks,marks[0]],fit));
  await assert.rejects(flightPoints(new File(['{}'],'bad.geojson')));
});
test('EXT-03 · Flycam audit, inspect transfer to online project without auto write',async t=>{
  const {page,button}=await session(t);
  await page.goto(new URL('/app?app=openviet_flycam',page.url()).href);
  const gps=Buffer.from(await fixture().arrayBuffer());
  const jpeg=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),'base64');
  const item={name:'flight.jpg',mimeType:'image/jpeg',buffer:Buffer.concat([gps.subarray(0,-2),jpeg.subarray(2)])};
  const next=Buffer.from(await fixture(true,({ text })=>text(188,'2026:12:15 06:00:01')).arrayBuffer());
  const second={...item,buffer:Buffer.concat([next.subarray(0,-2),jpeg.subarray(2)])};
  await page.getByLabel('Chọn ảnh JPEG').setInputFiles([item,item,second]);
  await button('Kiểm tra ảnh bay').click();
  const report=page.getByRole('dialog',{name:'Kiểm tra ảnh bay'});
  await expect(report).toContainText('3 ảnh · 1 trùng');
  await report.getByRole('button',{name:'Đóng'}).click();await button('Xem trên GIS').click();
  const target=page.getByRole('dialog',{name:'Điểm chụp Flycam'});
  const welcome=page.locator('.ovg-welcome button').filter({hasText:'Địa chính Đà Lạt'});
  await expect(target.or(welcome).first()).toBeVisible();
  if(await welcome.isVisible())await welcome.click();
  await expect(target).toContainText('Lưu 2 điểm');
  await target.getByRole('button',{name:'Hủy'}).click();
  await expect(target).toHaveCount(0);
});

async function download(page, button) {
  const pending = page.waitForEvent('download');
  await button.click();
  return JSON.parse(await readFile(await (await pending).path(), 'utf8'));
}

test('EXT-03 · review JPEGs locally and transfer distinct WGS84 captures', async (t) => {
  const { page, button } = await session(t);
  await page.goto(new URL('/app?app=openviet_flycam', page.url()).href);
  const input = page.getByLabel('Chọn ảnh JPEG');
  await expect(input).toBeAttached();
  const zip = '/downloads/flycam/OpenViet-Flycam-Windows-x64.zip';
  await expect(page.getByRole('link', { name: 'Tải Windows x64' })).toHaveAttribute('href', zip);
  await expect(page.getByRole('link', { name: 'SHA-256' })).toHaveAttribute('href', zip + '.sha256');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(r.url());
  });
  const image = Buffer.from(
    await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),
    'base64',
  );
  const jpeg = (name, buffer) => ({ name, mimeType: 'image/jpeg', buffer });
  async function capture(change) {
    const header = Buffer.from(await fixture(true, change).arrayBuffer());
    return Buffer.concat([header.subarray(0, -2), image.subarray(2)]);
  }
  const original = await capture();
  const different = await capture(({ text }) => text(188, '2026:12:15 06:00:01'));
  const wrong = await capture(({ entry, u16, text }) => {
    u16(80, 7);
    entry(154, 18, 2, 6, 264);
    text(264, 'NAD27');
  });
  await input.setInputFiles([
    jpeg('A.jpg', original),
    jpeg('B.jpg', image),
    jpeg('A.jpg', different),
    jpeg('C.jpg', wrong),
  ]);
  const rows = page.locator('.ov-fly-list button');
  await expect(rows).toHaveCount(4);
  await input.setInputFiles([jpeg('Copy.jpg', original)]);
  await expect(rows).toHaveCount(5);
  const points = await download(page, page.getByRole('button', { name: /Xuất GeoJSON/ }));
  assert.deepEqual(
    points.features.map((f) => f.properties.name),
    ['A.jpg', 'A.jpg'],
  );
  assert.deepEqual(
    points.features.map((f) => f.geometry.coordinates),
    [
      [105.25, 10.5],
      [105.25, 10.5],
    ],
  );
  assert.deepEqual(
    points.features.map((f) => f.properties.captured),
    ['15/12/2026 06:00:00', '15/12/2026 06:00:01'],
  );
  await page.getByLabel('Lọc ảnh').selectOption('Bản trùng');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('figcaption')).toContainText('Trùng ảnh số 1');
  await page.getByLabel('Lọc ảnh').selectOption('Lỗi');
  await expect(page.locator('figcaption')).toContainText('WGS84');
  await page.getByLabel('Lọc ảnh').selectOption('Thiếu GPS');
  await expect(rows).toHaveCount(1);
  await page.getByLabel('Lọc ảnh').selectOption('Tất cả');
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  assert.deepEqual(writes, []);
});
