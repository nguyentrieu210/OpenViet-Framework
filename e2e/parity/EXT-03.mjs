import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import {fixture} from '../spatial-jpeg.mjs';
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
  await page.getByLabel('Chọn ảnh JPEG').setInputFiles([item,item]);
  await button('Kiểm tra ảnh bay').click();
  const report=page.getByRole('dialog',{name:'Kiểm tra ảnh bay'});
  await expect(report).toContainText('2 ảnh · 1 trùng');
  await report.getByRole('button',{name:'Đóng'}).click();await button('Xem trên GIS').click();
  const target=page.getByRole('dialog',{name:'Điểm chụp Flycam'});
  const welcome=page.locator('.ovg-welcome button').filter({hasText:'Địa chính Đà Lạt'});
  await expect(target.or(welcome).first()).toBeVisible();
  if(await welcome.isVisible())await welcome.click();
  await expect(target).toContainText('Lưu 2 điểm');
  await target.getByRole('button',{name:'Hủy'}).click();
  await expect(target).toHaveCount(0);
});
