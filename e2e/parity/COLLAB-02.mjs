import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('COLLAB-02 · reference by version, SHA mismatch, known transform, handle and rejection on revocation',async t=>{
  const {page,button}=await session(t);
  const id=crypto.randomUUID(),doc={id,filename:'Thửa.dxf',format:'dxf',version:1,sha256:'a'.repeat(64)};
  let mismatch=true,revoked=false;
  const ref={ok:true,survey_grade:false,document_id:id,version:1,crs_code:3857,read_only:true,declared_insunits:6,entity_counts:{POINT:2},
    placement:{crs_code:3857,algorithm:'similarity-grid-2d-v1',survey_grade:false,units:'meter',scale:1,rotation_radians:0,
      origin_m:[0,0],translation:[11800000,1200000],rmse_grid_m:0,cad_document_id:id,cad_document_version:1},
    features:[0,1].map(i=>({handle:'A'+i,entity:'POINT',layer:'Khảo sát',geometry:{type:'Point',coordinates:[11800000+i*10,1200000]}}))};
  await page.route('**/cad/documents**',r=>r.fulfill(revoked?{status:403,json:{}}:{json:{items:[doc]}}));
  await page.route('**/cad/documents/*/versions/1/reference',r=>{
    assert.equal(r.request().method(),'POST');
    assert.equal(r.request().postDataJSON().georef.controls.length,3);
    return r.fulfill({json:{...ref,sha256:mismatch?'f'.repeat(64):doc.sha256}});
  });
  await button('Xem').click();await page.getByRole('menuitem',{name:'Tham chiếu CAD'}).click();
  const box=page.locator('.ovg-ref-form'),cad=page.locator('[data-cad-version]');
  await box.getByLabel('Đặt bằng điểm khống chế').check();
  await box.getByLabel('Điểm khống chế CAD').fill('0 0 11800000 1200000\n10 0 11800010 1200000\n0 10 11800000 1200010');
  await button('Hiện trên bản đồ').click();await expect(box).toContainText('Không xác minh');
  await expect(cad).toHaveCount(0);mismatch=false;
  await button('Hiện trên bản đồ').click();await expect(cad).toHaveCount(1);
  await box.getByLabel('Phần tử CAD').selectOption('A1');
  await expect(box).toContainText('X 10.000 Y 0.000');
  await expect(box).toContainText('GIS đã tải (3)');
  revoked=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(cad).toHaveCount(0);await expect(box).not.toContainText('Thửa.dxf');
});
