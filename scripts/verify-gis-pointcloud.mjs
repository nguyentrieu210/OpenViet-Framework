import {execFileSync} from 'node:child_process';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

// SPEC 032: point-cloud unit tests, type checks, then the GIS bundle and the Chromium cases.
const run=(file,args,options={})=>execFileSync(file,args,{stdio:'inherit',...options});
const dir='packages/workbench/tests';
const cases=readdirSync(dir).filter(file=>/^gis-pointcloud.*\.test\.mjs$/.test(file)).map(file=>join(dir,file));
console.log(cases.length+' SPEC 032 test files');
if(cases.length)run(process.execPath,['--test',...cases]);
for(const cwd of ['packages/workbench','apps/web'])run(resolve('apps/web/node_modules/.bin/tsc'),['--noEmit'],{cwd});
const temp=mkdtempSync(join(tmpdir(),'ovf-pointcloud-'));
try{
  run('node_modules/.bin/vite',['build','--mode','production','--outDir',temp],{cwd:'apps/web'});
  run(process.execPath,['--test','e2e/gis-pointcloud.mjs'],{env:{...process.env,OVF_GIS_DIST:temp}});
}finally{rmSync(temp,{recursive:true,force:true})}
