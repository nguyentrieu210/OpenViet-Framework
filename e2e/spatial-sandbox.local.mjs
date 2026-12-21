// Run: node e2e/spatial-sandbox.local.mjs /absolute/path/to/spatial [cad|3d]
import {chromium} from '@playwright/test';
import {createServer} from 'node:http';
import {createReadStream, existsSync} from 'node:fs';
import {resolve, extname, sep} from 'node:path';
import assert from 'node:assert/strict';

const dist=resolve(process.argv[2] || 'dist/spatial');
const types={'.js':'text/javascript','.wasm':'application/wasm','.html':'text/html; charset=utf-8',
  '.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2','.ttf':'font/ttf'};
let origin;
const server=createServer((req,res)=>{
  const path=new URL(req.url,origin).pathname;
  if(path==='/'){
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><title>Framework sandbox test</title>');
    return;
  }
  const file=resolve(dist,path.slice('/spatial/'.length));
  if(!path.startsWith('/spatial/') || !file.startsWith(dist+sep) || !existsSync(file)){
    res.writeHead(404).end();
    return;
  }
  const src=origin+'/spatial/';
  const csp="sandbox allow-scripts allow-downloads; default-src 'none'; frame-ancestors 'self'; object-src 'none'; "+
    "base-uri 'none'; worker-src data: "+src+"cad/; script-src 'unsafe-inline' 'wasm-unsafe-eval' "+src+"; connect-src "+src+
    "; style-src 'unsafe-inline' "+src+"; img-src data: blob: "+src+"; font-src "+src;
  res.writeHead(200,{'Access-Control-Allow-Origin':'*','Content-Type':types[extname(file)]||'application/octet-stream',
    'Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
  createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({args:['--enable-unsafe-swiftshader'],executablePath:process.env.CHROMIUM_PATH || undefined});
  for(const product of process.argv[3]?[process.argv[3]]:['3d','cad']){
    assert.ok(['3d','cad'].includes(product));
    const page=await browser.newPage({viewport:{width:1250,height:840}});
    const violations=[];
    page.on('pageerror',e=>{violations.push(e.name);console.log(e.message.slice(0,230))});
    page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,240))});
    page.on('requestfailed',r=>violations.push(r.url().slice(0,180)+' '+r.failure()?.errorText));
    page.on('response',r=>{if(r.status()>=400)violations.push(r.status()+' '+r.url().slice(0,180))});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin || (url.pathname!=='/' && !url.pathname.startsWith('/spatial/'))){
        violations.push(url.origin+url.pathname.slice(0,110));return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin);
    await page.evaluate(product=>{
      const id='openviet_'+product, protocol='openviet.workspace.v1';
      const f=document.createElement('iframe');
      f.setAttribute('sandbox','allow-scripts allow-downloads');
      f.width='1200'; f.height='770'; f.hidden=true;
      f.src='/spatial/'+product+'/index.html';
      window.events=[];
      window.state=active=>f.contentWindow.postMessage({protocol,id,type:'state',active},'*');
      addEventListener('message',e=>{
        if(e.source!==f.contentWindow || e.origin!=='null' || e.data?.protocol!==protocol || e.data?.id!==id)return;
        events.push(e.data.type);
        if(e.data.type==='ready'){f.hidden=false;window.state(true);}
      });
      document.body.appendChild(f);
    },product);
    await page.waitForFunction(()=>window.events.includes('ready'),undefined,{timeout:12000});
    const child=page.frames()[1];
    assert.equal(await child.evaluate(()=>self.origin),'null');
    assert.equal(await child.evaluate(()=>{try{return !!parent.document}catch{return false}}),false);
    await child.locator('canvas').first().waitFor({state:'visible',timeout:30000});
    await child.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,key:'k'})));
    await page.waitForFunction(()=>events.includes('palette'),undefined,{timeout:3500});
    if(product==='3d'){
      await child.locator('#file').setInputFiles({name:'triangle.obj',mimeType:'text/plain',
        buffer:Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')});
      await child.waitForFunction(()=>document.querySelector('#title').textContent==='triangle.obj');
      await child.locator('#wire').click();
      assert.equal(await child.locator('#wire').getAttribute('aria-pressed'),'true');
    }else{
      await child.waitForFunction(()=>!!window.wasmBindings,undefined,{timeout:30000});
      await child.evaluate(()=>window.dispatchEvent(new Event('dragenter')));
      await page.waitForTimeout(500);
      const start=performance.now();
      const workerResult=await child.evaluate(()=>new Promise((resolve,reject)=>{
        const w=new Worker('ocs-parse-worker.js?v=7',{type:'module'});
        const timer=setTimeout(()=>{w.terminate();reject(Error('worker timeout'))},20000);
        w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error(e.message||'worker error'))};
        w.onmessage=e=>{clearTimeout(timer);w.terminate();resolve({ok:e.data.ok,error:e.data.error,size:e.data.data?.byteLength})};
        const dxf='0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0.0\n20\n0.0\n11\n1.0\n21\n1.0\n0\nENDSEC\n0\nEOF\n';
        w.postMessage({name:'line.dxf',bytes:new TextEncoder().encode(dxf).buffer});
      }));
      console.log('DXF worker',workerResult,'ms',performance.now()-start);
      assert.ok(workerResult.ok && workerResult.size>0);
    }
    assert.deepEqual(violations,[]);
    console.log(product,'ok',await page.evaluate(()=>events));
    await page.close();
  }
}finally{
  await browser?.close();
  server.closeAllConnections();server.close();
}
