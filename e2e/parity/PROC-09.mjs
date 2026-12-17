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
test('PROC-09 · residuals, RMS and the rejected outlier match GDAL 3.11.4 GCPsToGeoTransform',()=>{
  const raw='0 0 106 10\n100 0 106.01 10.0002\n0 100 105.9998 10.01\n100 100 106.0102 10.0101\n50 50 106.005 10.006\n25 75 106.0024 10.0076';
  // Pinned from osgeo.gdal.GCPsToGeoTransform(gcps,1) on the same points: all six, then without the worst one.
  const gdal={
    all:{gt:[105.9998924528302,0.00010209433962262286,-9.433962274190069e-08,10.000193396226416,1.7075471698073328e-06,9.929245283018821e-05],
      residuals:[0.00022128826025134702,0.00019320054527415393,0.0001480981845541028,0.00022128826025825355,0.0007566414143931688,9.119279980440675e-05],
      rms:0.00035071804152973215},
    kept:{gt:[105.99989090909091,0.00010209090909089195,-9.09090910109909e-08,10.000038636363637,1.3636363636323658e-06,9.963636363636316e-05],
      residuals:[0.00011573070051469862,0.00010307764062964595,8.184974138175012e-05,0.00011573070052809416,6.555547772959925e-05],
      rms:9.839623052610916e-05}};
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,a+' ≠ '+b);
  function check(s,g){
    s.residuals.forEach((r,i)=>near(r,g.residuals[i]));near(s.rms,g.rms);
    for(const [x,y] of [[0,0],[100,0],[0,100],[37,61]]){
      const [u,v]=s.apply(x,y);near(u,g.gt[0]+g.gt[1]*x+g.gt[2]*y);near(v,g.gt[3]+g.gt[4]*x+g.gt[5]*y);
    }
  }
  const all=fit(parsePoints(raw));check(all,gdal.all);
  const worst=all.residuals.indexOf(Math.max(...all.residuals));
  assert.equal(worst,4);
  check(fit(parsePoints(raw.split('\n').filter((_,i)=>i!==worst).join('\n'))),gdal.kept);
});
