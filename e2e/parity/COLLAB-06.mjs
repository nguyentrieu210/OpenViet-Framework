import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
test('COLLAB-06 · official registry, transition, inspect permissions and deactivate without deleting',async t=>{
  const {page,service,button}=await session(t);
  const id=()=>crypto.randomUUID(),base={extension_key:'demo.gis',version:'2',display_name:'Cao độ',api_compatibility:'v1',
    permissions:['project.read'],organization_id:service.projects[0].organization_id,enabled:true};
  const old={...base,id:id(),version:'1'},next={...base,id:id()},manifests=[old],calls=[];
  const row={id:id(),manifest_id:old.id,manifest_version:'1',extension_key:base.extension_key,revision:1,status:'active'};
  await page.route('**/extensions/**',r=>{
    const q=r.request(),path=new URL(q.url()).pathname,leaf=path.split('/').pop();
    // Activation state is per project; only the organization catalog is shared.
    if(path.includes('/activations'))assert.ok(path.includes('/projects/'+service.projects[0].id+'/extensions/activations'),path);
    if(q.method()==='GET')return r.fulfill({json:{items:({official:[base],manifests,activations:[row]})[leaf]}});
    assert.ok(q.headers()['x-openvietgis-csrf']);calls.push(leaf);
    if(leaf==='register')manifests.push(next);
    if(leaf==='transition'){
      assert.deepEqual(q.postDataJSON(),{expected_manifest_id:old.id,target_manifest_id:next.id});
      Object.assign(row,{manifest_id:next.id,manifest_version:'2',revision:2});
    }
    if(leaf==='deactivate')row.status='disabled';
    if(leaf==='activations')row.status='active';
    return r.fulfill({json:{ok:true}});
  });
  await button('Xử lý').click();await page.getByRole('menuitem',{name:'Tiện ích GIS'}).click();
  const dialog=page.locator('.ovg-plugins');
  page.once('dialog',d=>d.dismiss());await button('Đăng ký cho tổ chức').click();assert.deepEqual(calls,[]);
  page.on('dialog',d=>d.accept());await button('Đăng ký cho tổ chức').click();
  await expect(dialog).toContainText('API v1');await expect(dialog).toContainText('project.read');
  await button('Chuyển phiên bản').click();await expect(dialog).toContainText('Đang bật · 2');
  await button('Tắt trong dự án').click();await button('Bật trong dự án').click();
  await expect(dialog).toContainText('Đang bật · 2');
  assert.deepEqual(calls,['register','transition','deactivate','activations']);
});
