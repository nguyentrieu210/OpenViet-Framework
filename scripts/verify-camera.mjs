import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const run = (file, args, extra = {}) => execFileSync(file, args, { stdio: 'inherit', ...extra });
const { OV_SURVEY, OV_LAZ, OV_BASE_DIR, ...env } = process.env;
if (!OV_SURVEY || !OV_BASE_DIR) throw Error('Set OV_SURVEY and OV_BASE_DIR');
if (OV_LAZ) {
  run('cargo', ['+1.89.0', 'build', '--locked', '--offline', '--release', '--target', 'wasm32-unknown-unknown'], {
    cwd: 'tools/laz-stream',
    env: { ...env, RUSTFLAGS: '-C link-arg=--max-memory=134217728' },
  });
  assert.deepEqual(
    readFileSync(env.CARGO_TARGET_DIR + '/wasm32-unknown-unknown/release/ov_laz.wasm'),
    readFileSync('packages/workbench/src/three/laz.wasm'),
  );
}
run('node', ['scripts/verify-3d.mjs'], { env });
run('node', ['e2e/three.mjs', OV_BASE_DIR], { env: { ...env, OV_SURVEY, OV_BASELINE: '1' } });
run('node', ['e2e/three.mjs'], { env: { ...env, OV_SURVEY } });
if (OV_LAZ) run('node', ['e2e/three.mjs'], { env: { ...env, OV_SURVEY: OV_LAZ } });
