import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function sources(t){
  const {page,button,service}=await session(t);
  await page.route('**/effective-permissions?*',r=>r.fulfill({json:{permissions:['project.manage','project.edit']}}));
  await button('Cơ sở dữ liệu').click();await page.getByRole('menuitem',{name:'Quản lý nguồn dữ liệu'}).click();
  const dlg=page.getByRole('dialog',{name:'Quản lý nguồn dữ liệu'});
  const click=name=>dlg.getByRole('button',{name,exact:true}).click();
  return {page,dlg,click,wire:service.layers[0].wire};
}
test('EXT-04 · OGC project manager, explicit choice, publication receipt, disable on lost permission',async t=>{
  const {page,dlg,click}=await sources(t);
  const calls=[];let layer_ids=[];
  await page.route('**/ogc/publications**',r=>{
    const q=r.request();
    if(q.method()==='GET')return r.fulfill({json:{layer_ids}});
    assert.equal(q.method(),'PUT');assert.ok(q.headers()['x-openvietgis-csrf']);
    const {published}=q.postDataJSON();calls.push(published);
    layer_ids=published?[q.url().split('/').pop()]:[];
    return r.fulfill({status:204});
  });
  await dlg.getByRole('button',{name:/Ranh giới/}).click();
  await click('Công bố OGC');page.once('dialog',d=>d.dismiss());await click('Công bố lớp');
  assert.deepEqual(calls,[]);page.on('dialog',d=>d.accept());
  await click('Công bố lớp');await click('Ngừng công bố');
  await expect(dlg).toContainText('Chưa công bố');
  await page.route('**/effective-permissions?*',r=>r.fulfill({json:{permissions:[]}}));
  await click('Công bố lớp');await expect(dlg.getByRole('alert')).toBeVisible();assert.deepEqual(calls,[true,false]);
});
test('EXT-04 · allowlisted HTTPS, no keys, source creation and revocation',async t=>{
  const {page,dlg,click,wire:{organization_id,project_id}}=await sources(t);
  const id=crypto.randomUUID(),calls=[];let rows=[];
  await page.route('**/external-sources/allowlist',r=>r.fulfill({json:{items:[{organization_id,id,hostname:'sample.test',allowed_schemes:['https'],allowed_ports:[443],enabled:true}]}}));
  await page.route('**/external-sources',r=>{
    const q=r.request();if(q.method()==='GET')return r.fulfill({json:{items:rows}});
    const body=q.postDataJSON();assert.equal(body.allowlist_id,id);assert.equal(body.endpoint_url,'https://sample.test/wms');
    assert.ok(q.headers()['x-openvietgis-csrf']);calls.push(body.protocol);
    rows=[{...body,id,organization_id,project_id,lifecycle:'active',read_only:true,cache_generation:1}];
    return r.fulfill({json:rows[0]});
  });
  await page.route('**/external-sources/*/revoke',r=>{rows=[];calls.push('revoke');return r.fulfill({json:{}})});
  await click('Kết nối ngoài');await click('Thêm kết nối');page.on('dialog',d=>d.accept());
  for(const [field,value] of Object.entries({url:'https://sample.test/wms?key=reject',name:'Địa giới',layer:'a',attribution:'dev',license:'test'}))
    await dlg.locator('input[name="'+field+'"]').fill(value);
  await click('Thêm nguồn');await expect(dlg.getByRole('alert')).toBeVisible();assert.deepEqual(calls,[]);
  await click('Làm mới');
  for(const [field,value] of Object.entries({url:'https://sample.test/wms',name:'Địa giới',layer:'a',attribution:'dev',license:'test'}))
    await dlg.locator('input[name="'+field+'"]').fill(value);
  await click('Thêm nguồn');await dlg.getByRole('button',{name:/Địa giới/}).click();
  await click('Quản lý kết nối');await click('Thu hồi kết nối');await expect(dlg).toContainText('Chưa có kết nối');
  assert.deepEqual(calls,['wms','revoke']);
});
