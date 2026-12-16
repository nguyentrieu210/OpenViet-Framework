import {chromium,expect} from '@playwright/test';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {gisFixture} from '../gis-fixtures.mjs';

export async function session(t,{expectedWrites=0,sandbox=false,imagePolicy=false,twoDisplays=false,deviceScaleFactor}={}){
  const dist=resolve(process.env.OVF_GIS_DIST || '../maphost');
  const html=await readFile(resolve(dist,'index.html'),'utf8');
  const browser=await chromium.launch({args:['--enable-unsafe-swiftshader',...(twoDisplays?['--screen-info={1920x1080}{1600x900}']:[])]});
  t.after(()=>browser.close());
  let page=await browser.newPage({deviceScaleFactor,viewport:twoDisplays?null:{width:1440,height:900},serviceWorkers:sandbox?'allow':'block'});
  if(twoDisplays){
    // Test host only. A script-opened window can move without moving unrelated tabs.
    const opened=page.waitForEvent('popup',{timeout:6000});
    await page.evaluate(()=>{window.open('about:blank','_blank','popup,width=1280,height=800')});
    page=await opened;
  }
  page.setDefaultTimeout(6000);
  const errors=[],searches=[],service=gisFixture();
  const user={user_id:'example',roles:['admin'],tenant_id:service.projects[0].organization_id};
  const image=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),'base64');
  page.on('pageerror',e=>errors.push(e.message));
  const host='http://127.0.0.1:17125';
  await page.addInitScript(()=>{if(self===top)sessionStorage.setItem('ovf:session:token','test-session')});
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(url.hostname==='mt0.google.com')return route.fulfill({body:image,contentType:'image/jpeg'});
    if(url.origin!==host)return route.abort();
    if(path==='/app'||path.startsWith('/app/organizations/'))return route.fulfill({headers:imagePolicy?{'Content-Security-Policy':"connect-src 'self'; img-src 'self' data: blob: https://mt0.google.com"}:{},contentType:'text/html',body:html.replace('<head>','<head><meta name="openviet-login" content="inline"><meta name="openviet-spatial" content="local"><meta name="openviet-gis" content="'+user.tenant_id+'">')});
    if(/^\/assets\/[\w.-]+$/.test(path))return route.fulfill({path:resolve(dist,path.slice(1))});
    if(path==='/gis/api/v1/session/start')return route.fulfill({json:{...user,organization_id:user.tenant_id,setup:false}});
    if(path.startsWith('/gis/api/v1/'))return route.fulfill(service.respond(req.url().replace('/gis/api/','/api/'),req.method(),req.headers(),req.postDataJSON()));
    if(path==='/api/search')searches.push(url.search);
    if(path==='/api/events')return route.fulfill({contentType:'text/event-stream',body:''});
    return route.fulfill({json:({'/api/auth/me':user,'/api/health':{status:'ok',documents_enabled:true},'/api/auth/config':{},'/api/search':{items:[],complete:true}})[path]??[]});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  async function open(){
    await page.goto(host+'/app?app=openviet_gis');
    const welcome=page.locator('.ovg-welcome button').filter({hasText:service.projects[0].name});
    await expect(welcome.or(page.locator('.gis-layer').first()).first()).toBeVisible();
    if(await welcome.isVisible())await welcome.click();
    await expect(page.locator('.gis-layer')).toHaveCount(2);
    await expect(button('Lưới tọa độ')).toBeVisible();
  }
  const input=page.locator('dialog[open] .command-search-wrap input');
  async function find(q){
    if(!await input.isVisible())await page.keyboard.press('Control+k');
    await input.fill(q);
    return page.locator('dialog[open] [role=option]');
  }
  await open();
  t.after(()=>{assert.deepEqual(errors,[]);assert.deepEqual(searches,[]);assert.equal(service.writes.length,expectedWrites,'unexpected number of GIS writes')});
  return {page,button,find,open,service,input};
}
