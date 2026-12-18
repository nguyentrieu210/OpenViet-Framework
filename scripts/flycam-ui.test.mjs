import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quickOff } from '../apps/web/src/flycam/quick.ts';

// SPEC 115: Flycam colours come from the shared theme tokens only.
test('flycam.css uses theme tokens, no literal colours', () => {
  const css = readFileSync(new URL('../apps/web/src/flycam/flycam.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(|(?<![\w-])(?:white|black|red|green|blue|gray|grey|orange|yellow|silver)(?![\w-])/gi;
  assert.deepEqual(css.match(literal) ?? [], []);
});

// SPEC 117 FR-1175: the run-now buttons say why they are off, a running job first.
test('Căn ảnh and Chạy tự động name the reason they cannot run', () => {
  const ready = { busy: false, photos: 8, missing: 0, needGPS: false, stage: 'full' };
  const off = (launch, s = {}) => quickOff(launch, { ...ready, ...s });
  assert.deepEqual([off('align'), off('auto')], ['', '']);
  assert.equal(off('auto', { photos: 0, missing: 3 }), 'Chưa có ảnh');
  assert.equal(off('align', { photos: 2, missing: 1 }), 'Cần thêm 1 ảnh');
  assert.equal(off('auto', { needGPS: true }), 'Cần GPS hoặc mốc đo');
  assert.equal(off('align', { busy: true, photos: 0, missing: 3 }), 'Đang xử lý');
  assert.deepEqual([off('align', { stage: 'align' }), off('auto', { stage: 'align' })], ['', 'Thiết lập đang chọn Chỉ căn ảnh']);
});
