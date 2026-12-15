import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { project, unproject, readShape } from '../src/gis/mapGeometry.ts';

const hooks = registerHooks({resolve(specifier, context, next) {
  return next(specifier === './mapGeometry' ? './mapGeometry.ts' : specifier, context);
}});
const { buildSnapIndex } = await import('../src/gis/mapSnap.ts');
hooks.deregister();

const item = (type, coordinates, featureId = '1', layerId = 'a') => ({
  ref: {layerId,featureId}, shape:readShape({type,coordinates}),
});
const xy = (x, y) => unproject([x,y]);
function checkEdge(hit, expected) {
  assert.equal(hit?.kind, 'edge');
  project(hit.position).forEach((coordinate,i) => assert.ok(Math.abs(coordinate - expected[i]) < 1e-7));
}

test('prefers the closest vertex in range over a closer edge and preserves exact XY', () => {
  const points = [[106.7,10.78,30],[106.70001,10.78],[106.7002,10.78]];
  const snap = buildSnapIndex([
    item('LineString', [[106,10.78],[107,10.78]]),
    item('MultiPoint', points, '2'),
  ]);
  const hit = snap([106.700004,10.78], 8);
  assert.deepEqual(hit, {kind:'vertex', position:points[0].slice(0,2)});
  hit.position[0] = 0;
  assert.deepEqual(snap(points[0], 0).position, [106.7,10.78]);
  assert.equal(snap([106.700004,10.78], 0.2).kind, 'edge');
});

test('uses projected distances and perpendicular feet within a finite segment', () => {
  const snap = buildSnapIndex([item('LineString',[xy(0,0),xy(100,100)])]);
  checkEdge(snap(xy(40,50),8), [45,45]);
  assert.equal(snap(xy(40,50),7), null);
  assert.equal(snap(xy(-20,-20),10), null);
  const atHighLatitude = buildSnapIndex([item('Point',[0,80])]);
  assert.equal(atHighLatitude([0,80.0001],20),null);
  assert.equal(atHighLatitude([0,80.0001],65).kind,'vertex');
});

test('selects nearest edges on separate lines, exterior and inner rings without phantom joins', () => {
  const square = r => [[-r,-r],[r,-r],[r,r],[-r,r],[-r,-r]].map(([x,y])=>xy(x,y));
  const snap = buildSnapIndex([
    item('MultiPolygon',[[square(100),square(50)]]),
    item('MultiLineString',[[xy(200,0),xy(220,0)],[xy(260,0),xy(260,0),xy(280,0)]]),
  ]);
  checkEdge(snap(xy(-97,10),5),[-100,10]);
  checkEdge(snap(xy(0,68),40),[0,50]);
  checkEdge(snap(xy(270,3),4),[270,0]);
  assert.equal(snap(xy(-75,-75),3),null);
  assert.equal(snap(xy(240,0),3),null);
});

test('exclusion ignores the whole current feature but not the same id on another layer', () => {
  const self = item('LineString',[xy(0,0),xy(100,0)]);
  const other = item('LineString',[xy(-100,3),xy(100,3)],'1','b');
  const snap = buildSnapIndex([self,other]);
  assert.equal(snap(xy(0,0),5).kind,'vertex');
  checkEdge(snap(xy(0,0),5,{...self.ref}), [0,3]);
  checkEdge(snap(xy(60,0),5,{...self.ref}), [60,3]);
  assert.equal(snap(xy(60,0),1,{...self.ref}),null);
});

test('empty layers, invalid queries and exact ties are deterministic', () => {
  assert.equal(buildSnapIndex([])([0,0],10),null);
  const snap = buildSnapIndex([item('MultiPoint',[[1,0],[-1,0]])]);
  assert.deepEqual(snap([0,0],project([1,0])[0]).position,[1,0]);
  for (const limit of [NaN,Infinity,-1]) assert.equal(snap([1,0],limit),null);
  assert.equal(snap([0,91],500000),null);
  assert.equal(snap([NaN,0],500000),null);
});

test('indexes the local 100k vertex limit without dropping segments at block boundaries', () => {
  const line = Array.from({length:100000},(_,i) => xy(i * 10,0));
  const feature = item('LineString',line);
  const snap = buildSnapIndex([feature]);
  for (const i of [0,15,255,4095,49999,65535,99998]) {
    checkEdge(snap(xy(i*10+5,1),2),[i*10+5,0]);
    assert.deepEqual(snap(line[i],0), {kind:'vertex',position:line[i]});
  }
  assert.equal(snap(line.at(-1),10,feature.ref),null);
});
