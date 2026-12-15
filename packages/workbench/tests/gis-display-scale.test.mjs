import test from 'node:test';
import assert from 'node:assert/strict';
import {scaleAt,magnify,displayScale} from '../src/gis/displayScale.ts';

test('magnification preserves nominal scale, latitude and center',()=>{
  for(const y of [0,1200000,-11900000]){
    const view={center:[11000000,y],resolution:2};
    for(const percent of [10,35,100,175,400,1000]){
      const next=magnify(view,1,percent);
      assert.equal(next.magnitude,percent/100);
      assert.deepEqual(next.view.center,view.center);
      assert.ok(Math.abs(scaleAt(view)-scaleAt(next.view)*next.magnitude)<1e-7);
    }
  }
});
test('lock clamps physical zoom, applies latitude changes and preserves the denominator',()=>{
  const input={center:[0,0],resolution:1};
  const lock=scaleAt(input);
  for(const resolution of [0.01,.4,3,500]){
    const {magnitude,denominator,view}=displayScale({...input,resolution,center:[0,1800000]},1,lock);
    assert.ok(Math.abs(denominator-lock)<1e-7);
    assert.ok(magnitude>=.1&&magnitude<=10);
    assert.ok(view.resolution>=.005&&view.resolution<=500000);
  }
  for(const percent of [NaN,0,-42,Infinity]){
    assert.deepEqual(magnify(input,1,percent),{view:input,magnitude:1});
  }
  assert.equal(magnify({...input,resolution:.005},1,300).magnitude,1);
  assert.equal(magnify(input,1,90000).magnitude,10);
});
