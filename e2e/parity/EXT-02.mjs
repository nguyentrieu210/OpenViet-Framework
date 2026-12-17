import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {readFix} from '../../packages/workbench/src/gis/fieldRoute.ts';
import {projectLink} from '../../packages/workbench/src/gis/projectLink.ts';
test('EXT-02 · reject stale or out-of-domain fixes and prepare a scoped ERP handoff',()=>{
  const p={coords:{latitude:11,longitude:105,accuracy:4},timestamp:Date.now()};
  assert.deepEqual(readFix(p).point,[105,11]);
  assert.throws(()=>readFix({...p,timestamp:1}));
  assert.throws(()=>readFix({...p,coords:{...p.coords,longitude:181}}));
  const organizationId=crypto.randomUUID(),projectId=crypto.randomUUID();
  const path=projectLink({organizationId,projectId},true);
  assert.equal(path,'/app?app=openviet_erp&module=gis-expenses&ovg_org='+organizationId+'&ovg_project='+projectId);
});
test('EXT-02 · GPS on request only, denial and no signal then preview without automatic write',async t=>{
  const {page,button}=await session(t);
  await page.evaluate(()=>{
    window.requests=0;
    Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition(ok,fail){
      const n=window.requests++;
      if(n<2)return fail({code:n+1});
      ok({coords:{longitude:108.438,latitude:11.942,accuracy:8},timestamp:Date.now()});
    }}});
  });
  await button('Xem').click();await page.getByRole('menuitem',{name:'Khảo sát và dẫn đường'}).click();
  const panel=page.locator('.ovg-field-nav');
  await expect(panel).toBeVisible();
  await panel.getByText('Khảo sát GPS',{exact:true}).click();
  assert.equal(await page.evaluate(()=>window.requests),0);
  await button('Lấy vị trí hiện tại').click();
  await expect(panel).toContainText('chưa cấp quyền');
  await button('Lấy vị trí hiện tại').click();
  await expect(panel).toContainText('Không nhận được tín hiệu');
  await button('Lấy vị trí hiện tại').click();
  await expect(panel).toContainText('±8 m');
  await button('Tạo điểm GPS').click();
  const dlg=page.getByRole('dialog',{name:'Đối tượng mới'});
  await expect(dlg).toBeVisible();await expect(dlg.getByLabel(/^Tên/)).toHaveValue('');
  await dlg.getByRole('button',{name:'Hủy',exact:true}).click();
  await expect(dlg).toHaveCount(0);
});
