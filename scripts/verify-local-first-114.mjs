import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'@playwright/test');
const origin=process.env.GIS_FIXTURE_ORIGIN||'http://127.0.0.1:4179';
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox']}:{});
try{
 for(const branch of ['normal','lost','denied','rapid']){
  const ctx=await browser.newContext();
  try{
   const page=await ctx.newPage();
   page.on('pageerror',e=>console.log('pageerror',e.message));
   await page.goto(origin+'/e2e-fixture-114.html');
   await page.waitForFunction(()=>Boolean(window.test),undefined,{timeout:20000});
   const map=page.frameLocator('iframe');
   await map.locator('#title').filter({hasText:'Fixture 114'}).waitFor({state:'attached',timeout:20000});
   await ctx.setOffline(true);
   await map.locator('#search').fill('original');
   const began=performance.now();
   const write=async name=>map.locator('#props').evaluate((e,name)=>{e.value=JSON.stringify({name});e.dispatchEvent(new Event('input',{bubbles:true}));},name);
   if(branch==='rapid'){
    await page.evaluate(()=>window.test.lockSave());
    await write('first-change');
    await page.waitForFunction(()=>window.test.saveWaiting());
    await write('changed-offline');
    assert.equal(await page.getByRole('button',{name:'Về bản đồ dự án'}).isDisabled(),true);
    await page.evaluate(()=>window.test.releaseSave());
   }else await write('changed-offline');
   await map.locator('#status').filter({hasText:'Đã lưu trên máy'}).waitFor({state:'attached',timeout:18000});
   assert.equal(await page.evaluate(()=>window.test.stored()),'changed-offline');
   assert.equal(await page.evaluate(()=>window.test.writes()),0);
   if(branch==='rapid'){
    await page.getByRole('button',{name:'Về bản đồ dự án'}).click();
    await page.getByText('Đã về bản đồ dự án',{exact:true}).waitFor({state:'attached'});
    await page.evaluate(()=>window.test.reopen());
    await map.locator('#title').filter({hasText:'Fixture 114'}).waitFor({state:'attached'});
    await map.locator('#search').fill('changed-offline');
    assert.match(await map.locator('#props').inputValue(),/changed-offline/);
   }
   await page.evaluate((branch)=>{window.test.fail(branch==='lost');window.test.deny(branch==='denied');},branch);
   await ctx.setOffline(false);
   await page.evaluate(()=>window.test.connect(true));
   if(branch==='lost'){
    await page.getByRole('status').filter({hasText:'Mất phản hồi sau ghi'}).waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>window.test.writes()),1);
    await page.locator("button").filter({hasText:"Kiểm tra đồng bộ"}).evaluate(e=>e.click());
   }
   if(branch==='denied'){
    await page.getByRole('status').filter({hasText:'Quyền đã đổi'}).waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>window.test.writes()),0);
    assert.equal(await page.evaluate(()=>window.test.stored()),'changed-offline');
   }else{
    await page.getByText('Đã về bản đồ dự án',{exact:true}).waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>window.test.writes()),1);
    assert.equal(await page.evaluate(()=>window.test.sentName()),'changed-offline');
   }
   console.log('PASS',branch,Math.round(performance.now()-began),'ms incl autosave/bootstrap sync gates');
  } finally {await ctx.close();}
 }
}finally{await browser.close();}

const {mkdtemp,rm}=await import('node:fs/promises');
const {tmpdir}=await import('node:os');
const {join}=await import('node:path');
const profile=await mkdtemp(join(tmpdir(),'ovg-cold-114-'));
const launch=()=>chromium.launchPersistentContext(profile,process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox']}:{});
const ids=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'];
const path=(p)=>'/app/organizations/'+ids[0]+'/projects/'+p+'/map';
let offline;
try{
 offline=await launch();
 let tab=offline.pages()[0]??await offline.newPage();
 await tab.goto(origin+'/e2e-fixture-114.html');
 await tab.waitForFunction(()=>Boolean(window.test)&&Boolean(navigator.serviceWorker.controller));
 await offline.close();
 // Browser emulation alone may not disable fetch calls originating in a service worker.
 if (process.env.GIS_FIXTURE_SERVER_PID) {
  const pid=Number(process.env.GIS_FIXTURE_SERVER_PID);
  assert.ok(Number.isInteger(pid)&&pid>1);
  process.kill(pid,'SIGTERM');
  await new Promise(r=>setTimeout(r,200));
 }
 offline=await launch();
 await offline.setOffline(true);
 tab=offline.pages()[0]??await offline.newPage();
 const open=async (href)=>{
  const response=await tab.goto(origin+href);
  assert.equal(response.status(),200);
  assert.equal(tab.url(),origin+href);
  await tab.locator('#copy option').waitFor({state:'attached'});
 };
 const unlock=async (pass)=>{
  await tab.locator('#pass').fill(pass);
  await tab.getByRole('button',{name:'Mở dự án',exact:true}).click();
 };
 await open(path('10000000-0000-4000-8000-000000000003'));
 await unlock('synthetic-114-only');
 await tab.getByText('Bản tải không thuộc dự án trong liên kết này.',{exact:true}).waitFor({state:'attached'});
 await open(path(ids[1]));
 await unlock('not-the-password');
 await tab.locator('#login').waitFor();
 assert.equal(await tab.locator('#project').isVisible(),false);
 await unlock('synthetic-114-only');
 await tab.locator('#title').filter({hasText:'Fixture 114'}).waitFor({state:'attached'});
 assert.equal(await tab.locator('#project').getAttribute('hidden'),null);
 const dims=await tab.locator('#title').evaluate(e=>({display:getComputedStyle(e).display,inner:e.getBoundingClientRect().width,section:getComputedStyle(e.parentElement).display,body:getComputedStyle(document.body).display}));
 console.log('cold renderer',JSON.stringify(dims));
 await tab.locator('#search').fill('original',{timeout:4000});
 await tab.locator('#props').fill(JSON.stringify({name:'survives-browser-restart'}),{timeout:4000});
 assert.equal(await tab.getByRole('button',{name:'Mở lại GIS trực tuyến'}).isDisabled(),true);
 await tab.getByText('Đã lưu trên máy · chưa đồng bộ',{exact:true}).waitFor({state:'attached',timeout:6000});
 await offline.close();
 offline=await launch();
 await offline.setOffline(true);
 tab=offline.pages()[0]??await offline.newPage();
 await open('/app?app=openviet_gis');
 await unlock('synthetic-114-only');
 await tab.locator('#search').fill('survives-browser-restart');
 assert.match(await tab.locator('#props').inputValue(),/survives-browser-restart/);
 const notGis=await tab.goto(origin+'/app?app=openviet_erp');
 assert.equal(notGis.status(),503);
 assert.equal(await tab.locator('#copy').count(),0);
 console.log('PASS cold offline navigation, two real browser restarts, unlock/scope and durable autosave');
}finally{await offline?.close();await rm(profile,{recursive:true,force:true});}
