import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(id,c,next){return next(/^\.\/\w+$/.test(id)?id+'.ts':id,c)}});
const {encode}=await import('../../packages/workbench/src/gis/layerExport.ts');
hook.deregister();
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

test('OUTPUT-07 · inspect explicitly, require fresh parameters and approvals, replay only the same operation',async t=>{
  const {page,find,service}=await session(t);
  const {organization_id,project_id}=service.layers[0].wire;
  const {createHash,randomUUID}=await import('node:crypto');
  const bytes=Buffer.from('fixture'),sha=createHash('sha256').update(bytes).digest('hex');
  const asset={id:randomUUID(),organization_id,project_id,detected_format:'geopackage',byte_size:bytes.length,sha256:sha};
  const calls=[],posts=[];
  await page.route('**/imports/*',async route=>{
    const req=route.request(),step=req.url().split('/').pop();
    calls.push(step);
    assert.ok(req.headers()['x-openvietgis-csrf']);
    if(step==='confirm'){
      posts.push(req.postDataJSON());
      if(posts.length===1)return route.abort();
      const original=service.layers[0].wire;
      const copy=structuredClone(service.layers[0]);
      copy.wire.id=randomUUID();copy.wire.source.id=copy.wire.source_id=randomUUID();
      copy.wire.name=posts[0].layer_name;service.layers.push(copy);
      return route.fulfill({json:{...posts[0],id:randomUUID(),kind:'import',organization_id:original.organization_id,project_id,
        status:'succeeded',target_layer_id:copy.wire.id,target_source_id:copy.wire.source_id}});
    }
    const selected=step==='inspect'?req.postDataJSON().selected_member:null;
    return route.fulfill({json:{asset,inspection:{
      asset_sha256:sha,detected_format:asset.detected_format,members:[{name:'A',eligible:true,dimensions:'XY',detected_crs:3857,feature_count:3},
        {name:'B',eligible:true,dimensions:'XY',detected_crs:9210,feature_count:4},{name:'C',eligible:false,feature_count:0,reason:'Sai kiểu'}],
      selected_member:selected,requires_member_selection:!selected,requires_crs_resolution:false,
      requires_encoding_resolution:false,resolved_source_crs:9210,target_crs:4326,feature_count:selected?4:0,
      dimensions:selected?'XY':null,fields:selected?[{name:'Mã điểm',field_id:'M_i_m',type:'text',nullable:true}]:[],
      findings:[],sample_only:false,conversions:[{code:'CRS',message:'Đổi hệ',requires_approval:true}],
      confirmable:!!selected,inspection_fingerprint:(selected?'c':'a').repeat(64)
    }}});
  });
  await (await find('IMPORT')).first().click();
  const d=page.getByRole('dialog',{name:'Nhập lớp vào PostGIS'});
  const button=name=>d.getByRole('button',{name,exact:true});
  await d.locator('input[type=file]').setInputFiles({name:'Mẫu.gpkg',mimeType:'application/geopackage+sqlite3',buffer:bytes});
  assert.deepEqual(calls,[]);
  await button('Tải lên và kiểm tra').click();
  await expect(d).toContainText('Sai kiểu');
  const input=label=>d.getByLabel(label);
  await input('Lớp trong tệp').selectOption('A');
  await input('EPSG nguồn').selectOption('3857');
  await expect(input('EPSG lưu trữ').locator('option[value="32648"]')).toHaveCount(0);
  await input('EPSG lưu trữ').selectOption('5899');
  await input('Lớp trong tệp').selectOption('B');
  await expect(input('EPSG nguồn')).toHaveValue('');
  await expect(input('EPSG nguồn').locator('option').first()).toContainText('Phát hiện · EPSG:9210');
  await expect(input('EPSG lưu trữ')).toHaveValue('');
  await expect(button('Xác nhận nhập lớp')).toBeDisabled();
  await button('Kiểm tra lại').click();
  await expect(d).toContainText('4 đối tượng');
  await expect(d).toContainText('EPSG:9210 → EPSG:4326');
  await d.getByText('Cấu trúc trường dữ liệu').click();
  const mapping=d.getByRole('table',{name:'Ánh xạ trường'});
  await expect(mapping.getByRole('columnheader')).toHaveText(['Trường gốc','Mã lưu','Kiểu','Cho phép trống']);
  await expect(mapping.locator('tbody').getByRole('cell')).toHaveText(['Mã điểm','M_i_m','text','Có']);
  await expect(button('Xác nhận nhập lớp')).toBeDisabled();
  await d.getByRole('checkbox').check();
  await button('Xác nhận nhập lớp').click();
  await expect(button('Gửi lại cùng mã')).toBeEnabled();
  await page.reload();
  await expect(page.locator('[data-tree-layer]').first()).toBeVisible();
  await (await find('IMPORT')).first().click();
  await expect(d).toContainText(posts[0].operation_id);
  assert.deepEqual(calls,['upload','inspect','confirm']);
  await button('Xem lại nguồn').click();
  await expect(d.getByLabel('Tên lớp mới')).toHaveValue('');
  await d.getByLabel('Tên lớp mới').fill('Đổi tên');
  await d.getByLabel('Lớp trong tệp').selectOption('B');
  await button('Kiểm tra lại').click();
  await expect(d).toContainText('4 đối tượng');
  await expect(button('Gửi lại cùng mã')).toBeDisabled();
  await d.getByRole('checkbox').check();
  await button('Gửi lại cùng mã').click();
  await expect(d).toContainText('Yêu cầu khác lần trước');
  assert.equal(posts.length,1);
  await d.getByLabel('Tên lớp mới').fill('Mẫu');
  await button('Gửi lại cùng mã').click();
  await expect(d).toContainText('Đã tạo lớp Mẫu');
  assert.deepEqual(calls,['upload','inspect','confirm','inspect','inspect','confirm']);
  assert.deepEqual(posts[0],posts[1]);
  assert.equal(posts[0].inspection_fingerprint,'c'.repeat(64));
  assert.deepEqual(posts[0].approved_conversions,['CRS']);
  assert.equal(posts[0].selected_member,'B');
  await button('Đóng').click();
  await expect.poll(()=>page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.endsWith(':pending-import')))).toEqual([]);
  service.readOnly=true;
  await page.reload();
  await expect(page.locator('[data-tree-layer]').first()).toBeVisible();
  await expect((await find('IMPORT')).filter({hasText:'Nhập lớp vào PostGIS'})).toHaveCount(0);
});

test('OUTPUT-07 · text exports keep IDs, Vietnamese text, nulls, holes and XY for an independent reader',async()=>{
  const ring=[[106,10],[106.02,10],[106.02,10.02],[106,10.02],[106,10]];
  const hole=[[106.005,10.005],[106.01,10.005],[106.01,10.01],[106.005,10.01],[106.005,10.005]];
  const row=(id,type,coordinates,name,so,ghi_chu)=>({id,type:'Feature',geometry:{type,coordinates},properties:{name,so,ghi_chu}});
  const layers={
    Point:[row('pt-1','Point',[106.1,10.2],'Mốc Đắk Lắk',17,null),row('pt-2','Point',[106.2,10.3],'=1+1 & <a>',0,'Ghi chú')],
    LineString:[row('ln-1','LineString',[[106,10],[106.01,10.02]],'Đường "A"',2,null)],
    Polygon:[row('pg-1','Polygon',[ring,hole],'Thửa 1',3,null)],
  };
  const fields=['name','so','ghi_chu'],dir=process.env.OVF_QGIS_STYLE_DIR;
  for(const [kind,features] of Object.entries(layers))for(const format of ['csv','kml','gpx','dxf']){
    if(format==='gpx'&&kind==='Polygon'){assert.throws(()=>encode(format,features,fields),/GPX/);continue}
    const text=Buffer.from(await encode(format,features,fields).arrayBuffer()).toString();
    if(format==='csv')assert.ok(text.startsWith('\ufeff"_id","_wkt","name","so","ghi_chu"'));
    for(const f of format==='csv'||format==='kml'?features:[])assert.ok(text.includes(format==='csv'?'"'+f.id+'"':'<Data name="_id"><value>'+f.id+'</value></Data>'));
    if(format==='dxf')assert.doesNotMatch(text,/\r\n30\r\n/);
    if(dir)await writeFile(join(dir,'export-'+kind+'.'+format),text,{flag:'wx'});
  }
  // A layer field named _id moves the reserved column instead of overwriting the value.
  const own=await encode('kml',[row('x','Point',[106,10],'A',1,null)].map(f=>({...f,properties:{_id:'mine'}})),['_id']).text();
  assert.match(own,/<Data name="__id"><value>x<\/value><\/Data><Data name="_id"><value>mine<\/value>/);
  if(dir)await writeFile(join(dir,'export.json'),JSON.stringify(layers),{flag:'wx'});
});
