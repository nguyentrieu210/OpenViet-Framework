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
for(const name of ['run-207.html','run.html']) writeFileSync(outDir+'/'+name,html);

// Package only redistributable feature weights. Pin hashes to WebSfM's release manifest.
import {mkdirSync,readFileSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {ortVersion} from './scripts/ort-version.mjs'
import {MODELS,isRedistributable} from './src/core/models/registry.js'
const manifest=readFileSync('scripts/fetch-models.mjs','utf8')
mkdirSync(outDir+'/models',{recursive:true})
for(const id of ['disk','aliked','lightglue_disk','lightglue_aliked','lightglue_sift']){
  const file=MODELS[id].file
  const path=(process.env.FLY_MODEL_DIR||'public/models')+'/'+file
  const digest=createHash('sha256').update(readFileSync(path)).digest('hex')
  if(!isRedistributable(id)||!manifest.includes("'"+file+"': '"+digest+"'"))throw Error('Invalid model '+file)
  copyFileSync(path,outDir+'/models/'+file)
}
const runtime=outDir+'/ort/'+ortVersion
mkdirSync(runtime,{recursive:true})
for(const name of readdirSync('node_modules/onnxruntime-web/dist').filter(n=>/^ort-wasm-simd-threaded.*[.](wasm|mjs)$/.test(n))){
  copyFileSync('node_modules/onnxruntime-web/dist/'+name,runtime+'/'+name)
}
