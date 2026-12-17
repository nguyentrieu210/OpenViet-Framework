import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalog,exchange,storage,crsLabel,searchCrs,outside,conversion} from '../src/gis/displayCrs.ts';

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
test('import and export pickers list every exchange code, store no WGS 84 UTM and name the provinces',()=>{
  const fr001=[4326,3857,4756,3405,3406,5896,5897,5898,5899,...Array.from({length:14},(_,i)=>9205+i),32648,32649];
  assert.deepEqual(exchange.map(c=>c.code).sort((a,b)=>a-b),fr001.sort((a,b)=>a-b));
  assert.deepEqual(storage.map(c=>c.code).sort((a,b)=>a-b),fr001.filter(c=>c!==32648&&c!==32649));
  const tm3=exchange.filter(c=>c.tm3);
  assert.equal(tm3.length,18);
  for(const c of tm3)assert.ok(c.areas&&crsLabel(c).endsWith(' · '+c.areas),crsLabel(c));
  assert.match(crsLabel(exchange.find(c=>c.code===5899)),/^EPSG:5899 · VN-2000 \/ TM-3 107°45′ · .*Đồng Nai/);
  assert.equal(crsLabel(exchange.find(c=>c.code===4756)),'EPSG:4756 · VN-2000 · Kinh độ, vĩ độ');
});
test('display coordinates match PostGIS EPSG:6960 within 5 cm at every reference point of the 20 zones',async()=>{
  const {points}=JSON.parse(readFileSync(new URL('./fixtures/vn2000-6960.json',import.meta.url),'utf8'));
  assert.equal(new Set(points.map(p=>p.epsg)).size,20);
  for(const p of points){
    const [x,y]=(await conversion(catalog.find(c=>c.code===p.epsg)))(p.wgs84);
    assert.ok(Math.hypot(x-p.projected[0],y-p.projected[1])<=.05,p.id+' EPSG:'+p.epsg);
  }
});
