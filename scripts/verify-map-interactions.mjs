import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {readdirSync} from 'node:fs';
const run=(args,cwd='.')=>execFileSync(process.execPath,args,{cwd,stdio:'inherit'});
const gis=['packages/workbench/tests','apps/web/tests'].flatMap(dir=>readdirSync(dir)
  .filter(file=>/^gis-.*\.test\.mjs$/.test(file)).map(file=>dir+'/'+file));
run(['--test',...gis]);
for(const dir of ['packages/workbench','apps/web'])run(['node_modules/typescript/bin/tsc','--noEmit'],dir);
for(const mode of ['production','gis'])run(['node_modules/vite/bin/vite.js','build','--mode',mode,'--outDir',mode==='gis'?'dist-gis':'dist'],'apps/web');
process.env.OVF_GIS_DIST=resolve('apps/web/dist');
run(['--test','--test-concurrency=1','e2e/map-interactions.mjs',...['01','02','03','08'].map(n=>'e2e/parity/EDIT-'+n+'.mjs')]);
run(['e2e/gis-workbench.mjs']);
