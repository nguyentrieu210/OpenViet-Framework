import {execFileSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';

// SPEC 035: GIS unit tests and type checks (the first half of verify-gis.mjs, without the bundle build and Chromium).
const run=(file,args,options={})=>execFileSync(file,args,{stdio:'inherit',...options});
const cases=['packages/workbench/tests','apps/web/tests'].flatMap(dir=>readdirSync(dir)
  .filter(file=>/^gis-.*\.test\.mjs$/.test(file)).map(file=>join(dir,file)));
run(process.execPath,['--test','scripts/spec-gate.test.mjs',...cases]);
for(const cwd of ['packages/workbench','apps/web'])run(resolve('apps/web/node_modules/.bin/tsc'),['--noEmit'],{cwd});
