import test from 'node:test';
import assert from 'node:assert/strict';
import {overlaps,identify,rectangle,simpleRegion,combineSelection} from '../src/gis/mapSelection.ts';
const box=(x,y,w)=>rectangle([x,y],[x+w,y+w]);
const ring=(x,y,w)=>[...box(x,y,w),[x,y]];
const shape=(points=[],lines=[],polygons=[])=>({points,lines,polygons});
const project=p=>p;
const parcel=shape([],[],[[ring(0,0,100),ring(25,25,50)],[ring(200,200,20)]]);
test('selection respects holes, multipart geometry, boundary contact and containing parcels',()=>{
  assert.ok(overlaps(parcel,box(1,1,4),project));
  assert.ok(!overlaps(parcel,box(40,40,5),project));
  assert.ok(overlaps(parcel,box(25,25,6),project));
  assert.ok(overlaps(parcel,box(201,201,5),project));
  assert.ok(!overlaps(parcel,box(101,101,4),project));
  assert.ok(overlaps(parcel,box(-20,-20,250),project));
  assert.ok(overlaps(shape([],[[[-5,3],[55,3]]]),box(0,0,5),project));
  assert.ok(!overlaps(shape([],[[[-5,8],[55,8]]]),box(0,0,5),project));
});
test('rotated screen geometry, multipart points, concavity and self-crossings',()=>{
  const l=[[0,0],[10,0],[10,4],[4,4],[4,9],[0,9]];
  assert.ok(simpleRegion(l));
  assert.ok(!simpleRegion([[0,0],[9,9],[10,0],[0,8]]));
  assert.ok(!simpleRegion([[0,0],[1,1],[3,3]]));
  assert.ok(!overlaps(shape([[7,7]]),l,project));
  assert.ok(overlaps(shape([[7,7],[7,2]]),l,project));
  assert.ok(overlaps(shape([[7,-2]]),l,([x,y])=>[-y,x]));
});
test('identify uses pixel tolerance and excludes holes away from the outline',()=>{
  assert.ok(!identify(parcel,[50,50],project));
  assert.ok(identify(parcel,[26,50],project));
  assert.ok(identify(shape([[5,6]]),[10,6],project));
  assert.ok(identify(shape([],[[[0,0],[0,10]]]),[4,5],project));
  assert.ok(!identify(shape([],[[[0,0],[0,10]]]),[6,5],project));
});
test('same feature id in different layers remains independent',()=>{
  const a={layerId:'1',featureId:'1'},b={...a,layerId:'2'};
  assert.deepEqual(combineSelection([a],[b,a],'add'),[a,b]);
  assert.deepEqual(combineSelection([a,b],[a],'remove'),[b]);
  assert.deepEqual(combineSelection([a,b],[b],'toggle'),[a]);
  assert.deepEqual(combineSelection([a],[b,b],'replace'),[b]);
});