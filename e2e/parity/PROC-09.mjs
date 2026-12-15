import test from 'node:test';
import assert from 'node:assert/strict';
import {checkedSolution,fit,parsePoints,warp} from '../../packages/workbench/src/gis/controlPoints.ts';
test('PROC-09 · centered affine fit, residuals, reject degenerate source, target, Z and invalid controls',()=>{
  const raw='0 0 106 10\n10 0 107 10\n0 10 106 11\n10 10 107 11';
  const p=parsePoints(raw);
  const solution=fit(p);
  assert.ok(solution.rms<1e-10);
  const g={type:'LineString',coordinates:[[0,0],[5,5]]};
  assert.deepEqual(warp(g,solution.apply).coordinates,[[106,10],[106.5,10.5]]);
  assert.deepEqual(g.coordinates[0],[0,0]);
  assert.ok(fit(parsePoints(raw.replace('107 11','107 12'))).rms>.1);
  assert.throws(()=>parsePoints(raw,'poly2'));
  assert.throws(()=>parsePoints(raw,'affine',[8,8]));
  assert.throws(()=>fit(parsePoints('1 1 1 1\n2 2 1 2\n3 3 2 1')));
  assert.throws(()=>fit(parsePoints('1 1 1 1\n2 2 2 2\n3 1 3 3')));
  assert.throws(()=>warp({type:'Point',coordinates:[0,0,0]},solution.apply));
});
test('PROC-09 · reject georeference preview from a different source',async()=>{
  await assert.rejects(checkedSolution({persisted:false,source_sha256:'a'.repeat(64)},'b'.repeat(64),[],'affine'));
});
