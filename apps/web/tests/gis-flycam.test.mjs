import test from 'node:test';
import assert from 'node:assert/strict';
import { metrics, parseResult } from '../src/flycam/results.ts';
import { parseMarks, checkMarkers } from '../src/flycam/survey.ts';

test('Flycam metre grid uses open distances and closed polygon area at UTM offset', () => {
  const base = [500000, 1200000];
  assert.equal(metrics([base, [500003, 1200004]]).distance, 5);
  assert.equal(metrics([base, [500003, 1200000], [500003, 1200004], [500000, 1200004]]).area, 12);
});
test('Flycam role and observation validation is atomic', () => {
  const a = parseMarks('id,role,x,y,z\r\nP1,control,500000,1200000,20\r\nP2,check,1,2,3');
  assert.equal(a[1].role, 'check');
  for (const s of ['A,check,0,0,1\nA,control,1,1,1', 'P,other,1,1,1', 'P,check,1,,3', 'P,check,NaN,2,3'])
    assert.throws(() => parseMarks(s));
  a[0].observations = [
    [0, 20, 30],
    [1, 30, 40],
  ];
  checkMarkers(a, 2);
  assert.throws(() => checkMarkers(a, 1));
  a[0].observations.push([1, 10, 5]);
  assert.throws(() => checkMarkers(a, 2));
});
test('Flycam run cannot cross project, revision, job or file scope', () => {
  const v = {
    version: 1,
    id: 'run',
    project: 'p',
    source: 'hash',
    status: 'complete',
    fit: {},
    config: {},
    files: {},
    warnings: [],
    unregistered: [],
    cameras: [],
    points: [],
    error: 0,
    seconds: 2,
  };
  const ok = { id: 'p', source: 'hash' };
  assert.equal(parseResult(JSON.stringify(v), ok, 'run').id, 'run');
  for (const patch of [
    { id: 'other' },
    { project: 'q' },
    { source: 'changed' },
    { files: { '../other': 'x' } },
    { points: [[NaN]] },
  ])
    assert.throws(() => parseResult(JSON.stringify({ ...v, ...patch }), ok, 'run'));
});
