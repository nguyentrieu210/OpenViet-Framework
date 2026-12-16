import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {expect} from '@playwright/test';
import {session} from '../e2e/parity/session.mjs';
import {pages,verifyLayers} from '../packages/workbench/src/gis/overlayPages.ts';

const binary=readFileSync('packages/workbench/src/gis/overlay.wasm');
if(!process.argv.includes('--fixtures')){
  execFileSync('cargo',['build','--locked','--release','--target','wasm32-unknown-unknown'],{
    cwd:'tools/overlay-wasm',stdio:'inherit',
    env:{...process.env,CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:'-C link-arg=--max-memory=268435456'}});
  assert(binary.equals(readFileSync('tools/overlay-wasm/target/wasm32-unknown-unknown/release/overlay_wasm.wasm')));
  execFileSync(process.execPath,['scripts/verify-analysis.mjs'],{stdio:'inherit'});
}
const module=await WebAssembly.compile(binary);
const box=(x,y,w=1,h=w)=>({type:'Polygon',coordinates:[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]]});
const near=(n,m)=>assert(Math.abs(n-m)<1e-6,n+' vs '+m);
function run(op,a,b){
  const k=new WebAssembly.Instance(module).exports,p=k.address();
  for(const [side,data] of [a,b].entries()){
    const bytes=Buffer.from(JSON.stringify(data));
    new Uint8Array(k.memory.buffer,p,bytes.length).set(bytes);
    assert.equal(k.add(bytes.length,side),1);
  }
  assert.equal(k.prepare(op),1);
  const out=[];
  for(;;){
    const n=k.next();
    if(!n)return out;
    if(n===-4)continue;
    assert(n>0);
    out.push(JSON.parse(Buffer.from(k.memory.buffer,p,n)));
  }
}
function area(rows){
  let total=0;
  for(const g of rows)for(const polygon of g.type==='Polygon'?[g.coordinates]:g.coordinates)
    polygon.forEach((ring,i)=>{
      assert.deepEqual(ring.at(-1),ring[0]);
      let n=0;
      for(let j=1;j<ring.length;j++)n+=ring[j-1][0]*ring[j][1]-ring[j][0]*ring[j-1][1];
      total+=(i?-1:1)*Math.abs(n/2);
    });
  return total;
}
test('Five operators, overlapping sources, holes, touching edges and empty masks',()=>{
  const a=[box(0,0,2),box(1,0,2)],b=[box(2,0,2)];
  a[1].coordinates[0].reverse();
  for(const [op,n] of [2,2,4,8,6].entries())near(area(run(op,a,b)),n);
  near(area(run(2,b,a)),2);
  near(area(run(0,a,[box(0,0,4)])),8);
  near(area(run(1,a,[box(0,0,4)])),6);
  const hole=box(0,0,5);hole.coordinates.push(box(1,1,3).coordinates[0].reverse());
  near(area(run(2,[box(0,0,5)],[hole])),9);
  near(area(run(1,[hole],[box(2,2)])),0);
  assert.equal(run(1,[box(0,0)],[box(1,0)]).length,0);
  near(area(run(4,[],b)),4);near(area(run(2,a,[])),6);
  near(area(run(1,[{type:'MultiPolygon',coordinates:[box(0,0).coordinates,box(3,0).coordinates]}],[box(0,0,5)])),2);
  assert.throws(()=>run(0,[{type:'Point',coordinates:[1,1,3]}],b));
  assert.throws(()=>run(1,[{type:'Polygon',coordinates:[[[0,0],[1,1],[1,0],[0,1],[0,0]]]}],b));
  assert.throws(()=>run(3,[box(-179,0,358,1)],b));
});
test('50,000 edge-adjacent polygons dissolve across page boundaries',()=>{
  const k=new WebAssembly.Instance(module).exports,p=k.address(),d=1/1024;
  for(let i=0;i<50000;i+=500){
    const bytes=Buffer.from(JSON.stringify(Array.from({length:500},(_,j)=>box((i+j)%250*d,Math.floor((i+j)/250)*d,d))));
    new Uint8Array(k.memory.buffer,p,bytes.length).set(bytes);assert.equal(k.add(bytes.length,0),1);
  }
  assert.equal(k.prepare(3),1);
  const n=k.next();
  assert(n>0);near(area([JSON.parse(Buffer.from(k.memory.buffer,p,n))]),50000*d*d);
  assert.equal(k.next(),0);assert.equal(k.processed(),50000);
});
test('Lines, points, boundary and different dimensions',()=>{
  const mask=[box(1,0,2)],line=[{type:'LineString',coordinates:[[0,1],[4,1]]}];
  for(const op of [0,1,2]){
    const lengths=run(op,line,mask)[0].coordinates.map(l=>Math.abs(l.at(-1)[0]-l[0][0]));
    near(lengths.reduce((a,b)=>a+b,0),2);
  }
  const pts=[{type:'MultiPoint',coordinates:[[0,0],[1,0],[2,1]]}];
  assert.equal(run(1,pts,mask)[0].coordinates.length,2);
  assert.equal(run(2,pts,mask)[0].coordinates.length,1);
});
test('Paging, pins, cancellation and denial',async()=>{
  const layers=['a','b'].map(id=>({id,sourceId:id,readable:true,processable:true,canExport:true,featureCount:1,contentRevision:'1'}));
  for(const problem of ['revoked','stale','abort','loop','short']){
    const ctrl=new AbortController();
    const client={resolveSource:async(_,id)=>({...layers.find(l=>l.id===id),canExport:problem!=='revoked',contentRevision:problem==='stale'?'2':'1'}),
      features:async()=>({features:problem==='short'?[]:[{geometry:null}],next:problem==='loop'?'x':null})};
    if(problem==='abort')ctrl.abort();
    await assert.rejects(pages(client,{},layers,ctrl.signal,async()=>{},()=>{}));
  }
  await assert.rejects(verifyLayers({resolveSource:async()=>({...layers[0],canExport:false})},{},layers,new AbortController().signal));
});
process.env.OVF_GIS_DIST='apps/web/dist';
test('Hosted panel, actual download, revoke export and large WASM jobs',async t=>{
  const {page,button,service}=await session(t);
  await page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[]}}));
  await button('Công cụ PostGIS').click();await button('Trên máy').click();
  const d=page.locator('.ovg-process');
  await d.getByRole('button',{name:'Chồng lớp',exact:true}).click();
  await button('Chạy chồng lớp').click();
  await expect(d.locator('output')).toContainText('2 hình kết quả');
  const dl=page.waitForEvent('download',{timeout:8000});
  await button('Tải GeoJSON').click();
  const json=JSON.parse(readFileSync(await (await dl).path()));
  assert.equal(json.features.length,2);assert.deepEqual(json.features[0].properties,{a_fid:'a',a_name:'Mốc A'});
  service.layers[1].wire.capabilities.find(v=>v.name==='export').actor_authorized=false;
  await button('Tải GeoJSON').click();
  await expect(d.getByRole('alert')).toContainText('Quyền xuất');
  await expect(button('Tải GeoJSON')).toHaveCount(0);
  service.layers[1].wire.capabilities.find(v=>v.name==='export').actor_authorized=true;
  await page.route('**/layers/*/features?*',async route=>{
    await new Promise(resolve=>setTimeout(resolve,800));await route.fallback().catch(()=>{});
  });
  await button('Chạy chồng lớp').click();await button('Hủy chồng lớp').click();
  await expect(d.getByRole('alert')).toContainText('Đã hủy');
  await expect(button('Tải GeoJSON')).toHaveCount(0);
  const name=readdirSync('apps/web/dist/assets').find(s=>s.startsWith('overlay.worker-'));
  for(const op of [0,1,2,3,4]){
    const metrics=await page.evaluate(async({name,op})=>{
      const w=new Worker('/assets/'+name,{type:'module'}),start=performance.now();
      const send=input=>new Promise((ok,fail)=>{
        const timer=setTimeout(()=>fail(Error('timeout')),90000);
        w.onerror=e=>fail(Error(e.message));
        w.onmessage=e=>{if(e.data.progress)return;clearTimeout(timer);if(e.data.error)fail(Error(e.data.error));else ok(e.data.result)};
        w.postMessage(input);
      });
      const cell=(x,y)=>({type:'Polygon',coordinates:[[[x,y],[x+.001,y],[x+.001,y+.001],[x,y+.001],[x,y]]]});
      try{
        for(let i=0;i<50001;i+=500){
          const rows=Array.from({length:Math.min(500,50001-i)},(_,j)=>cell(107+((i+j)%250)*.002,11+Math.floor((i+j)/250)*.002));
          await send({side:0,rows});
          await send({side:1,rows:rows.map(r=>cell(r.coordinates[0][0][0]+.0005,r.coordinates[0][0][1]))});
        }
        const {count,heap,blob}=await send({op});
        return {op,count,heapMiB:heap/1048576,bytes:blob.size,ms:Math.round(performance.now()-start)};
      }finally{w.terminate()}
    },{name,op});
    console.log(metrics);
    assert.equal(metrics.count,op===4?100002:50001);
    assert(metrics.heapMiB<=256);
  }
});
