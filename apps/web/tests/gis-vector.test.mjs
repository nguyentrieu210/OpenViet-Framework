import test from 'node:test';
import assert from 'node:assert/strict';
import {processVector} from '../src/gis/vectorOps.ts';

const row = (type,coordinates, properties={}) => ({id:'1',geometry:{type,coordinates},properties});
const square = (x,y,w) => [[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]];
const parcel = (x,y,w,props) => row('Polygon',[square(x,y,w)],props);
const close = (actual,expected) => assert.ok(Math.abs(actual-expected)<1e-7, actual+' vs '+expected);
const centre = source => processVector({operation:'centroid',source:[source]}).features[0].geometry.coordinates;

test('metric buffer preserves attributes, leaves source unchanged and produces polygons', () => {
  const source = [row('Point',[106,10,3],{name:'Test'}),row('LineString',[[106,10],[106,11]])];
  const before = structuredClone(source);
  const {features} = processVector({operation:'buffer',source,radius:100});
  assert.deepEqual(source,before);
  assert.equal(features.length,2);
  assert.equal(features[0].properties.name,'Test');
  assert.ok(features.every(f=>f.geometry.type==='Polygon'));
  const north = Math.max(...features[0].geometry.coordinates[0].map(p=>p[1]));
  assert.ok(Math.abs((north-10)*111195-100)<0.1);
});

test('intersection emits one area per matching pair and preserves colliding fields', () => {
  const source = [parcel(0,0,4,{name:'source',overlay_name:'kept'})];
  const overlay = [parcel(1,0,4,{name:'A'}),parcel(2,0,4,{name:'B'}),parcel(4,0,4)];
  const {features} = processVector({operation:'intersect',source,overlay});
  assert.equal(features.length,2);
  assert.deepEqual(features[0].properties,{name:'source',overlay_name:'kept',_overlay_name:'A'});
  assert.equal(features[1].properties._overlay_name,'B');
});

test('clip dissolves overlapping masks and preserves source attributes and holes', () => {
  const source = [parcel(0,0,4,{name:'parcel'})];
  const overlay = [row('Polygon',[square(1,0,4),square(1.2,1,0.4)]),parcel(2,0,4)];
  const {features} = processVector({operation:'clip',source,overlay});
  assert.equal(features.length,1);
  assert.deepEqual(features[0].properties,{name:'parcel'});
  assert.equal(features[0].geometry.coordinates.length,2);
  assert.equal(Math.min(...features[0].geometry.coordinates[0].map(p=>p[0])),1);
});

test('union merges adjacent parcels and keeps disconnected parts in the same feature', () => {
  const source = [parcel(0,0,2),parcel(2,0,2),parcel(6,0,1)];
  const {features} = processVector({operation:'union',source});
  assert.equal(features.length,1);
  assert.equal(features[0].properties.source_count,3);
  assert.equal(features[0].geometry.type,'MultiPolygon');
  assert.equal(features[0].geometry.coordinates.length,2);
});

test('weighted centres use length, area, hole subtraction, and multiple parts', () => {
  assert.deepEqual(centre(row('MultiPoint',[[1,3],[5,5]])),[3,4]);
  assert.deepEqual(centre(row('LineString',[[1,0],[2,0],[11,0]])),[6,0]);
  const poly = row('Polygon',[square(0,0,4),square(0.5,0.5,1)]);
  close(centre(poly)[0],31/15);
  poly.geometry.coordinates[1].reverse();
  close(centre(poly)[1],31/15);
  close(centre(row('MultiPolygon',[[square(0,0,2)],[square(4,0,1)]]))[0],1.7);
});

test('invalid inputs, zero-area rings, empty overlays and empty results report errors', () => {
  const source = [parcel(0,0,2)];
  for (const radius of [0,-1,1e6,NaN]) assert.throws(()=>processVector({operation:'buffer',source,radius}),/Bán kính/);
  assert.throws(()=>processVector({operation:'clip',source}),/không có/);
  assert.throws(()=>processVector({operation:'clip',source,overlay:[parcel(2,2,2)]}),/diện tích chung/);
  assert.throws(()=>processVector({operation:'union',source:[row('Point',[1,2])]}),/cần là vùng/);
  assert.throws(()=>centre({geometry:null}),/thiếu hình học/);
  assert.throws(()=>centre(row('LineString',[[179,10],[-179,10]])),/180°/);
  assert.throws(()=>centre(parcel(0,0,0)),/diện tích bằng 0/);
});

test('bounded processing rejects too many input features, pairs, vertices, or excessive output', () => {
  const source = Array(101).fill(parcel(0,0,1));
  assert.throws(()=>processVector({operation:'intersect',source,overlay:source}),/10.000 cặp/);
  assert.throws(()=>processVector({operation:'union',source:Array(501).fill(source[0])}),/500/);
  assert.throws(()=>centre(row('MultiPoint',Array(20001).fill([0,1]))),/20.000/);
  assert.throws(()=>centre(row('Point',[0,1],{text:'x'.repeat(8388608)})),/8 MiB/);
});

test('single-feature union always emits XY without mutating source elevation', () => {
  const ring = square(106,10,1).map(([x,y])=>[x,y,25]);
  const source = [row('Polygon',[ring])];
  const result = processVector({operation:'union',source});
  assert.deepEqual(result.features[0].geometry.coordinates[0][0],[106,10]);
  assert.deepEqual(source[0].geometry.coordinates[0][0],[106,10,25]);
  assert.throws(()=>processVector({operation:'invalid',source}),/không hợp lệ/);
});
