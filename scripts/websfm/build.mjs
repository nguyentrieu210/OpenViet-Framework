import { resourcePlugin } from './resources.mjs';
import { build } from 'vite';
import { copyFileSync, writeFileSync } from 'node:fs';
import { thirdPartyNotices } from './scripts/licenses/vite-plugin.mjs';
const [notices, collect] = thirdPartyNotices({root:process.cwd(),version:'1.1.1'});
const outDir=process.argv[2];
await build({
  configFile:false, publicDir:false, base:'/assets/websfm-192/',
  plugins:[resourcePlugin(),notices], worker:{format:'es',plugins:()=>[resourcePlugin(),collect()]},
  build:{outDir,rollupOptions:{input:'engine.js',output:{entryFileNames:'engine.js'}}},
});
copyFileSync('LICENSE',outDir+'/LICENSE.txt');
writeFileSync(outDir+'/run.html','<!doctype html><meta charset="utf-8"><title>WebSfM</title><script type="module" src="./engine.js"></script>');
