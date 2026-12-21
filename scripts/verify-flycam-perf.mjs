import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// SPEC 116: one Verification for every cluster. Unit tests and web types always run;
// the browser flows and the desktop suite run when the staged files reach them.
const run = (cmd, args, cwd = '.') => {
  console.log('$', cwd === '.' ? '' : '(' + cwd + ')', cmd, args.join(' '));
  if (!process.env.DRY) execFileSync(cmd, args, { stdio: 'inherit', cwd });
};
// The gate passes the staged list; a manual run checks everything.
const staged = process.env.OV_SPEC_FILES ? JSON.parse(process.env.OV_SPEC_FILES) : undefined;
const touches = (re) => !staged || staged.some((f) => re.test(f));
const web = touches(/^(apps\/web\/|e2e\/flycam|pnpm-lock\.yaml$|tools\/flycam\/(build-stereo\.mjs|[^/]+\.c)$)/);
// Benchmarks are not shipped and do not need the kernel.
const desktop = touches(/^tools\/flycam\/(?!bench)([^/]+\.py|src\/.+|Cargo\.(toml|lock)|desktop\/.+)$/);

const extra = readdirSync('apps/web/tests')
  .filter((f) => /^flycam-.+\.test\.mjs$/.test(f))
  .map((f) => 'apps/web/tests/' + f);
run('node', ['--test', 'scripts/flycam.test.mjs', 'scripts/flycam-ui.test.mjs', 'apps/web/tests/gis-flycam.test.mjs', ...extra]);
// node + the local tsc script: npx is a .cmd shim that execFileSync cannot start on Windows.
run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', '.'], 'apps/web');
if (web) {
  const dist = process.env.DRY ? '<dist>' : mkdtempSync(join(tmpdir(), 'ovf-flycam-116-'));
  try {
    run(
      'node',
      [
        '--input-type=module',
        '-e',
        `import {build} from 'vite'; await build({configFile:false,base:'./',publicDir:false,logLevel:'warn',worker:{format:'es'},build:{outDir:${JSON.stringify(dist)},emptyOutDir:true,rollupOptions:{input:'flycam.html'}}})`,
      ],
      'apps/web',
    );
    const engine = join(dist, "assets/websfm-192");
    if (process.env.FLYCAM_WEBSFM && !process.env.DRY) cpSync(process.env.FLYCAM_WEBSFM,engine,{recursive:true});
    else run("bash",["scripts/websfm/setup.sh",engine]);
    // flycam.wasm.mjs also runs the compute, resume and S3 checks; it and flycam.quick.mjs (SPEC 117 runs)
    // need `python` with the fixture packages.
    for (const flow of ['flycam.local.mjs', 'flycam.workbench.mjs', 'flycam.viewer.mjs', 'flycam.wasm.mjs', 'flycam.quick.mjs'])
      if (existsSync('e2e/' + flow)) run('node', ['e2e/' + flow, dist]);
  } finally {
    // The dev host is shared and short on disk.
    if (!process.env.DRY) rmSync(dist, { recursive: true, force: true });
  }
}
if (desktop) {
  if (!process.env.DRY && !existsSync(process.env.FLYCAM_KERNEL || ''))
    throw Error('Set FLYCAM_KERNEL to a release kernel built from the staged tools/flycam/src/main.rs');
  run('python', ['-m', 'unittest', 'discover', '-s', '.', '-p', 'test_*.py'], 'tools/flycam');
}
