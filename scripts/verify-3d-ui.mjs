import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const run = (args, cwd = '.') => execFileSync(process.execPath, args, { stdio: 'inherit', cwd });
run([
  '--test',
  'scripts/flycam.test.mjs',
  'scripts/flycam-ui.test.mjs',
  'apps/web/tests/gis-flycam.test.mjs',
  'scripts/spatial-apps.test.mjs',
  'packages/workbench/tests/gis-crs.test.mjs',
  'packages/workbench/tests/gis-pointcloud.test.mjs',
]);
run(['scripts/verify-3d.mjs']);
const dist = mkdtempSync(join(tmpdir(), 'ovf-3d-ui-'));
try {
  run(
    [
      '--input-type=module',
      '-e',
      `import {build} from 'vite'; await build({configFile:false,base:'./',publicDir:false,logLevel:'warn',worker:{format:'es'},build:{outDir:${JSON.stringify(dist)},rollupOptions:{input:'flycam.html'}}})`,
    ],
    'apps/web',
  );
  run(['e2e/flycam.workbench.mjs', dist]);
} finally {
  rmSync(dist, { recursive: true, force: true });
}
