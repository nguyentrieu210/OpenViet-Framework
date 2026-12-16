import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {packPath} from '../packages/workbench/src/gis/packPath.ts';
import {measurePath} from '../packages/workbench/src/gis/mapMeasure.ts';
import {mockGis} from '../e2e/gis-fixtures.mjs';

const exec=(cmd,args,cwd,env=process.env)=>execFileSync(cmd,args,{cwd,env,stdio:'inherit'});
exec('cargo',['build','--locked','--release','--target','wasm32-unknown-unknown'],'tools/gis-wasm',
  {...process.env,CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:'-C link-arg=--max-memory=67108864'});
const binary=readFileSync('packages/workbench/src/gis/localGeometry.wasm');
assert(binary.equals(readFileSync('tools/gis-wasm/target/wasm32-unknown-unknown/release/gis_wasm.wasm')),'Rebuild with Rust 1.89.0');
const start=performance.now();
const {instance:{exports:k}}=await WebAssembly.instantiate(binary);
const addr=k.address();
console.log('Cold compile + init (ms)',performance.now()-start);
function run(op,items,distance){
  const bytes=Buffer.from(JSON.stringify({op,items,distance}));
  return dispatch(bytes);
}
function dispatch(bytes){
  new Uint8Array(k.memory.buffer,addr,bytes.length).set(bytes);
  const size=k.run(bytes.length);
  return JSON.parse(Buffer.from(k.memory.buffer,addr,size));
}
const shape=(points=[],lines=[],polygons=[])=>({points,lines,polygons});
const poly=(...rings)=>shape([],[],[rings]);
const box=(x,y,d)=>[[x,y],[x+d,y],[x+d,y+d],[x,y+d],[x,y]];
const a=box(108,12,.02), b=box(108.01,12,.02), hole=box(108.005,12.005,.005);
function near(x,y,tolerance=1e-5){assert(Math.abs(x-y)<tolerance,[x,y].join(' vs '))}
const expected=measurePath(a.slice(0,-1),true),inner=measurePath(hole.slice(0,-1),true);
for(const ring of [a,[...a].reverse()]){
  const m=run('measure',[poly(ring,hole)]);
  near(m.metres,expected.metres+inner.metres);
  near(m.squareMetres,expected.squareMetres-inner.squareMetres,.01);
}
const area=g=>g.coordinates.reduce((sum,[ring])=>sum+measurePath(ring.slice(0,-1),true).squareMetres,0);
for(const [op,ratio] of [['union',1.5],['intersection',.5],['clip',.5]])
  near(area(run(op,[poly(a),poly(b)]))/expected.squareMetres,ratio);
assert.deepEqual(run('intersection',[poly(a),poly(box(108.5,12,.02))]).coordinates,[]);
const line=shape([],[[[107.99,12.01],[108.03,12.01]]]);
const cut=run('clip',[line,poly(a)]).coordinates[0];
near(cut[0][0],108);near(cut.at(-1)[0],108.02);
const point=shape([[108,12]]);
near(area(run('buffer',[point],100)),Math.PI*10000,600);
near(run('project',[point]).mercator[0],12022505.00567,.01);
near(run('project',[point]).mercator[1],1345708.4084,.01);
const invalid=poly([a[0],a[2],a[1],a[3],a[0]]);
assert.equal(run('validate',[invalid,poly(a)]).invalid,1);
assert.equal(run('measure',[invalid]).error,'invalid');
assert.equal(run('buffer',[point],-1).error,'distance');
assert.equal(run('buffer',[point],5001).error,'distance');
assert.equal(run('measure',[shape([[190,0]])]).error,'limit');
assert.equal(run('measure',[shape([[0,0,1]])]).error,'input');
assert.equal(run('union',[poly(a),point]).error,'polygon');
assert.equal(run('measure',[shape(Array(20001).fill([0,0]))]).error,'limit');
assert.equal(run('measure',[poly(a.slice(1))]).error,'input');
assert.equal(run('measure',[shape([],[[[179,0],[-179,0]]])]).error,'extent');
assert.equal(k.run(4194305),0);
const path=Array.from({length:10000},(_,i)=>[108+i/1e6,12+Math.sin(i/20)/1e4]);
near(run('measure',[shape([],[path])]).metres,measurePath(path,false).metres);
function median(f){
  f();const samples=Array.from({length:11},()=>{const t=performance.now();f();return performance.now()-t});
  return samples.sort((a,b)=>a-b)[5];
}
console.log('10k vertices median ms (JS / WASM incl JSON, no worker)',median(()=>measurePath(path,false)),median(()=>run('measure',[shape([],[path])])));
const fast=p=>dispatch(new Uint8Array(packPath(p)));
near(fast(path).metres,measurePath(path,false).metres);
const longArc=[[0,0],[179.9999999,0]];
near(fast(longArc).metres,measurePath(longArc,false).metres);
assert.equal(fast([[0,0],[Infinity,0]]).error,'input');
assert.equal(dispatch(new Uint8Array([1,2])).error,'limit');
console.log('10k vertices packed WASM median ms incl pack, no worker',median(()=>fast(path)));
console.log('PASS geometry, limits and numerical parity');
for(const cwd of ['packages/workbench','apps/web'])exec('node_modules/.bin/tsc',['--noEmit'],cwd);
exec('node_modules/.bin/vite',['build','--mode','gis','--outDir','dist-gis'],'apps/web');
const {chromium,expect}=createRequire(import.meta.url)('@playwright/test');
const server=createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  const file=/^\/assets\/[\w.-]+$/.test(path)?path.slice(1):'index.html';
  try{
    const data=readFileSync('apps/web/dist-gis/'+file);
    res.setHeader('Content-Type',({'js':'text/javascript',css:'text/css',wasm:'application/wasm'})[file.split('.').pop()]??'text/html');
    res.end(data);
  }catch{res.writeHead(404).end()}
});
const browser=await chromium.launch();
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(8000);
  const fixture=await mockGis(page);
  page.on('pageerror',e=>console.log(e.message));
  const button=name=>page.getByRole('button',{name,exact:true}).first();
  await page.goto('http://127.0.0.1:'+server.address().port+'/app');
  await page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[]}}));
  await button('Mốc A').click();
  await button('Công cụ PostGIS').click();
  await button('Trên máy').click();
  const panel=page.getByRole('region',{name:'Tính trên máy'});
  await panel.locator('select').selectOption('project');
  const writes=fixture.writes.length;
  await button('Tính trên máy').click();
  await expect(panel.locator('output')).toContainText('EPSG:3857');
  await panel.locator('select').selectOption('buffer');
  await button('Tính trên máy').click();
  await expect(panel.locator('output')).toContainText('WGS84');
  const save=button('Tải GeoJSON chỉ gồm hình học');
  const downloaded=page.waitForEvent('download',{timeout:8000});
  await save.click();
  const file=await downloaded;
  const result=JSON.parse(readFileSync(await file.path(),'utf8'));
  assert.equal(result.type,'MultiPolygon');
  assert.deepEqual(Object.keys(result).sort(),['coordinates','type']);
  const permission=fixture.layers[0].wire.capabilities.find(c=>c.name==='export');
  permission.actor_authorized=false;
  await save.click();
  await expect(panel.locator('output')).toContainText('Không xác minh');
  permission.actor_authorized=true;
  await page.route('**/*.wasm',route=>route.abort());
  await button('Tính trên máy').click();
  await expect(panel.locator('output')).toContainText('PostGIS');
  await page.unroute('**/*.wasm');
  await page.route('**/*.wasm',async route=>{await new Promise(r=>setTimeout(r,500));await route.continue().catch(()=>{})});
  await button('Tính trên máy').click();
  await button('Hủy tính').click();
  await expect(panel.locator('output')).toContainText('Đã hủy');
  assert.equal(fixture.writes.length,writes);
  console.log('PASS Chromium worker, projection, buffer, fallback, cancellation, no writes');
}finally{await browser.close();server.close()}
