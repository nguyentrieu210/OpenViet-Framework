import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import {readFile} from 'node:fs/promises';
test('OUTPUT-07 · current selection, full pinned pages, empty and revoked layers',async t=>{
  const {page,service,button}=await session(t);
  const row=service.layers[0],tree=page.locator('[data-tree-layer]').first();
  const action=page.getByRole('menuitem',{name:'Xuất đối tượng…'});
  const dlg=page.getByRole('dialog',{name:'Xuất đối tượng'});
  async function show(){await tree.click({button:'right'});await action.click();await expect(dlg).toBeVisible()}
  async function download(format){
    await dlg.getByLabel('Định dạng').selectOption(format);
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:6000}),button('Tải xuống').click()]);
    assert.ok(file.suggestedFilename().endsWith('.'+format));
    return readFile(await file.path(),'utf8');
  }
  row.items[0].geometry.coordinates=[108.4415,11.9405];
  row.items[0].attributes.secret='hidden';
  row.items[1].attributes.name='=1+1 & <a>';
  await page.reload();await expect(button('Chỉnh sửa Điểm khảo sát')).toBeEnabled();
  await page.getByTestId('gis-map-canvas').click();
  await expect(page.locator('.gis-inspect .ovg-facts')).toContainText('°');
  await show();await dlg.getByLabel('Phạm vi').selectOption('selected');
  const data=JSON.parse(await download('geojson'));
  assert.equal(data.features.length,1);assert.deepEqual(data.features[0].properties,{name:'Mốc A'});
  await show();assert.ok((await download('csv')).includes("'=1+1"));
  await show();assert.match(await download('kml'),/&amp; &lt;a&gt;/);
  await show();assert.match(await download('gpx'),/<wpt lat=/);
  await show();assert.match(await download('dxf'),/POINT/);
  for(let i=0;i<499;i++)row.items.push({...row.items[0],feature_id:'pt_'+i});
  row.wire.source.feature_count=501;
  await page.reload();await show();
  assert.equal(JSON.parse(await download('geojson')).features.length,501);
  row.items=[];row.wire.source.feature_count=0;
  await page.reload();await show();
  assert.deepEqual(JSON.parse(await download('geojson')).features,[]);
  await show();
  row.wire.access_actions=['read'];
  await button('Tải xuống').click();
  await expect(dlg.getByRole('alert')).toContainText('quyền xuất');
  await page.keyboard.press('Escape');
  await page.reload();await tree.press('Shift+F10');
  await expect(action).toBeDisabled();
});
