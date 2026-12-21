import {chromium} from '@playwright/test';
import {createServer} from 'node:http';
import {readFileSync,readdirSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const dist='apps/web/dist', assets=readdirSync(dist+'/assets');
const worker=name=>'/assets/'+assets.find(x=>x.startsWith(name+'.worker-')&&x.endsWith('.js'));
let isolation=true, digest;
const server=createServer((req,res)=>{
  const url=req.url;
  if(isolation){
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy','credentialless');
  }
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'");
  res.setHeader('Content-Type',url==='/'?'text/html':url.endsWith('.wasm')?'application/wasm':'text/javascript');
  try{
    if(url==='/')return res.end('<title>Perf</title>');
    if(['/gpu','/gis/studioGpu','/visibility','/rayon','/gis/overlayPool'].includes(url))
      return res.end(stripTypeScriptTypes(readFileSync('packages/workbench/src'+url+'.ts','utf8')));
    if(!/^\/(assets|perf203)\/[\w./-]+$/.test(url)||url.includes('..'))throw Error();
    res.end(readFileSync(dist+url));
  }catch{res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-features=Vulkan','--use-vulkan=swiftshader']});
try{
 for(isolation of [true,false]){
  const page=await browser.newPage();
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,300))});
  await page.goto('http://127.0.0.1:'+server.address().port);
  const report=await page.evaluate(async ([perf,overlay,isolated])=>{
    const now=()=>performance.now();
    const check=(v,msg)=>{if(!v)throw Error(msg)};
    check(crossOriginIsolated===isolated,'isolation');
    function call(w,data){
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Timeout '+w)),15000);
        w.onmessage=e=>{if(e.data?.progress)return;clearTimeout(timer);if(e.data?.error)reject(Error(e.data.error));else resolve(e.data)};
        w.onerror=e=>reject(Error(e.message));w.postMessage(data);
      });
    }
    const report={isolated};
    for(const kind of ['affine','drawing']){
      const w=new Worker(perf,{type:'module'});
      const coords=Float64Array.from({length:120000},(_,i)=>i);
      const args=kind==='affine'?[0,1,3,7]:[0,1,3,7,1,1];
      const t=now();
      const result=await call(w,{kind,coords,args,threads:4});
      report[kind]=now()-t;
      if(isolated){
        check(result?.threads===4,'no Rayon '+kind);
        check(result.coords.every((v,i)=>kind==='affine'?v===(i%2?i-1+7:3-i-1):v===(i%2?i-1-7:i+1+3)),kind);
      }else check(!result,'isolation fallback');
      w.terminate();
    }
    const w=new Worker(overlay,{type:'module'});
    const t=now();
    for(let i=0;i<20;i++)await call(w,{threads:1,side:0,rows:Array.from({length:500},(_,k)=>({type:'Point',coordinates:[k%100,1]}))});
    await call(w,{threads:4,side:1,rows:[{type:'Polygon',coordinates:[[[0,0],[49,0],[49,2],[0,2],[0,0]]]}]});
    const r=(await call(w,{op:0})).result;
    report.clip=now()-t;report.count=r.count;
    const features=JSON.parse(await r.blob.text()).features;
    check(features.length===5000&&features.every((f,i)=>f.geometry.coordinates[0][0]===i%50),'clip parity '+r.count);
    w.terminate();
    const polygons=new Worker(overlay,{type:'module'});
    const polygonStart=now();
    for(let i=0;i<12;i++){
      const rows=Array.from({length:500},(_,k)=>{
        const x=k%100;
        return {type:'Polygon',coordinates:[[[x,0],[x+.9,0],[x+.9,2],[x,2],[x,0]]]};
      });
      await call(polygons,{threads:4,side:0,rows});
    }
    await call(polygons,{threads:4,side:1,rows:[{type:'Polygon',coordinates:[[[0,0],[50,0],[50,1],[0,1],[0,0]]]}]});
    const clipped=(await call(polygons,{op:0})).result;
    report.polygonMs=now()-polygonStart;
    check(clipped.count===3000,'polygon clip');
    report.digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await clipped.blob.arrayBuffer()))).join('.');
    polygons.terminate();
    if(isolated){
      const {lanes,combineParts}=await import('/gis/overlayPool');
      check(lanes(3,true,'Polygon',30000,20,4,8)===1&&lanes(0,false,'Polygon',30000,1,4,8)===1,'whole-layer routing');
      async function bench(laneCount,fields,op){
        const start=now(),ws=Array.from({length:laneCount},()=>new Worker(overlay,{type:'module'}));
        for(let k=0;k<26;k++){
          const rows=Array.from({length:500},(_,j)=>{
            const x=j%100;
            return {type:'Polygon',coordinates:[[[x,0],[x+.9,0],[x+.9,2],[x,2],[x,0]]]};
          });
          const attributes=fields?rows.map((_,i)=>({id:'FID'+(k*500+i),properties:{}})):undefined;
          await call(ws[Math.floor(k*500/Math.ceil(13000/laneCount))],{side:0,rows,attributes,measure:laneCount>1});
        }
        const masks=Array.from({length:40},(_,i)=>({type:'Polygon',coordinates:[[[0,i/20],[50,i/20],[50,i/20+.03],[0,i/20+.03],[0,i/20]]]}));
        const attributes=fields?masks.map((_,i)=>({id:'mask'+i,properties:{}})):undefined;
        await Promise.all(ws.map(w=>call(w,{side:1,rows:masks,attributes})));
        const out=combineParts(await Promise.all(ws.map(async w=>(await call(w,{op,fields})).result)));
        const ms=now()-start;
        ws.forEach(w=>w.terminate());
        check(out.count===6500,'mask result count');
        return {ms,digest:String(new Uint8Array(await crypto.subtle.digest('SHA-256',await out.blob.arrayBuffer())))};
      }
      for(const fields of [undefined,[{id:'a_fid',side:0}]]){
        const single=await bench(1,fields,0),pool=await bench(lanes(0,!!fields,'Polygon',13000,40,4,8),fields,0);
        check(single.digest===pool.digest,'pool order / attributes');
        report[fields?'attributeClip':'maskClip']=[single.ms,pool.ms];
      }
    }
    const {visibility}=await import('/visibility');
    const boxes=Array.from({length:32768},(_,i)=>({x:i,y:0,z:0,X:i+1,Y:1,Z:1}));
    const planes=[[1,0,0,-1000],[-1,0,0,26000],[0,1,0,1],[0,-1,0,1],[0,0,1,1],[0,0,-1,1]];
    for(const gpu of [false,true]){
      const select=visibility(boxes,4,gpu);
      const start=now();
      const ids=await select(planes);
      check(ids.includes(999)&&ids.includes(26000)&&ids.length>=25002,'boundary');
      report[gpu?'gpuCandidates':'cpuCandidates']=ids.length;
      report[gpu?'gpuMs':'cpuMs']=now()-start;
    }
    const {accelerator}=await import('/gis/studioGpu');
    const values=Float64Array.from({length:9},(_,i)=>i%3);
    for(const op of [4,5,6]){
      const run=await accelerator(op,3,1,1);
      if(!run){report.gpu='unavailable';break}
      const a=await run(values,9);
      check(Number.isNaN(a[0])&&Math.abs(a[4]-[45,270,217.656][op-4])<0.1,'DEM '+op+' '+a);
      report['op'+op]=a[4];
    }
    return report;
  },[worker('perf'),worker('overlay'),isolation]);
  digest??=report.digest;assert.equal(digest,report.digest);delete report.digest;console.log(report);
  assert.equal(report.count,5000);
  await page.close();
 }
}finally{await browser.close();server.close()}
execFileSync(process.execPath,['--test','scripts/websfm/detection.test.mjs'],{stdio:'inherit'});
