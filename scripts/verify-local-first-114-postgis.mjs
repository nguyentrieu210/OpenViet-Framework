// Run only against the isolated E08 Rust API supplied by the GIS test runner.
// The harness uses a nonproduction, fixture-only browser session already provisioned by the lab.
// Never provide production credentials or point the harness at another origin.
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
const api=process.env.OPENVIETGIS_E08_RUST_URL??'';
assert.match(api,/^http:\/\/127\.0\.0\.1:\d+$/);
const cookie=process.env.GIS114_FIXTURE_COOKIE;
const context=JSON.parse(process.env.GIS114_FIXTURE_SCOPE??'null');
assert.ok(cookie&&context?.scope&&context?.layer&&context?.feature);
const env=new URL(process.env.OPENVIETGIS_TEST_DATABASE_URL??'');
assert.equal(env.hostname,'127.0.0.1');
assert.match(env.pathname,/^\/(openvietgis_test|ov114_\w+)$/);
assert.equal(process.env.OPENVIETGIS_ENVIRONMENT,'test');
const dist=resolve(process.env.GIS114_FIXTURE_DIST??'apps/web/.verify-114');
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm'};
let count=0,lost=false;
const server=createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname==='/fixture-114/context'){
   return res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(context));
  }
  if(u.pathname.startsWith('/api/v1/')){
   const h=new Headers({cookie});
   for(const key of ['content-type','x-openvietgis-csrf'])if(req.headers[key])h.set(key,String(req.headers[key]));
   const body=req.method==='GET'?null:Buffer.concat(await Array.fromAsync(req));
   const up=await fetch(api+u.pathname+u.search,{method:req.method,headers:h,body});
   const isDelta=req.method==='POST'&&/\/changesets$/.test(u.pathname);
   if(isDelta){
    count++;
    if(!lost&&up.ok){
     lost=true;
     const full=Buffer.from(await up.arrayBuffer());
     // Begin the successful HTTP response, then interrupt its body. Destroying
     // before headers can cause a transparent browser transport retry.
     res.writeHead(up.status,{'Content-Type':'application/json','Content-Length':full.length,'Connection':'close'});
     res.flushHeaders();res.write(full.subarray(0,1));
     setTimeout(()=>res.destroy(),50);
     return;
    }
   }
   return res.writeHead(up.status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(Buffer.from(await up.arrayBuffer()));
  }
  const f=resolve(dist,'.'+u.pathname);
  if(!f.startsWith(dist+sep)||!(await stat(f)).isFile())return res.writeHead(404).end();
  return res.writeHead(200,{'Content-Type':mime[extname(f)]??'application/octet-stream'}).end(await readFile(f));
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'@playwright/test');
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox']}:{});
try{
 const ctx=await browser.newContext();
 const page=await ctx.newPage();
 const opened=performance.now();
 await page.goto(origin+'/e2e-fixture-114.html?postgis=1');
 await page.waitForFunction(()=>Boolean(window.test),undefined,{timeout:20000});
 const map=page.frameLocator('iframe');
 await map.locator('#title').filter({hasText:' · '+context.count+' đối tượng'}).waitFor({state:'attached',timeout:20000});
 const openMs=Math.round(performance.now()-opened);
 await ctx.setOffline(true);
 await map.locator('#search').fill('original');
 const saved=performance.now();
 await map.locator('#props').fill(JSON.stringify({name:'changed-via-real-postgis'}));
 await map.locator('#status').filter({hasText:'Đã lưu trên máy'}).waitFor({state:'attached',timeout:10000});
 assert.equal(await page.evaluate(()=>window.test.stored()),'changed-via-real-postgis');
 const saveMs=Math.round(performance.now()-saved);
 assert.equal(count,0);
 const resumed=performance.now();
 await ctx.setOffline(false);
 await page.evaluate(()=>window.test.connect(true));
 const retry=page.getByRole('button',{name:'Kiểm tra đồng bộ'});
 await retry.waitFor({state:'attached',timeout:8000}).catch(async e=>{console.error('sync state',count,lost,await page.getByRole('status').allTextContents());throw e;});
 assert.equal(lost,true);assert.equal(count,1);
 await retry.click();
 await page.getByText('Đã về bản đồ dự án',{exact:true}).waitFor({state:'attached',timeout:15000});
 assert.equal(count,1);
 const {organizationId,projectId}=context.scope;
 const history=await fetch(api+'/api/v1/organizations/'+organizationId+'/projects/'+projectId+'/sources/'+context.source+'/changesets',{headers:{cookie}}).then(r=>r.json());
 const rows=Array.isArray(history)?history:history.items;
 assert.equal(rows.filter(x=>x.summary==='Đồng bộ thay đổi cục bộ').length,1);
 console.log('PASS GIS browser→actual Rust API→PostGIS and receipt-only recovery',JSON.stringify({downloadAndOpenMs:openMs,saveMs,points:context.count,reconnectWithReceiptCheckMs:Math.round(performance.now()-resumed),posts:count}));
}finally{await browser.close();server.close();}
