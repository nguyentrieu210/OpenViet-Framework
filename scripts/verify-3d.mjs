import { execFileSync } from 'node:child_process';
const run = (cmd, args, cwd = '.') => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
for (const dir of ['packages/workbench', 'apps/web']) run('node_modules/.bin/tsc', ['--noEmit'], dir);
run('node_modules/.bin/vite', ['build'], 'apps/web');
run('node', ['e2e/three.mjs']);
