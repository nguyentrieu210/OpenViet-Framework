import {execFileSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';

// SPEC 031: collaboration unit tests and type checks; the real API cases run when the loopback fixture is up.
const run=(file,args,options={})=>execFileSync(file,args,{stdio:'inherit',...options});
const dir='packages/workbench/tests';
const cases=readdirSync(dir).filter(file=>/^gis-collab-.*\.test\.mjs$/.test(file)).map(file=>join(dir,file));
console.log(cases.length+' SPEC 031 test files');
if(cases.length)run(process.execPath,['--test',...cases]);
for(const cwd of ['packages/workbench','apps/web'])run(resolve('apps/web/node_modules/.bin/tsc'),['--noEmit'],{cwd});
if(process.env.OPENVIETGIS_E08_RUST_URL)run(process.execPath,['e2e/gis-collaboration.local.mjs']);
