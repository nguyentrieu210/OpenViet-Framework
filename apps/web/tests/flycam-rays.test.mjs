import test from 'node:test';
import assert from 'node:assert/strict';
import { lowBand, overlapOffsets } from '../src/flycam/radiometry.ts';

test('FLY-188 clipped or absent views cannot pull two identical photos towards white', () => {
  const layers = [0x505050, 0x505050, 0xffffff, 0].map(p => ({
    x: 0, y: 0, w: 16, s: new Float32Array(256).fill(1), uv: new Uint32Array(256).fill(p)
  }));
  const qa = new Uint8Array(768).fill(4);
  assert.ok(overlapOffsets(layers, 16, qa, new Float32Array(768)).flat().every(v => v === 0));
  assert.equal(qa[1], 0);
  assert.equal(lowBand(100, 80, 20), 100);
  assert.equal(lowBand(100, 120, -20), 100);
  assert.equal(lowBand(100, 80, 0), 90);
});
