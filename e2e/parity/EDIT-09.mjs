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
