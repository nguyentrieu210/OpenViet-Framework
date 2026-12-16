import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('EXT-06 · Cloud archive, inspect, share with one reader, revoke and detect a stale file',async t=>{
  const {page,button,service}=await session(t);
  const rows=[],shares=[];let stored;
  await page.route('**/api/cloud/drive**',r=>{
    const req=r.request(),url=new URL(req.url());
    assert.ok(req.headers().authorization);
    if(url.pathname.endsWith('/actions')){
      const {id,revision,change}=req.postDataJSON();
      assert.equal(id,rows[0].id);assert.equal(revision,rows[0].revision);assert.equal(change.organization,false);
      shares.push(change.readers);rows[0].revision++;rows[0].readers=change.readers;
      return r.fulfill({json:{}});
    }
    if(url.pathname.endsWith('/download'))return r.fulfill({body:stored,contentType:'application/json'});
    if(req.method()==='POST'){
      stored=req.postDataBuffer();
      rows.push({name:decodeURIComponent(req.headers()['x-filename-utf8']),id:crypto.randomUUID(),size:stored.length,
        revision:1,modified:new Date().toISOString(),owned:true,readers:[],organization:false});
      return r.fulfill({json:{}});
    }
    return r.fulfill({json:{items:rows,max_bytes:16777216}});
  });
  page.on('dialog',d=>d.accept());
  await button('Dự án').click();await page.getByRole('menuitem',{name:'Sao lưu và khôi phục'}).click();
  const dlg=page.locator('dialog.ovg-archive'),click=name=>dlg.getByRole('button',{name,exact:true}).click();
  await click('Sao lưu bản đồ');await expect(dlg).toContainText('2 lớp · 3 đối tượng');
  assert.ok(!stored.toString().includes('test-session'));
  await click('Chia sẻ');await dlg.locator('input[name=lookup]').fill('other');
  await click('Thêm bằng mã thành viên');await click('Lưu chia sẻ');
  await expect(dlg).toContainText('Đã cập nhật quyền đọc tệp');
  await click('Chia sẻ');await click('Bỏ other');await click('Lưu chia sẻ');
  await expect(dlg).toContainText('Đã cập nhật quyền đọc tệp');
  assert.deepEqual(shares,[['other'],[]]);rows[0].revision++;
  await dlg.getByRole('button',{name:/GIS-.*ovpg/}).click();
  await expect(dlg.getByRole('alert')).toContainText('thu hồi');
  assert.equal(service.projects.length,1);
});
