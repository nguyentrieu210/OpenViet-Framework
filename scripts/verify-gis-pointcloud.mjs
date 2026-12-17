import {execFileSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';

// SPEC 032: point-cloud unit tests and type checks. T002 adds the GIS bundle and the Chromium cases.
const run=(file,args,options={})=>execFileSync(file,args,{stdio:'inherit',...options});
const dir='packages/workbench/tests';
const cases=readdirSync(dir).filter(file=>/^gis-pointcloud.*\.test\.mjs$/.test(file)).map(file=>join(dir,file));
console.log(cases.length+' SPEC 032 test files');
if(cases.length)run(process.execPath,['--test',...cases]);
for(const cwd of ['packages/workbench','apps/web'])run(resolve('apps/web/node_modules/.bin/tsc'),['--noEmit'],{cwd});
