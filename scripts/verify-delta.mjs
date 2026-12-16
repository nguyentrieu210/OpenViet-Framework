import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {stripTypeScriptTypes} from 'node:module';
import {expect} from '@playwright/test';
import {session} from '../e2e/parity/session.mjs';
const src=readFileSync('packages/workbench/src/gis/delta.ts','utf8');
const binary=Buffer.from(src.match(/const binary='([^']+)'/)[1],'base64');
const {instance}=await WebAssembly.instantiate(binary);
const fold=instance.exports.fold;
for(const [a,b,c] of [[7,8,0],[1,2,3],[2,1,3],[7,1,7],[8,7,16],[1,8,8],[1,1,1]])assert.equal(fold(a,b),c);
if(!process.argv.includes('--browser')){
  for(const cwd of ['packages/workbench','apps/web'])execFileSync('node_modules/.bin/tsc',['--noEmit'],{cwd,stdio:'inherit'});
  execFileSync('node_modules/.bin/vite',['build'],{cwd:'apps/web',stdio:'inherit'});
}
process.env.OVF_GIS_DIST='apps/web/dist';
for(const mode of ['ack','conflict','lost'])test(mode,async t=>{
  const {page,find,button,service,open}=await session(t,{expectedWrites:mode==='ack'?1:0});
  await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
  await page.keyboard.press('Enter');
  await button('Sửa thuộc tính').click();
  await page.getByRole('dialog',{name:'Sửa thuộc tính'}).getByLabel(/^Tên/).fill('Bản cục bộ');
  await page.context().setOffline(true);
  await expect(page.locator('dialog[open] button[type=submit]')).toHaveCount(1);await button('Lưu thay đổi').click();
  await expect(page.getByText(/Đã lưu ngoại tuyến/)).toBeVisible();
  assert.equal(service.writes.length,0);
  let count=0;
  await page.route('**/changesets',r=>{
    count++;
    if(mode==='lost')return r.abort();
    if(mode==='conflict')return r.fulfill({status:409,json:{code:'CONTENT_REVISION_CONFLICT'}});
    return r.fallback();
  });
  await page.context().setOffline(false);
  if(mode==='ack'){await open();await expect(button('Bỏ lô')).toBeVisible()}
  await expect.poll(()=>count,{timeout:10000}).toBe(1);
  if(mode==='ack'){
    await expect(button('Bỏ lô')).toHaveCount(0);
    assert.equal(service.writes[0].operations[0].properties.name,'Bản cục bộ');
    assert.ok(!('geometry' in service.writes[0].operations[0]));
  }else{
    await expect(button('Bỏ lô')).toBeEnabled();
    if(mode==='lost'){await button('Đối soát').click();await expect(button('Đối soát')).toBeEnabled()}
    assert.equal(count,1);
  }
});

test('atomic journal and account isolation',async t=>{
  const {page}=await session(t);
  const code=stripTypeScriptTypes(src.slice(src.indexOf('export function journal'),src.indexOf('export function overlay')).replace('export ',''));
  const result=await page.evaluate(async code=>{
    const journal=Function(code+';return journal')();
    const race=await Promise.allSettled(['a','b'].map(stamp=>journal('userA',{after:{stamp}})));
    return [race.filter(r=>r.status==='fulfilled').length,!!await journal('userA'),!!await journal('userB')];
  },code);
  assert.deepEqual(result,[1,true,false]);
});
await import('../e2e/parity/COLLAB-09.mjs');
