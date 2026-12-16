import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
const run = (cmd, args, cwd = '.') => execFileSync(cmd, args, { stdio: 'inherit', cwd });
if (!existsSync(process.env.FLYCAM_KERNEL || '')) throw Error('Build the native kernel first');
run('node', ['--test', 'scripts/flycam.test.mjs', 'apps/web/tests/gis-flycam.test.mjs']);
run('python', ['-m', 'unittest', 'test_accelerator', 'test_flight', 'test_publish'], 'tools/flycam');
run(
  'node',
  [
    '--input-type=module',
    '-e',
    `import {build} from 'vite'; await build({configFile:false,base:'./',publicDir:false,worker:{format:'es'},build:{outDir:'../../tools/flycam/desktop/dist',emptyOutDir:true,rollupOptions:{input:'flycam.html'}}})`,
  ],
  'apps/web',
);
run('node', ['e2e/flycam.local.mjs', resolve('tools/flycam/desktop/dist')]);
run('node', ['e2e/flycam.wasm.mjs', resolve('tools/flycam/desktop/dist')]);
run('node', ['scripts/verify-gis.mjs']);
