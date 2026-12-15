import test from 'node:test';
import assert from 'node:assert/strict';
import {preferences,personalLayer} from '../src/gis/layerPreferences.ts';

test('only persist known settings, ignore corrupt values',()=>{
  assert.equal(preferences('{').size,0);
  const prefs=preferences(JSON.stringify([['a',{skip:'false',locked:1}],['b',{alias:' Hi ',skip:true,token:'secret'}]]));
  assert.equal(prefs.size,1);
  assert.deepEqual(prefs.get('b'),{alias:'Hi',skip:true,locked:false});
});
test('lock only reduces local actions, never mutates server metadata or feature buffers',()=>{
  const row={meta:{readable:true,editable:true,canCreate:true,canGeometry:true,canAttributes:true,canDelete:true},features:[]};
  const locked=personalLayer(row,{locked:true});
  assert.equal(locked.features,row.features);
  for(const key of ['editable','canCreate','canGeometry','canAttributes','canDelete']){
    assert.equal(locked.meta[key],false);
    assert.equal(row.meta[key],true);
  }
  assert.equal(personalLayer(locked,{locked:false}),locked);
});
