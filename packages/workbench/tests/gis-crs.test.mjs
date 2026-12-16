import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog,searchCrs,outside,conversion} from '../src/gis/displayCrs.ts';

test('CRS codes, geographic aliases, limits and independent PROJ reference values',async()=>{
  assert.equal(new Set(catalog.map(c=>c.code)).size,24);
  assert.equal(searchCrs('dong nai')[0].code,5899);
  assert.equal(searchCrs('EPSG:9210')[0].meridian,105.75);
  assert.equal(outside(searchCrs('9210')[0],[110,10]),true);
  for(const c of catalog.filter(c=>c.code!==4326)){
    const project=await conversion(c);
    assert.ok(project([c.meridian??106,11]).every(Number.isFinite));
    const ref=({3405:[685680.438,1192281.558],9210:[603697.762,1192284.910],32648:[685876.424,1192169.982]})[c.code];
    if(ref)project([106.7,10.78]).forEach((value,i)=>assert.ok(Math.abs(value-ref[i])<.01,String(c.code)+' '+value));
  }
});
