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
