import test from 'node:test';
import assert from 'node:assert/strict';
import { readGeoJson } from '../src/gis/mapGeometry.ts';

const point = {type:'Point', coordinates:[106.69,10.77,25]};
const feature = {type:'Feature', geometry:point, properties:{name:'Ảnh 01.jpg',altitude_m:25}};
const collection = features => ({type:'FeatureCollection',features});

test('Local GIS preserves Flycam coordinates, properties and distinct selection ids', () => {
  const data = readGeoJson(collection([feature,{...feature,id:0},{...feature,id:0}]));
  assert.deepEqual(data.features.map(f => f.id), ['1','2','3']);
  assert.deepEqual(data.features.map(f => f.sourceId), [undefined,0,0]);
  assert.deepEqual(data.features[0].properties,feature.properties);
  assert.deepEqual(data.features[0].geometry.coordinates,point.coordinates);
  assert.equal(data.parts,3);
  assert.equal(data.vertices,3);
});

test('Local GIS accepts geometry, feature, and rows without location, rejecting invalid layers as a whole', () => {
  assert.deepEqual(readGeoJson(point).features[0].geometry,point);
  assert.deepEqual(readGeoJson(feature).features[0].properties,feature.properties);
  assert.equal(readGeoJson({...feature, geometry:null}).features[0].geometry,null);
  assert.deepEqual(readGeoJson({...point,crs:{type:'name',properties:{name:'EPSG:4326'}}}).features[0].geometry,point);
  for(const bad of [null, [], collection([]), collection([feature,point]), {...feature,properties:42},
    collection([feature,{...feature,geometry:{type:'Point',coordinates:[106,100]}}]),
    {...point,crs:{type:'name',properties:{name:'EPSG:3857'}}},
    {type:'Polygon',coordinates:[[[0,0],[0,1],[1,1],[1,0]]]}]) {
    assert.throws(() => readGeoJson(bad));
  }
});

test('Local GIS bounds multi geometries and vertices across layers without consuming budget on error', () => {
  const polygon = {type:'MultiPolygon',coordinates:[[[[1,1],[2,1],[2,2],[1,1]]]]};
  const used = {parts:4999,vertices:99996};
  assert.equal(readGeoJson(polygon,used).vertices,4);
  assert.throws(() => readGeoJson({...polygon,type:'MultiPoint',coordinates:[[1,2],[2,3]]},used));
  assert.throws(() => readGeoJson(polygon,{parts:0,vertices:99997}));
  assert.deepEqual(used,{parts:4999,vertices:99996});
});
