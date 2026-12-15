import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function manager(page,button){
  await button('Cơ sở dữ liệu').click();
  await page.getByRole('menuitem',{name:'Quản lý nguồn dữ liệu'}).click();
  const dlg=page.getByRole('dialog',{name:'Quản lý nguồn dữ liệu'});
  await expect(dlg).toBeVisible();
  return dlg;
}

test('DOCK-04 · open a read-only PostGIS layer, preview coordinates, cancel a pending read',async t=>{
  const {page,button,service}=await session(t);
  const visible=page.getByLabel('Hiển thị Ranh giới',{exact:true});
  await visible.uncheck();
  const dlg=await manager(page,button);
  await dlg.getByRole('button',{name:/Ranh giới/}).click();
  await expect(dlg).toContainText('Chỉ đọc');
  const open=dlg.getByRole('button',{name:'Mở trên bản đồ'});
  const preview=dlg.getByRole('button',{name:'Xem trước'});
  await expect(open).toBeDisabled();
  await preview.click();
  await expect(dlg.getByTestId('gis-source-canvas')).toBeVisible();
  await expect(dlg.locator('tbody')).toContainText('108.432000, 11.935000');
  await dlg.getByRole('combobox').selectOption('3857');
  await expect(dlg.locator('tbody')).toContainText(/ m/);
  await expect(visible).not.toBeChecked();
  let release;
  const stalled=new Promise(resolve=>{release=resolve});
  const pattern='**/layers/*/features?*';
  await page.route(pattern,async route=>{await stalled;await route.fallback()});
  try{
    await open.click();
    await expect(dlg.getByRole('status')).toContainText('Đang tải Ranh giới');
    await dlg.getByRole('button',{name:'Hủy tải'}).click();
    await expect(open).toBeEnabled();
  }finally{release();await page.unroute(pattern)}
  await expect(visible).not.toBeChecked();
  await open.click();
  await expect(dlg).toHaveCount(0);
  await expect(visible).toBeChecked();
  await expect(button('Hệ tọa độ hiển thị')).toContainText('EPSG:3857');
  await expect(button('Chỉnh sửa Ranh giới')).toBeDisabled();
  expect(service.layers[1].wire.source.stored_crs.code).toBe(4326);
});

test('DOCK-04 · external read-only sample uses the registered provider and discards rejected samples',async t=>{
  const {page,button,service}=await session(t);
  const {organization_id,project_id,id}=service.layers[0].wire;
  const connection={organization_id,project_id,id,name:'Địa giới',layer_identifier:'demo',protocol:'wfs',
    crs_codes:[4326],cache_generation:2,lifecycle:'active',read_only:true};
  await page.route('**/external-sources',r=>r.fulfill({json:{items:[connection]}}));
  let requests=0;
  await page.route('**/external-sources/*/preview',r=>{
    requests++;
    const req=r.request();
    expect(req.method()).toBe('POST');
    expect(req.headers()['x-openvietgis-csrf']).toBeTruthy();
    expect(req.postDataJSON()).toEqual({});
    if(requests===2)return r.fulfill({status:403,json:{code:'PROVIDER_DISABLED'}});
    return r.fulfill({json:{connection_id:id,cache_generation:2,scope:'operator_approved_sample',availability:'available',
      layer_identifier:'demo',crs:4326,attribution:'Nguồn thử',license_text:'Nội bộ',
      feature_collection:{type:'FeatureCollection',features:[{type:'Feature',properties:{name:'Mẫu WFS'},
        geometry:{type:'Point',coordinates:[105,12]}}]}}});
  });
  const dlg=await manager(page,button);
  await dlg.getByRole('button',{name:'Kết nối ngoài'}).click();
  await dlg.getByRole('button',{name:/Địa giới/}).click();
  const preview=dlg.getByRole('button',{name:'Xem trước'});
  await preview.click();
  await expect(dlg).toContainText('Mẫu WFS');
  await expect(dlg).toContainText('Nguồn thử');
  await expect(dlg.getByRole('button',{name:'Mở trên bản đồ'})).toHaveCount(0);
  await preview.click();
  await expect(dlg.getByRole('alert')).toContainText('chưa cho phép');
  await expect(dlg).not.toContainText('Mẫu WFS');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('gis-map-canvas')).toBeVisible();
});
