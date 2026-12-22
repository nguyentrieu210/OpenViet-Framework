// Run against a production bundle and the assembled static file editors, all on loopback.
import {chromium, expect} from '@playwright/test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const dist=resolve(process.argv[2]), spatial=resolve(process.argv[3]);
let services=[],origin;
const principal={user_id:'example',roles:['admin'],tenant_id:'00000000-0000-4000-8000-000000000001'};
const errors=[],uploads=[];
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,origin).pathname;
  if(path.startsWith('/api/') || path.startsWith('/erp/api/')){
    if(path==='/api/events')return res.writeHead(200,{'Content-Type':'text/event-stream'}).end();
    if(req.method==='POST')uploads.push(path);
    const json={'/api/health':{status:'ok',documents_enabled:true},'/api/auth/config':{},
      '/api/auth/me':principal,'/api/marketplace/service-apps':services,
      '/erp/api/accounting/companies':[{code:'VN',name:'VN',version:0,parent:null}],
      '/erp/api/erp/apps':['inventory'],'/erp/api/erp/modules':{company:'VN',version:0,pin_version:0,enabled:['inventory'],pins:[]}};
    return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(json[path]??[]));
  }
  if (!process.env.NO_ISOLATION) {
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy','credentialless');
  }
  const local=false;
  const file=local?resolve(spatial,path.slice(9)):resolve(dist,/^\/assets\/(?:websfm-192\/(?:assets\/|models\/|ort\/[\d.]+\/)?)?[\w-]+\.[\w.-]+$/.test(path)?path.slice(1):'index.html');
  if(local){
    const src=origin+'/spatial/';
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Content-Security-Policy',"sandbox allow-scripts allow-downloads; default-src 'none'; frame-ancestors 'self'; base-uri 'none'; worker-src data: "+src+"cad/; script-src 'unsafe-inline' 'wasm-unsafe-eval' "+src+"; connect-src "+src+"; style-src 'unsafe-inline' "+src+"; img-src data: blob: "+src+"; font-src "+src);
  } else res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://mt0.google.com; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if(path.startsWith('/assets/websfm-192/'))res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; img-src 'self' blob: data:; connect-src 'self' blob:; frame-ancestors 'self'");
  try{
    let body=await readFile(file);
if(file.endsWith('index.html')&&!body.includes('openviet-login'))body=body.toString().replace('<head>','<head><meta name="openviet-login" content="inline"><meta name="openviet-erp" content="hosted"><meta name="openviet-spatial" content="local">');
    const mime={'.mjs':'text/javascript','.webp':'image/webp','.js':'text/javascript','.wasm':'application/wasm','.html':'text/html; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2','.ttf':'font/ttf'};
    res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'}).end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({args:process.env.GPU?['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-features=Vulkan','--use-vulkan=swiftshader']:['--disable-gpu']});
const page=await browser.newPage({viewport:{width:1440,height:870}});
page.on('pageerror',e=>{errors.push(e.message);console.log(e.message.slice(0,160))});
page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,180))});
page.setDefaultTimeout(9500);
const rail=id=>page.locator('.ovf-installed [data-application=openviet_'+id+']');
const view=id=>page.locator('[data-tool="openviet_'+id+'"]');
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const root=process.argv[3],src=join(root,'flight.ovfly');
try{
execFileSync('python',['tools/flycam/fixture.py',src]);
await page.addInitScript(()=>sessionStorage.setItem('ovf:session:token','framework-only'));
const steps=['detect','match','sparse','depth','dense','dem','ortho','mesh'];
const checkpoints=['Lượt bình sai','Đối chiếu độ sâu','Lưới cao độ','Cân màu','Vùng trực ảnh','Chuẩn bị lưới','Giải bề mặt','cloud.ply'];
if(process.env.UNIT_TEST) await page.addInitScript(names=>{
  if(window!==top && parent!==top)return;
  if(window===top)return;
  Object.defineProperty(window,'runFlight',{configurable:true,set(run){
    Object.defineProperty(window,'runFlight',{value:async request=>{
      const notify=request.notify;
      request.notify=p=>{
        notify(p);
        const n=Number(sessionStorage.interrupts || 0);
        const name=names[n];
        if(p.label.startsWith('Dùng lại · ') || p.label.startsWith('Dùng lại cloud.')){
          console.log('HIT',p.label);
          sessionStorage['restored:'+names[n-1]] ||= p.label.includes(names[n-1])?'yes':'';
        }
        if(name && (p.label==='Đã lưu · '+name+' 1' || p.label==='Đã đóng gói '+name)){
          sessionStorage.interrupts=String(n+1);
          const stop=[...parent.document.querySelectorAll('.fly-progress button')].find(b=>b.textContent==='Dừng tác vụ');
          stop.click();
        }
      };
      return run(request);
    }});
  }});
},checkpoints);
if (process.env.UNIT_TEST) page.on('console',m=>{if(m.text().startsWith('HIT'))console.log(m.text())});
if(process.env.PARTIAL_TEST) await page.addInitScript(()=>{
  if(window!==top && parent!==top)return;
  if(window===top)return;
  Object.defineProperty(window,'runFlight',{configurable:true,set(run){
    Object.defineProperty(window,'runFlight',{value:async request=>{
      const notify=request.notify;
      request.notify=p=>{
        notify(p);
        const key=p.label.endsWith('cặp ảnh')?'match':p.label.endsWith('bản đồ độ sâu')?'depth':null;
        if(!key)return;
        if(p.label.startsWith('Đã dùng lại'))sessionStorage[key+'Restored']=p.label;
        else if(!sessionStorage[key+'Stopped'] && p.label.includes(' · 1/')){
          sessionStorage[key+'Stopped']=p.label;
          const stop=[...parent.document.querySelectorAll('.fly-progress button')].find(b=>b.textContent==='Dừng tác vụ');
          stop.click();
        }
      };
      return run(request);
    }});
  }});
});
if (process.env.STAGE_TEST) await page.addInitScript(() => {
  if(window!==top && parent!==top)return;
  if (window === top) return;
  Object.defineProperty(window, 'runFlight', {
    configurable:true,
    set(run) {
      Object.defineProperty(window,'runFlight',{value: async request => {
        const save=request.storage.save;
        const begin=performance.now();
        request.storage.save=async (mark,label)=>{
          const t=performance.now();
          await save(mark,label);
          const calls=JSON.parse(sessionStorage.stages || '[]');
          const step=mark.resources.at(-1);
          calls.push({step:mark.step,seconds:step.seconds,saveMs:Math.round(performance.now()-t),
            elapsedMs:Math.round(performance.now()-begin),reused:mark.resources.filter(r=>r.resumed).length});
          sessionStorage.stages=JSON.stringify(calls);
          const stop=[...parent.document.querySelectorAll('.fly-progress button')].find(b=>b.textContent==='Dừng tác vụ');
          if(!stop) throw Error('No stop control');
          stop.click();
        };
        return run(request);
      }});
    },
  });
});
if (process.env.RESUME_TEST || process.env.CHECK_REUSE || process.env.COUNT_DETECT) await page.addInitScript(() => {
  const send = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function(message, ...args) {
    if (message?.op === 'detect') sessionStorage.detects = String(Number(sessionStorage.detects || 0) + 1);
    return send.call(this, message, ...args);
  };
});
await page.goto(origin+'/app?app=openviet_flycam');
await expect(rail('flycam')).toBeVisible();
console.log('Framework shell loaded');
  const snap = async (n) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(root, n + '.jpg'), quality: 75 });
  };
  await snap('start');
  execFileSync(
    'python',
    [
      '-c',
      [
        'from pathlib import Path',
        'from PIL import Image, TiffImagePlugin',
        'r=TiffImagePlugin.IFDRational',
        'for i,(x,y) in enumerate([(-8,-5),(0,-5),(8,-5),(8,4),(0,4),(-8,4),(-5,0),(5,0)]):',
        ' im=Image.open("images/%d.jpg"%i)',
        ...(process.env.LINE ? [
          ' from PIL import ImageDraw',
          ' f=720/(40+1.3*(i%3))',
          ' ImageDraw.Draw(im).line([(400-x*f,300+(y-v)*f) for v in (-4,10)],fill=(0,255,0),width=7)',
        ] : []),
        ' exif=Image.Exif()',
        ' exif[0x8825]={1:"N",2:(r(10),r(30),r(1000+y*3,100)),3:"E",4:(r(105),r(0),r(1000+x*3,100)),5:0,6:r(900+13*(i%3),10)}',
        ...(process.env.FIXED ? [
          ` xmp=b"http://ns.adobe.com/xap/1.0/"+bytes([0])+b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:drone-dji="http://www.dji.com/drone-dji/1.0/" drone-dji:RtkFlag="50" drone-dji:RtkStdLon="0.02" drone-dji:RtkStdLat="0.02" drone-dji:RtkStdHgt="0.04"/></rdf:RDF></x:xmpmeta>'`,
        ] : []),
        ' im.save("gps%d.jpg"%i,exif=exif,quality=98)',
        ...(process.env.FIXED ? [
          ' path=Path("gps%d.jpg"%i)',
          ' jpeg=path.read_bytes()',
          ' path.write_bytes(jpeg[:2]+bytes([255,225])+(len(xmp)+2).to_bytes(2,"big")+xmp+jpeg[2:])',
        ] : []),
      ].join('\n'),
    ],
    { cwd: src },
  );
  await page
    .getByLabel('Chọn ảnh JPEG')
    .setInputFiles(Array.from({ length: 8 }, (_, i) => join(src, 'gps' + i + '.jpg')));

  await expect(page.locator('.fly-tree')).toContainText('Ảnh (8)', { timeout: 15000 });
  await expect(page.locator('.fly-status')).toHaveAttribute('data-busy', 'false');
  await snap('photos');
  const start=Date.now();
  if (process.env.RESUME_TEST === 'repick') {
    await page.getByRole('toolbar',{name:'Thanh công cụ Flycam'}).getByRole('button',{name:'Xử lý',exact:true}).click();
    await snap('basic');
    await page.getByRole('dialog').getByRole('button',{name:'Bắt đầu',exact:true}).click();
  } else {
    await page.getByRole('menuitem', { name: 'Quy trình', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Căn ảnh…/ }).click();
    if (process.env.UNIT_TEST || process.env.RESUME_TEST || process.env.STAGE_TEST || process.env.PARTIAL_TEST) await page.getByLabel('Chép ảnh vào trình duyệt').check();
    if(process.env.MANUAL || process.env.ROWS || process.env.AI)await page.getByLabel(/Tự tối ưu theo ảnh/).uncheck();
    if(process.env.FIXED) await page.getByLabel(/Yêu cầu RTK/).check();
    if(process.env.ROWS) await page.getByLabel(/Hàng cây ·/).check();
    if(process.env.AI) await page.getByLabel('Ghép điểm WebSfM').selectOption(process.env.AI);
    if(process.env.GSD) await page.getByLabel(/GSD Ortho/).fill(process.env.GSD);
    await snap('config');
    console.log('option',await page.getByLabel('Sản phẩm khi chạy tự động').inputValue());
    await page.getByRole('dialog').getByRole('button', { name: 'Chạy tự động', exact: true }).click();
  }
  const panel=page.getByRole('dialog',{name:'Tiến độ xử lý'});
  await expect(panel).toBeVisible();
  if(process.env.UNIT_TEST){
    for(const [i,name] of checkpoints.entries()){
      await expect(page.locator('.fly-status')).toHaveAttribute('data-busy','false',{timeout:120000});
      const n=await page.evaluate(()=>Number(sessionStorage.interrupts));
      console.log('INTERRUPT',n,name,await page.locator('.fly-status').innerText());
      assert.equal(n,i+1);
      await page.reload();
      await page.getByRole('toolbar',{name:'Thanh công cụ Flycam'}).getByRole('button',{name:'Chạy tiếp'}).click();
      await page.locator('dialog[open]').getByRole('button',{name:'Chạy tiếp'}).click();
      await page.waitForFunction(k=>sessionStorage['restored:'+k]==='yes',name,{timeout:25000});
    }
  }else if(process.env.PARTIAL_TEST){
    for(const key of ['match','depth']){
      await expect(page.locator('.fly-status')).toHaveAttribute('data-busy','false',{timeout:90000});
      const stopped=await page.evaluate(k=>sessionStorage[k+'Stopped'],key);
      console.log('STOP',key,stopped,await page.locator('.fly-status').innerText());
      assert.ok(stopped);
      await page.reload();
      await page.getByRole('toolbar',{name:'Thanh công cụ Flycam'}).getByRole('button',{name:'Chạy tiếp'}).click();
      await page.locator('dialog[open]').getByRole('button',{name:'Chạy tiếp'}).click();
      await page.waitForFunction(k=>!!sessionStorage[k+'Restored'],key,{timeout:15000});
      console.log('RESTORED',key,await page.evaluate(k=>sessionStorage[k+'Restored'],key));
    }
  }else if(process.env.STAGE_TEST){
    for (const [i,step] of steps.entries()){
      await expect(page.locator('.fly-status')).toHaveAttribute('data-busy','false',{timeout:120000});
      const calls=await page.evaluate(()=>JSON.parse(sessionStorage.stages || '[]'));
      console.log('CHECK',step,JSON.stringify(calls.at(-1)),await page.locator('.fly-status').innerText());
      assert.deepEqual(calls.map(x=>x.step),steps.slice(0,i+1));
      assert.equal(calls.at(-1).reused,i);
      await page.reload();
      await page.getByRole('toolbar',{name:'Thanh công cụ Flycam'}).getByRole('button',{name:'Chạy tiếp'}).click();
      await page.locator('dialog[open]').getByRole('button',{name:'Chạy tiếp'}).click();
      await expect(panel).toBeVisible();
    }
  }else{
  await snap('run');
  await expect(panel).toBeVisible();await panel.getByText('Thu gọn').click();await panel.getByText('Mở rộng').click();await expect(panel.getByRole('progressbar')).toBeVisible();console.log('PASS progress, minimize, restore');
  await panel.getByText('Chi tiết tài nguyên').click({timeout:60000});
  await expect(panel.locator('.fly-meter')).toContainText('Worker có việc');
  await expect(panel.locator('.fly-meter')).toContainText('WASM');
  if (process.env.RESUME_TEST) {
    await expect(panel).toContainText(/Ghép điểm|Bình sai|Tính độ sâu/, {timeout:60000});
    await panel.getByText('Dừng tác vụ').click();
    await expect(panel).toHaveCount(0,{timeout:30000});
    const calls = () => page.evaluate(() => Number(sessionStorage.detects || 0));
    assert.equal(await calls(), 8);
    const resume = () => page.getByRole('toolbar',{name:'Thanh công cụ Flycam'}).getByRole('button',{name:'Chạy tiếp'});
    await resume().click();
    await expect(panel).toContainText(/Ghép điểm|Bình sai|Tính độ sâu/, {timeout:60000});
    console.log('detect calls after same-tab resume',await calls());
    assert.equal(await calls(), 8);
    await panel.getByText('Dừng tác vụ').click();
    await expect(panel).toHaveCount(0,{timeout:30000});
    await page.reload();
    await resume().click();
    await page.locator('dialog[open]').getByRole('button',{name:'Chạy tiếp'}).click();
    if (process.env.RESUME_TEST === 'repick') {
      await expect(page.getByRole('button',{name:'Chọn lại thư mục ảnh'})).toBeVisible();
      await page.getByLabel('Thư mục ảnh gốc').setInputFiles(src);
    }
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(/Ghép điểm|Bình sai|Tính độ sâu/, {timeout:60000});
    console.log('detect calls after reload',await calls());
    assert.equal(await calls(), 8);
  }
  }
  await snap('meter');
  await expect(page.locator('.fly-status')).toHaveAttribute('data-busy', 'false', { timeout: 300000 });
  await snap('result');
  console.log('result',(Date.now()-start)/1000,await page.locator('.fly-status').innerText(),(await page.locator('.fly-log li').allTextContents()).slice(-13));
  await expect(panel).toHaveCount(0);console.log('PASS auto-close');
  const btn = (name) => page.getByRole('button', { name, exact: true });
  await btn('Bình đồ').click();
  await expect(btn('WebP + Server')).toBeVisible();
  await snap('quick');

  if (!(await btn("↓ report.json").isVisible())) await btn("Xuất…").click();
  const wait = page.waitForEvent("download");
  await btn("↓ report.json").click();
  const report = JSON.parse(await readFile(await (await wait).path(),"utf8"));
  console.log('STAGES',JSON.stringify(report.stages),JSON.stringify(report.resources));
  if(process.env.COUNT_DETECT || process.env.CHECK_REUSE){
    const calls=await page.evaluate(()=>Number(sessionStorage.detects||0))
    console.log('DETECT_CALLS',calls)
    if(process.env.CHECK_REUSE){
      const {base,rows,main}=report.resources[1].pilotReuse.phases
      assert.equal(calls,8)
      assert.equal(base.computed,6)
      assert.equal(rows.featureHits,6)
      assert.equal(main.featureHits,6)
      assert.equal(main.computed,2)
      assert.equal(main.pairHits,15)
      assert.equal(main.verifyHits,15)
    }
  }
  if(process.env.CHECK_AUTO){
    const d=report.resources[0].decision;
    assert.ok(d.trials.length>=2 && d.trials.every(t=>t.registered>=3));
    assert.equal(report.resources[2].inputs.baIterations,60);
    if(!process.env.GPU)assert.equal(d.hardware,false);
    if(!process.env.GSD)assert.ok(report.config.nativeGsd<0.07);
  }
  if(process.env.AI&&process.env.AI!=='off'){
    assert.equal(report.resources[1].inputs.matcher,'lightglue');
    assert.ok(report.resources[1].lightGlueCalls>0);
  }
  if(process.env.FIXED){
    assert.equal(report.resources[2].gps.qualified,8);
    assert.ok(Number.isFinite(report.resources[2].centreResidualProjectUnits));
  }
  if(process.env.ROWS)assert.equal(report.resources[2].inputs.baIterations,60);
  if(process.env.GSD)assert.equal(report.resources[6].inputs.gsd,Number(process.env.GSD)/100);
  assert.deepEqual(report.resources.map(x=>x.step),steps);
  if(process.env.UNIT_TEST){
    const units=Object.assign({},...report.resources.map(r=>r.units));
    for(const k of ['bundle','fusion','grid','survey','ortho','mesh-input','poisson']){
      assert.ok(units[k].hit>0,k);
      assert.equal(units[k].failed,0,k);
    }
  }
  if(process.env.STAGE_TEST){
    assert.ok(report.resources.every(r=>r.resumed));
    assert.deepEqual(await page.evaluate(async()=>{
      const dirs=[];
      for await(const k of (await navigator.storage.getDirectory()).keys()) if(k.startsWith('flycam-stage-'))dirs.push(k);
      return dirs;
    }),[]);
  }
  assert.ok(report.resources.some(x=>x.wasm>0 && x.workers>0));
  assert.ok(report.resources.every(x=>x.isolated===!process.env.NO_ISOLATION));
  if(process.env.NO_ISOLATION)assert.ok(report.resources.every(x=>!x.rayon));
  if(process.env.GPU) {
    assert.ok(report.resources.some(x=>x.adapter==='software'||x.submits>0));
    assert.ok(report.resources.every(x=>x.adapter!=='software'||x.submits===0));
  }
  if(process.env.CHECK_RAYON)assert.ok(report.resources.some(x=>x.rayon>1));
  console.log("METRICS", report.registered,report.ties,report.error,report.seconds,report.config, Object.keys(report.files));
  assert.equal(report.registered,8);assert.ok(report.files["ortho.tif"] && report.files["dsm.tif"]);
  const pngEvent=page.waitForEvent("download");
  await btn("↓ ortho.png").click();
  const png=await (await pngEvent).path();
  if(process.env.LINE)console.log('LINE',execFileSync('python',['-c',[
    'import numpy as np,sys',
    'from PIL import Image',
    'a=np.asarray(Image.open(sys.argv[1]),dtype=float)',
    'm=(a[:,:,1]-np.maximum(a[:,:,0],a[:,:,2])>130)&(a[:,:,3]>0)',
    'y=np.where((m.sum(1)>=2)&(m.sum(1)<20))[0]',
    'x=np.array([np.median(np.where(m[i])[0]) for i in y])',
    'ok=np.abs(x-np.median(x))<12',
    'x,y=x[ok],y[ok]',
    'assert len(y)>40',
    'r=x-np.polyval(np.polyfit(y,x,1),y)',
    'print(len(y), "samples, RMS px",np.mean(r*r)**0.5,"p95 px",np.percentile(abs(r),95))',
  ].join('\n'),png]).toString());
  console.log('ORTHO',report.files['ortho.png'],report.orthoGrid.width,report.orthoGrid.height);
  execFileSync("python",["-c","from PIL import Image;import sys;im=Image.open(sys.argv[1]);im.load();assert im.mode=='RGBA' and im.getbbox() and im.width==int(sys.argv[2])",png,String(report.orthoGrid.width)]);
console.log('PASS WebP + Server');
assert.deepEqual(errors,[]);
}finally{await browser.close();server.closeAllConnections();server.close()}
