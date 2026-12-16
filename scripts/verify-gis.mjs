import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const run=(file,args,options={})=>execFileSync(file,args,{stdio:'inherit',...options});
const editors=resolve(process.env.OVF_SPATIAL_DIR||'../spatial');
if(!existsSync(editors))throw Error('Set OVF_SPATIAL_DIR to the dev editor bundle');
const temp=mkdtempSync(join(tmpdir(),'ovf-gis-'));
try{
  const cases=['packages/workbench/tests','apps/web/tests'].flatMap(dir=>readdirSync(dir)
    .filter(file=>/^gis-.*\.test\.mjs$/.test(file)).map(file=>join(dir,file)));
  run(process.execPath,['--test','scripts/spec-gate.test.mjs',...cases]);
  for(const cwd of ['packages/workbench','apps/web']){
    run(resolve('apps/web/node_modules/.bin/tsc'),['--noEmit'],{cwd});
  }
  run('node_modules/.bin/vite',['build','--mode','production','--outDir',temp],{cwd:'apps/web'});
  run('node_modules/.bin/vite',['build','--mode','gis','--outDir','dist-gis'],{cwd:'apps/web'});
  if(process.env.OVF_DEV_PREVIEW) {
    const {cpSync}=await import('node:fs');
    const dest=resolve('..',process.env.OVF_DEV_PREVIEW);
    if(!/^maphost-[a-z0-9-]+$/.test(process.env.OVF_DEV_PREVIEW)||existsSync(dest))throw Error('Use a fresh sibling preview directory');
    cpSync(temp,dest,{recursive:true});
  }
  run(process.execPath,['scripts/verify-gis-parity.mjs'],{env:{...process.env,OVF_GIS_DIST:temp}});
  run(process.execPath,['e2e/gis-workbench.mjs']);
  run(process.execPath,['e2e/spatial-tools.local.mjs',temp,editors]);
}finally{rmSync(temp,{recursive:true,force:true})}
