import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// SPEC 115: unit tests, types, a fresh flycam.html build and the two browser checks.
const run = (cmd, args, cwd = '.') => execFileSync(cmd, args, { stdio: 'inherit', cwd });
run('node', ['--test', 'scripts/flycam.test.mjs', 'scripts/flycam-ui.test.mjs', 'apps/web/tests/gis-flycam.test.mjs']);
// node + the local tsc script: npx is a .cmd shim that execFileSync cannot start on Windows.
for (const dir of ['packages/workbench', 'apps/web'])
  run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', '.'], dir);
const dist = mkdtempSync(join(tmpdir(), 'ovf-flycam-115-'));
run(
  'node',
  [
    '--input-type=module',
    '-e',
    `import {build} from 'vite'; await build({configFile:false,base:'./',publicDir:false,logLevel:'warn',worker:{format:'es'},build:{outDir:${JSON.stringify(dist)},emptyOutDir:true,rollupOptions:{input:'flycam.html'}}})`,
  ],
  'apps/web',
);
run('node', ['e2e/flycam.local.mjs', dist]);
run('node', ['e2e/flycam.workbench.mjs', dist]);
