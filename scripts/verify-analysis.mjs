import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import {exchange,conversion} from '../packages/workbench/src/gis/displayCrs.ts';
import {fullLayer,blank} from '../packages/workbench/src/gis/analysis.ts';
import {session} from '../e2e/parity/session.mjs';
import {expect} from '@playwright/test';
const {writeArrayBuffer,fromArrayBuffer}=await import(import.meta.resolve('../packages/workbench/node_modules/geotiff/dist-module/geotiff.js'));
const proj4=createRequire(new URL('../packages/workbench/package.json',import.meta.url))('proj4');
if(!process.argv.includes('--fixtures')){
  execFileSync(process.execPath,['scripts/verify-gis-wasm.mjs'],{stdio:'inherit'});
  execFileSync('node_modules/.bin/vite',['build'],{cwd:'apps/web',stdio:'inherit'});
}
process.env.OVF_GIS_DIST='apps/web/dist';
const {instance:{exports:k}}=await WebAssembly.instantiate(readFileSync('packages/workbench/src/gis/localGeometry.wasm'));
const addr=k.address();
function near(a,b,tol=1e-5){assert(Math.abs(a-b)<tol,a+' vs '+b)}
function convert([x,y],z,back=false){
  assert.equal(k.vn(x,y,z.meridian??0,+!!z.tm3,+back),1);
  const v=new DataView(k.memory.buffer,addr,16);
  return [v.getFloat64(0,true),v.getFloat64(8,true)];
}
test('All VN zones and reverse, compare project parameters',async()=>{
  let count=0,max=0;
  for(const z of exchange.filter(z=>z.vn)){
    const oracle=z.meridian?await conversion(z):p=>proj4('EPSG:4326','+proj=longlat +ellps=WGS84 +towgs84=-191.90441429,-39.30318279,-111.45032835,0.00928836,-0.01975479,0.00427372,0.252906278',p);
    for(const offset of [-1,0,1]){
      const point=[(z.meridian??106)+offset*(z.tm3?1.49:2.95),15+offset*6];
      const out=convert(point,z),ref=oracle([...point]),back=convert(out,z,true);
      for(let j=0;j<2;j++){
        near(out[j],ref[j],z.meridian?.005:1e-8);
        near(back[j],point[j],2e-7);
        if(z.meridian)max=Math.max(max,Math.abs(out[j]-ref[j]));
      }
      count++;
    }
  }
  console.log('VN fixtures',count,'max axis delta in m',max);
  assert.equal(k.vn(110,12,105,1,0),0);
});
test('Horn slope, aspect and shadow, blank cells, normalized index and difference',()=>{
  const run=(op,v)=>{
    new Float64Array(k.memory.buffer,addr,v.length).set(v);
    assert.equal(k.grid(3,3,op,2,3),1);
    return new Float32Array(k.memory.buffer,addr,9).slice();
  };
  const plane=[0,2,4,0,2,4,0,2,4];
  near(run(3,plane)[4],45);near(run(4,plane)[4],270);
  near(run(5,plane)[4],255*(.5+Math.SQRT1_2)/Math.SQRT2,.001);
  assert(Number.isNaN(run(3,plane)[0]));
  assert(Number.isNaN(run(3,[NaN,...plane.slice(1)])[4]));
  assert(Number.isNaN(run(4,Array(9).fill(7))[4]));
  near(run(1,[...plane,...Array(9).fill(1)])[4],1/3);
  near(run(2,[...plane,...Array(9).fill(1)])[4],1);
  assert(Number.isNaN(run(1,[...plane,...plane])[0]));
});
test('Stop on revoked access, stale revisions, short page, loop and cancel',async()=>{
  const layer={readable:true,processable:true,featureCount:2,contentRevision:'1'};
  const calculate=async()=>({summary:{...blank(),valid:1}});
  for(const kind of ['stale','short','loop','cancel','access']){
    const c=new AbortController();
    const client={resolveSource:async()=>({...layer,readable:kind!=='access'}),features:async()=>{
      if(kind==='cancel')c.abort();
      return {features:[{geometry:{}}],next:kind==='loop'?'a':null};
    }};
    if(kind==='stale')client.resolveSource=async()=>({...layer,contentRevision:'2'});
    await assert.rejects(fullLayer(client,{},layer,c.signal,calculate,()=>{}));
  }
});
test('Hosted app, VN, GeoTIFF roundtrip and layer paging',async t=>{
  const {page,button}=await session(t);
  await page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[]}}));
  await button('Công cụ PostGIS').click();await button('Trên máy').click();
  const dialog=page.locator('.ovg-process');
  const calculate=async()=>{await dialog.getByRole('button',{name:'Tính trên máy',exact:true}).click()};
  await dialog.getByText('VN-2000',{exact:true}).click();
  await dialog.locator('[name=x]').fill('108');await dialog.locator('[name=y]').fill('12');
  await calculate();await expect(dialog.locator('output')).toContainText('Đông');
  await dialog.getByText('Toàn lớp',{exact:true}).click();
  await calculate();await expect(dialog.locator('output')).toContainText('2 hợp lệ');
  await dialog.getByText('Raster / DEM',{exact:true}).click();
  const w=5,h=515;
  const raw=Float32Array.from({length:w*h},(_,i)=>i%w*2);
  raw[7]=-9999;
  const meta={width:w,height:h,ModelPixelScale:[2,3,0],ModelTiepoint:[0,0,0,500000,1200000,0],GTModelTypeGeoKey:1,ProjectedCSTypeGeoKey:3405,GTRasterTypeGeoKey:1,GDAL_NODATA:'-9999'};
  const upload=async bytes=>dialog.locator('[name=file]').setInputFiles({name:'grid.tif',mimeType:'image/tiff',buffer:Buffer.from(bytes)});
  await upload(writeArrayBuffer(raw,{...meta}));
  await dialog.locator('[name=gridOp]').selectOption('4');
  await dialog.locator('[name=metres]').check();
  await calculate();
  const save=dialog.getByRole('button',{name:'Tải GeoTIFF kết quả'});
  const read=async()=>{
    await expect(dialog.locator('output')).toContainText('EPSG:3405',{timeout:10000}).catch(async e=>{console.log(await dialog.innerText());throw e});
    const download=page.waitForEvent('download');await save.click();
    const buf=readFileSync(await (await download).path());
    const image=await (await fromArrayBuffer(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length))).getImage();
    assert.equal(image.getGeoKeys().ProjectedCSTypeGeoKey,3405);
    assert.deepEqual(image.getResolution().slice(0,2),[2,-3]);
    assert.deepEqual(image.getOrigin().slice(0,2),[500000,1200000]);
    assert(Number.isNaN(image.getGDALNoData()));
    return (await image.readRasters())[0];
  };
  const values=await read();
  for(const row of [255,256,257,511,512,513])near(values[row*w+2],45);
  assert(Number.isNaN(values[7])&&Number.isNaN(values[0]));
  await dialog.locator('[name=gridOp]').selectOption('1');
  await upload(writeArrayBuffer(Float32Array.from({length:w*h*2},(_,i)=>i%2?1:3),{...meta,BitsPerSample:[32,32],SampleFormat:[3,3]}));
  await calculate();near((await read())[0],.5);
  const filename=readdirSync('apps/web/dist/assets').find(s=>s.startsWith('analysis.worker-'));
  const worker=await page.evaluateHandle(name=>new Worker('/assets/'+name,{type:'module'}),filename);
  const layer={readable:true,processable:true,featureCount:50001};
  let pages=0;
  const client={resolveSource:async()=>layer,features:async(_,l,after)=>{
    const i=Number(after??0),size=Math.min(500,l.featureCount-i);
    pages++;
    return {features:Array.from({length:size},()=>({geometry:{type:'LineString',coordinates:[[0,0],[.001,0]]}})),next:i+size<l.featureCount?String(i+size):null};
  }};
  const summary=await fullLayer(client,{},layer,new AbortController().signal,input=>worker.evaluate((w,data)=>new Promise((ok,fail)=>{
    w.onerror=()=>fail(Error('worker'));w.onmessage=e=>e.data.error?fail(Error(e.data.error)):ok(e.data.result);w.postMessage(data);
  }),input),()=>{});
  await worker.evaluate(w=>w.terminate());
  assert.equal(pages,101);assert.equal(summary.valid,50001);
  near(summary.metres,50001*111.19508023353292,.001);
  console.log('PASS',pages,'pages',summary.valid,'lines',summary.metres,'m');
});
