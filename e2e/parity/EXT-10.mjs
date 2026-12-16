import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('EXT-10 · active module, permission loss, QR and scoped addresses, no partner execution',async t=>{
  const {page,service,button}=await session(t);
  const id=()=>crypto.randomUUID(),{organization_id,project_id}=service.layers[0].wire,scope={organization_id,project_id};
  const base={id:id(),extension_key:'house_numbering',version:'2',display_name:'Đánh số nhà',api_compatibility:'v1',
    permissions:['project.read'],organization_id,enabled:true};
  const other={...base,id:id(),extension_key:'other',display_name:'Đối tác thử',permissions:['unknown.write']};
  const row={id:id(),manifest_id:base.id,manifest_version:'2',extension_key:base.extension_key,revision:1,status:'active',runtime_compatible:true};
  const route=id();let reads=0;let foreign=false;
  await page.route('**/extensions/**',r=>r.fulfill({json:{items:({official:[base],manifests:[base,other],activations:[row]})[r.request().url().split('/').pop()]}}));
  await page.route('**/modules/house-numbering/*',r=>{
    reads++;return r.fulfill({json:{items:({routes:[{...scope,id:route,name:'Hoa Mai'}],rules:[],areas:[],
      buildings:[{...scope,id:id(),organization_id:foreign?id():organization_id,current_number:'25B',number_kind:'approved',route_id:route}]
    })[r.request().url().split('/').pop()]}});
  });
  await button('Xử lý').click();await page.getByRole('menuitem',{name:'Tiện ích GIS'}).click();
  const dialog=page.locator('.ovg-plugins');
  await button('Đối tác').click();await dialog.locator('summary').click();await expect(dialog).toContainText('unknown.write');
  await expect(dialog.getByRole('button',{name:'Bật trong dự án'})).toHaveCount(0);
  await button('Số nhà').click();await expect(dialog).toContainText('25B · Hoa Mai');
  await dialog.getByText('Mã QR mở dự án').click();await expect(dialog.getByAltText('QR dự án GIS')).toHaveAttribute('src',/^data:image\/gif/);
  foreign=true;await dialog.getByRole('button',{name:'Làm mới'}).click();
  await expect(dialog.getByRole('alert')).toBeVisible();await expect(dialog).not.toContainText('25B');
  row.status='disabled';await dialog.getByRole('button',{name:'Làm mới'}).click();
  await expect(dialog).toContainText('Chưa bật phiên bản');assert.equal(reads,8);
});
