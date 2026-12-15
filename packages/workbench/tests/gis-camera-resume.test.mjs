import test from 'node:test';
import assert from 'node:assert/strict';
import {readResume} from '../src/gis/cameraResume.ts';

test('validate saved camera and never restore a write tool, selection or draft',()=>{
  const safe={center:[105,11],resolution:10,bearing:345,pitch:45,magnitude:2,locked:5000,tool:'pan',grid:true};
  assert.deepEqual(readResume(JSON.stringify({...safe,token:'secret',draft:{},selected:'other'})),safe);
  for(const bad of [{tool:'edit'},{center:[0,90]},{center:[-181,1]},{resolution:0},{pitch:61},{grid:1},{magnitude:0}])
    assert.equal(readResume(JSON.stringify({...safe,...bad})),undefined);
  assert.equal(readResume('{'),undefined);
});
