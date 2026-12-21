import { resourcePlugin } from './resources.mjs';
import { build } from 'vite';
import { copyFileSync, writeFileSync } from 'node:fs';
import { thirdPartyNotices } from './scripts/licenses/vite-plugin.mjs';
const [notices, collect] = thirdPartyNotices({root:process.cwd(),version:'1.1.1'});
const outDir=process.argv[2];
const result=await build({
  configFile:false, publicDir:false, base:'/assets/websfm-192/',
  plugins:[resourcePlugin(),notices], worker:{format:'es',plugins:()=>[resourcePlugin(),collect()]},
  build:{outDir,rollupOptions:{input:'engine.js',output:{entryFileNames:'engine-[hash].js'}}},
});
copyFileSync('LICENSE',outDir+'/LICENSE.txt');
const entry=result.output.find(f=>f.type==='chunk' && f.isEntry)?.fileName;
if (!entry || !/^engine-[\w-]+\.js$/.test(entry)) throw Error('WebSfM entry missing');
const html='<!doctype html><meta charset="utf-8"><title>WebSfM</title><script type="module" src="./'+entry+'"></script>';
for(const name of ['run-200.html','run.html']) writeFileSync(outDir+'/'+name,html);
