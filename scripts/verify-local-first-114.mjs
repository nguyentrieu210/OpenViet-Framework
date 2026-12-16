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
