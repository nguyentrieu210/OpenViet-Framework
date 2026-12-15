import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {readAll} from '../../packages/workbench/src/gis/tablePlan.ts';
import {summarize} from '../../packages/workbench/src/gis/fieldMath.ts';

test('TABLE-08 · complete statistics require a stable unbroken snapshot',async()=>{
  const rows=Array.from({length:101},(_,id)=>({id:String(id),properties:{n:id===1?null:id}}));
  const calls=[];
  const scan=delta=>readAll({attributePage:async(_,__,q)=>{
    calls.push(q);
    return {rows:rows.slice(q.offset,q.offset+100),total:101,fingerprint:'f',more:!q.offset,...(q.offset?delta:{})};
  }},{},{},new AbortController().signal,()=>{});
  const found=await scan({});
  assert.equal(calls[1].fingerprint,'f');
  assert.deepEqual(summarize(found,'n','')[0],{name:'Tất cả',count:101,missing:1,sum:'5049',mean:'50.49',min:'0',max:'100'});
  assert.equal(summarize(found.slice(0,100),'n','')[0].sum,'4949');
  assert.deepEqual(summarize([],'n',''),[]);
  for(const d of [{rows:[]},{rows:[rows[0]]},{fingerprint:'changed'},{total:102}])await assert.rejects(scan(d));
});

test('TABLE-08 · identify the same location across three visible layers',async t=>{
  const {page,service,button}=await session(t);
  const third=structuredClone(service.layers[0]);
  const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  third.wire.id=id(70);third.wire.source_id=third.wire.source.id=id(71);
  third.wire.name=third.wire.source.name='Đối chiếu';
  third.items[0].attributes.name='Trạm trùng';
  service.layers.push(third);
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){return type.startsWith('webgl')?null:original.call(this,type,...args)};
  });
  await page.reload();
  const welcome=page.locator('.ovg-welcome button').filter({hasText:service.projects[0].name});
  await expect(welcome.or(page.locator('.gis-layer').first()).first()).toBeVisible();
  if(await welcome.isVisible())await welcome.click();
  await expect(page.locator('.gis-layer')).toHaveCount(3);
  await button('Nhận diện tất cả lớp').click();
  const dot=page.getByTestId('gis-map-canvas').locator('[data-feature-id=a]');
  await expect(dot).toHaveCount(2);
  const box=await dot.first().boundingBox();
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
  await expect(page.locator('.ovg-picked')).toContainText('Đã chọn 3 · 3 lớp');
  await expect(page.getByLabel('Đối tượng đã chọn',{exact:true}).locator('option')).toHaveCount(4);
});
