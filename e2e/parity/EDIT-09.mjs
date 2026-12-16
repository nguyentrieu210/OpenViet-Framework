import test from 'node:test';
import assert from 'node:assert/strict';
import {measurePath,areaText,distanceText} from '../../packages/workbench/src/gis/mapMeasure.ts';

// PyQGIS 3.44.16 read the same five vertices back from the three PostGIS exports.
// QgsDistanceArea on EPSG:4326, semiMajor = semiMinor = 6371008.8 m.
test('EDIT-09 · same sphere as QGIS, both winding orders and desktop units',()=>{
  const ring=[[106.94,10.70],[106.98,10.67],[107.02,10.73],[107.01,10.76],[106.975,10.77]];
  for(const vertices of [ring,ring.toReversed()]){
    const value=measurePath(vertices,true);
    assert.ok(Math.abs(value.squareMetres-55275445.952)<0.05);
    assert.ok(Math.abs(value.metres-29638.084)<0.002);
    assert.equal(areaText(value.squareMetres),'55,28 km²');
    assert.equal(distanceText(value.metres),'29,64 km');
    assert.equal(measurePath(vertices,false).squareMetres,0);
  }
});

import {registerHooks} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {surveyMethod,polygonReading,bearingText,unitFormat} from '../../packages/workbench/src/gis/mapMeasure.ts';

const ring=[[106.94,10.70],[106.98,10.67],[107.02,10.73],[107.01,10.76],[106.975,10.77]];
test('EDIT-09 · T170 projected and geodesic bearings, holes, multipart and ellipsoid oracles',async t=>{
  const hook=registerHooks({resolve(id,c,next){return next(id==='./displayCrs'?id+'.ts':id,c)}});
  t.after(()=>hook.deregister());
  const samples=[];
  for(const id of ['sphere','wgs84','32648','9210','3857']){
    const method=await surveyMethod(id);
    const reference=method.path(ring,true);
    const inner=[[106.96,10.71],[106.97,10.715],[106.97,10.71]];
    const close=p=>[...p,p[0]];
    const island=inner.map(([x,y])=>[x+.11,y]);
    const parts=polygonReading([[close(ring),close(inner)],[close(island)]],method);
    const hole=method.path(inner,true),extra=method.path(island,true);
    assert.ok(Math.abs(parts.squareMetres-(reference.squareMetres-hole.squareMetres+extra.squareMetres))<.001);
    assert.ok(Math.abs(parts.metres-(reference.metres+hole.metres+extra.metres))<.001);
    assert.equal(method.path([ring[0],ring[0]],false).azimuth,undefined);
    for(const vertices of [ring,ring.toReversed(),inner,island,...(id==='wgs84'?[[[179,17],[-179,18],[-178,15]]]:[])]){
      const value=method.path(vertices,true);
      assert.ok(value.squareMetres>0&&value.metres>0&&Number.isFinite(value.azimuth));
      samples.push({id,vertices,...value,open:method.path(vertices,false).metres});
    }
  }
  const plane=await surveyMethod('9210'),ellipsoid=await surveyMethod('wgs84');
  assert.ok(Number.isNaN(plane.path([[102,12],[103,13]],false).metres));
  await assert.rejects(surveyMethod('4326'));
  assert.ok(Math.abs(ellipsoid.path([[0,0],[1,0]],false).metres-111319.490793)<.00001);
  assert.equal(bearingText(ellipsoid.path([[0,0],[-1,0]],false).azimuth),'270°');
  assert.equal(bearingText(359.9999),'0°');
  assert.equal(unitFormat('metric').distance(2500),'2.500 m');
  assert.equal(unitFormat('ha').area(12000),'1,2 ha');
  assert.equal(unitFormat('km').area(5500000),'5,5 km²');
  if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,'measurements.json'),JSON.stringify(samples));
});

test('EDIT-09 · T170 remeasure a frozen sketch, flag a wrong zone and preserve its vertices',async t=>{
  const {page,button}=await session(t);
  const c=page.getByTestId('gis-map-canvas'),result=page.getByTestId('gis-measurement');
  await button('Đo diện tích').click();
  for(const [x,y] of [[220,180],[410,165],[310,345]])await c.click({position:{x,y}});
  await c.click({button:'right',position:{x:360,y:220}});
  await expect(result).toContainText('Đã chốt');
  await expect(result).toContainText('Phương vị cạnh cuối');
  const initial=await result.innerText();
  const menu=button('Thiết lập phép đo');
  await menu.click();
  const options=page.getByRole('group',{name:'Tùy chọn đo'});
  const select=options.getByRole('combobox',{name:'Phương pháp',exact:true});
  await select.selectOption('wgs84');
  await expect(menu).toHaveText(/WGS 84/);
  await expect(result).toContainText('Chu vi');
  assert.notEqual(await result.innerText(),initial);
  await options.getByRole('combobox',{name:'Đơn vị',exact:true}).selectOption('ha');
  await expect(result).toContainText(' ha');
  await select.selectOption('9205');
  await expect(result).toContainText('Ngoài múi');
  await expect(result).not.toContainText('NaN');
  await select.selectOption('32649');
  await expect(menu).toHaveText(/32649/);
  await expect(result).toContainText('Chu vi');
  await select.selectOption('3857');
  await expect(result).toContainText('biến dạng');
  await select.selectOption('sphere');
  await options.getByRole('combobox',{name:'Đơn vị',exact:true}).selectOption('auto');
  await menu.click();
  assert.equal(await result.innerText(),initial);
});

// Keep the same parcel for each projection, translated next to its central meridian.
import {catalog} from '../../packages/workbench/src/gis/displayCrs.ts';
import {execFileSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';

test('EDIT-09 · T173 every planar system, composite parcels and pinned legacy bearings',async t=>{
  const hook=registerHooks({resolve(id,c,next){return next(id==='./displayCrs'?id+'.ts':id,c)}});
  t.after(()=>hook.deregister());
  const legacy=execFileSync('git',['-C',process.env.OVF_LEGACY_GIS||'../legacy-gis','show',
    '0c49d37605ae85cf94e8fbc891e78a1c77313043:packages/spatial-workspace/src/digitizing.ts']);
  assert.equal(createHash('sha1').update('blob '+legacy.length+'\0').update(legacy).digest('hex'),'b850577dfce2dfd42bd6ec3014ecc66bdb74c3a7');
  // Execute the pinned pure geometry module only, never the retired app.
  const {sphericalInverse}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(legacy.toString())).toString('base64'));
  const sphere=await surveyMethod('sphere');
  const samples=[],legs=[];
  const modes=['sphere','wgs84',...catalog.filter(c=>c.code!==4326).map(c=>String(c.code))];
  assert.equal(new Set(modes).size,25);
  for(const id of modes){
    const center=catalog.find(c=>String(c.code)===id)?.meridian??107;
    const method=await surveyMethod(id);
    const shift=([x,y])=>[x+center-107,y];
    const shell=ring.map(shift),hole=[[106.97,10.72],[106.98,10.73],[106.985,10.72]].map(shift);
    const island=hole.map(([x,y])=>[x+.13,y]);
    for(const reverse of [false,true]){
      const turn=p=>reverse?p.toReversed():p;
      const close=p=>[...turn(p),turn(p)[0]];
      const polygons=[[close(shell),close(hole)],[close(island)]];
      const vertices=turn(shell),snapshot=JSON.stringify(polygons);
      const composite=polygonReading(polygons,method);
      const sample={id,reverse,vertices,polygons,composite,...method.path(vertices,true),open:method.path(vertices,false).metres};
      for(const k of ['squareMetres','metres'])assert.ok(composite[k]>0&&sample[k]>0,id);
      assert.equal(JSON.stringify(polygons),snapshot);
      samples.push(sample);
      const a=vertices.at(-2),b=vertices.at(-1);
      const old=sphericalInverse(a,b),value=sphere.path([a,b],false);
      assert.ok(Math.abs(old.distance-value.metres)<.000001&&Math.abs(old.bearing-value.azimuth)<.000001);
      legs.push([a,b]);
    }
  }
  const near=sphere.path([[0,0],[179.999999,0]],false);
  assert.ok(Math.abs(near.metres-6371008.8*Math.PI*179.999999/180)<.000001);
  assert.equal(near.azimuth,90);
  assert.equal(sphere.path([[0,0],[180,0]],false).azimuth,undefined);
  t.diagnostic('legacy sphericalInverse comparisons '+legs.length+', projected and geodesic modes '+modes.length);
  if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,'survey.json'),JSON.stringify(samples));
});

for(const role of ['reader','editor'])test('EDIT-09 · T173 '+role+' menu, toolbar, all aliases and revocation',async t=>{
  const {page,button,find,open,service}=await session(t);
  if(role==='reader'){
    service.readOnly=true;
    service.layers[0].wire.capabilities.find(c=>c.name==='edit').actor_authorized=false;
    await open();
    await expect(button('Lớp mới')).toBeDisabled();
  }else await expect(button('Lớp mới')).toBeEnabled();
  const readout=page.getByTestId('gis-measurement');
  for(const [name,id,terms] of [
    ['Đo khoảng cách','map.measure_distance',['DI','DIST','distance','measure distance']],
    ['Đo diện tích','map.measure_area',['AREA','measure area']]
  ]){
    const toolbar=button(name),entry=page.getByRole('menuitem',{name,exact:true});
    await expect(toolbar).toHaveAttribute('data-command','gis:'+id);
    await button('Xem').click();
    await expect(entry).toHaveAttribute('data-command','gis:'+id);
    await entry.click();
    await expect(readout).toBeVisible();
    await expect(toolbar).toHaveAttribute('aria-pressed','true');
    await toolbar.click();
    await expect(readout).toHaveCount(0);
    for(const term of terms){
      const options=await find(term);
      await expect(options.first()).toHaveAttribute('data-command','gis:'+id);
      await page.keyboard.press('Enter');
      await expect(toolbar).toHaveAttribute('aria-pressed','true');
      await expect(readout).toBeVisible();
      await button('Kết thúc').click();
      await expect(readout).toHaveCount(0);
    }
  }
  if(role==='editor'){
    await button('Vẽ đối tượng').click();
    await expect(button('Đo diện tích')).toBeDisabled();
    await button('Xem').click();
    await expect(page.getByRole('menuitem',{name:'Đo diện tích',exact:true})).toBeDisabled();
    await button('Xem').click();
    await button('Hủy thao tác').click();
  }
  await button('Đo diện tích').click();
  const map=page.getByTestId('gis-map-canvas');
  for(const [x,y] of [[220,180],[410,165],[310,345]])await map.click({position:{x,y}});
  await expect(readout).toContainText('Chu vi');
  service.projects.splice(0);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(readout).toHaveCount(0);
  await expect(page.locator('[data-tree-layer]')).toHaveCount(0);
  assert.equal(service.writes.length,0);
});
