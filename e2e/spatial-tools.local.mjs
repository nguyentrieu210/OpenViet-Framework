// Run against a production bundle and the assembled static file editors, all on loopback.
import {chromium, expect} from '@playwright/test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {checkRenewal} from './renew.local.mjs';
import {fixture} from './spatial-jpeg.mjs';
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
  const local=path.startsWith('/spatial/');
  const file=local?resolve(spatial,path.slice(9)):resolve(dist,/^\/assets\/[\w.-]+$/.test(path)?path.slice(1):'index.html');
  if(local){
    const src=origin+'/spatial/';
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Content-Security-Policy',"sandbox allow-scripts allow-downloads; default-src 'none'; frame-ancestors 'self'; base-uri 'none'; worker-src data: "+src+"cad/; script-src 'unsafe-inline' 'wasm-unsafe-eval' "+src+"; connect-src "+src+"; style-src 'unsafe-inline' "+src+"; img-src data: blob: "+src+"; font-src "+src);
  } else res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  try{
    let body=await readFile(file);
    if(!local && file.endsWith('index.html'))body=body.toString().replace('<head>','<head><meta name="openviet-login" content="inline"><meta name="openviet-erp" content="hosted"><meta name="openviet-spatial" content="local">');
    const mime={'.webp':'image/webp','.js':'text/javascript','.wasm':'application/wasm','.html':'text/html; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2','.ttf':'font/ttf'};
    res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'}).end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1440,height:870}});
page.on('pageerror',e=>{errors.push(e.message);console.log(e.message.slice(0,160))});
page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,180))});
page.setDefaultTimeout(9500);
const rail=id=>page.locator('.ovf-installed [data-application=openviet_'+id+']');
const view=id=>page.locator('[data-tool="openviet_'+id+'"]');
try{
  await page.addInitScript(()=>{if(self===top){localStorage.setItem('ovf:appearance:v1','dark');sessionStorage.setItem('ovf:session:token','framework-only');}});
  await page.goto(origin);
  const shell=await page.locator('.ovf-workbench').elementHandle();
  for(const id of ['gis','flycam','3d','cad','erp'])await expect(rail(id)).toBeVisible();
  // Simulate the desktop overlay rectangle in headless Chromium.
  const bar=page.locator('.topbar').first();
  const rule=await page.evaluateHandle(()=>{
    for(const sheet of document.styleSheets)for(const r of sheet.cssRules){
      if(r instanceof CSSMediaRule && r.conditionText.includes('window-controls-overlay')){
        r.media.mediaText='screen';
        return r;
      }
    }
    throw Error('Missing titlebar rules');
  });
  for(const width of [1440,1024]){
    await page.setViewportSize({width,height:870});
    await page.evaluate(()=>document.documentElement.style.setProperty('--ov-title-right','176px'));
    const fit=await bar.evaluate(el=>{
      const box=s=>el.querySelector(s).getBoundingClientRect();
      const right=box('.topbar-actions'),search=box('.ovf-store-search,.palette-trigger');
      return [right.right<=innerWidth-176,search.right<=right.left+1,getComputedStyle(el).webkitAppRegion,
        getComputedStyle(el.querySelector('button')).webkitAppRegion];
    });
    assert.deepEqual(fit,[true,true,'drag','no-drag']);
  }
  await rule.evaluate(r=>{r.media.mediaText='(display-mode: window-controls-overlay)';document.documentElement.style.removeProperty('--ov-title-right')});
  await page.setViewportSize({width:1440,height:870});
  console.log('Simulated PWA titlebar, button clearance and drag regions passed.');
  await rail('gis').click();
  const dock=page.getByRole('complementary',{name:'Quản lý lớp'});
  await expect(dock.getByText('Thêm lớp dữ liệu')).toBeVisible();
  await expect(page.locator('.ov-gis-overview')).toContainText('Đà Nẵng');
  if(process.env.OVF_LAYER_SHOTS)await page.screenshot({path:process.env.OVF_LAYER_SHOTS+'/gisfull.png'});
  await dock.getByLabel(/Sông và bờ biển/).uncheck();
  await expect(page.locator('.ov-gis-overview')).toHaveCount(0);
  await dock.getByLabel(/Sông và bờ biển/).check();
  if(process.env.OVF_LAYER_SHOTS)await dock.screenshot({path:process.env.OVF_LAYER_SHOTS+'/empty.png'});
  await page.getByRole('button',{name:'Mở trang chủ',exact:true}).click();
  await page.locator('[data-tone=openviet_flycam] .eco-preview').click();
  await page.locator('[data-detail=openviet_flycam] .ovf-action').first().click();
  await expect(page).toHaveURL(origin+'/app?app=openviet_flycam');
  const jpg=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),'base64');
  const gps=Buffer.from(await fixture().arrayBuffer());
  await page.getByLabel('Chọn ảnh JPEG').setInputFiles([{name:'flight.jpg',mimeType:'image/jpeg',buffer:Buffer.concat([gps.subarray(0,-2),jpg.subarray(2)])},{name:'b.jpg',mimeType:'image/jpeg',buffer:jpg}]);
  await expect(page.locator('figcaption')).toContainText('10.5000000');
  await expect(page.locator('.ov-fly-image img')).toBeVisible();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:/Xuất GeoJSON/}).click();
  const points=await readFile(await (await download).path());
  assert.deepEqual(JSON.parse(points).features[0].geometry.coordinates,[105.25,10.5]);
  await page.getByRole('button',{name:'Xem trên GIS'}).click();
  await expect(page.getByTestId('gis-local-feature').first()).toContainText('flight.jpg');
  await view('gis').locator('input[type=file]').setInputFiles({name:'flight.geojson',mimeType:'application/geo+json',buffer:points});
  const panel=page.getByRole('complementary',{name:'Quản lý lớp'});
  const action=name=>panel.getByRole('button',{name,exact:true});
  const first=action('flycam.geojson'),second=action('flight.geojson');
  const divider=page.getByRole('separator',{name:'Chiều rộng quản lý lớp'});
  await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow','316');
  await panel.getByLabel('Lọc lớp theo tên').fill('flight');
  await expect(first).toHaveCount(0);
  await panel.getByLabel('Lọc lớp theo tên').clear();
  await panel.getByLabel('Hiển thị flight.geojson').click({modifiers:['Alt']});
  await expect(panel.getByLabel('Hiển thị flycam.geojson')).not.toBeChecked();
  await expect(panel.getByLabel('Hiển thị flight.geojson')).toBeChecked();
  await action('Hiện tất cả lớp').click();
  await second.click();
  await action('Đưa lớp lên').click();
  await expect(panel.locator('.ld-name').first()).toHaveText('flight.geojson');
  await expect(page.locator('.ovg-map-feature').last()).toHaveAttribute('data-layer-id','2');
  await second.press('F2');
  await expect(panel.getByLabel('Tên lớp',{exact:true})).toHaveValue('flight.geojson');
  await panel.getByLabel('Tên lớp',{exact:true}).press('Escape');
  await first.click({modifiers:['Control']});
  await action('Tạo nhóm từ lớp đã chọn').click();
  await panel.getByLabel('Tên nhóm').fill('Khảo sát');
  await action('Lưu').click();
  await expect(panel.locator('.ld-group .ld-name')).toHaveCount(2);
  await action('Nhóm Khảo sát').click();
  await expect(first).toHaveCount(0);
  await action('Nhóm Khảo sát').click();
  await panel.getByLabel('Hiển thị nhóm Khảo sát').uncheck();
  await expect(page.locator('.ovg-map-feature')).toHaveCount(0);
  await action('Hiện tất cả lớp').click();
  await expect(page.locator('.ovg-map-feature')).toHaveCount(2);
  await panel.getByLabel('Lưới tọa độ').uncheck();
  await expect(page.locator('.ovg-map-grid')).toHaveCount(0);
  await page.locator('.ovg-map-tools').getByRole('button',{name:'Lưới tọa độ'}).click();
  await expect(panel.getByLabel('Lưới tọa độ')).toBeChecked();
  await action('Ẩn quản lý lớp').click();
  await expect(panel).toBeHidden();
  await page.getByRole('button',{name:'Mở quản lý lớp'}).click();
  await expect(panel).toBeVisible();
  await second.click();
  if(process.env.OVF_LAYER_SHOTS)await panel.screenshot({path:process.env.OVF_LAYER_SHOTS+'/layers.png'});
  console.log('Layers, selection, drawing order, groups, filtering and grid passed.');
  await page.getByTestId('gis-local-feature').first().click();
  await expect(page.getByTestId('gis-local-properties')).toContainText('flight.jpg');
  await expect(page.getByTestId('gis-map-canvas')).toBeVisible();
  console.log('JPEG to GeoJSON to GIS passed');
  const tool=name=>view('gis').getByRole('button',{name,exact:true});
  await tool('Bảng thuộc tính').click();
  const table=page.getByRole('region',{name:'Dữ liệu thuộc tính'});
  await table.getByLabel('Tìm thuộc tính').fill('unknown');
  await expect(table.locator('tbody')).not.toContainText('flight.jpg');
  await table.getByLabel('Tìm thuộc tính').fill('flight');
  await expect(table.locator('tbody')).toContainText('flight.jpg');
  const csv=page.waitForEvent('download');
  await table.getByLabel('Xuất CSV').click();
  assert.match(await readFile(await (await csv).path(),'utf8'),/flight.jpg/);
  await table.getByLabel('Đóng bảng thuộc tính').click();
  const canvas=page.getByTestId('gis-map-canvas');
  await tool('Đo khoảng cách').click();
  await canvas.click({position:{x:110,y:132}});
  await canvas.click({position:{x:220,y:232}});
  await expect(page.getByTestId('gis-measurement')).toContainText('≈');
  await tool('Kết thúc').click();
  await tool('Vẽ điểm').click();
  await canvas.click({position:{x:126,y:166}});
  await tool('Áp dụng').click();
  await tool('Hoàn tác').click();
  await tool('Làm lại').click();
  const geo=page.waitForEvent('download');
  await tool('Tải GeoJSON').click();
  assert.equal(JSON.parse(await readFile(await (await geo).path(),'utf8')).features.length,2);
  await tool('Hoàn tác').click();
  await page.getByTestId('gis-local-feature').first().click();
  console.log('Attribute filter, CSV, distance, draw, undo, redo and GeoJSON export passed.');
  for(const id of ['3d','cad']){
    await rail(id).click();
    const f=view(id).locator('iframe');
    await expect(f).toBeVisible({timeout:40000});
    const child=await (await f.elementHandle()).contentFrame();
    await child.locator('canvas').first().waitFor({timeout:30000});
    assert.equal(await child.evaluate(()=>self.origin),'null');
    assert.equal(await child.evaluate(()=>{try{return !!parent.document}catch{return false}}),false);
    await expect(rail(id)).toHaveAttribute('aria-pressed','true');
    console.log(id,'loaded');
  }
  await rail('flycam').click();
  await page.locator('.ov-fly').getByRole('button',{name:'Tệp ứng dụng'}).click();
  await expect(page).toHaveURL(origin+'/cloud');
  await expect(page.locator('.ov-drive nav button[aria-pressed=true]')).toHaveText('Tệp ứng dụng');
  await rail('gis').click();
  await expect(page.getByTestId('gis-local-properties')).toContainText('flight.jpg');
  await page.getByRole('button',{name:'Mở trang chủ',exact:true}).click();
  await page.locator('[data-tone=openviet_flycam] .eco-action').click();
  await expect(page.locator('figcaption')).toContainText('10.5000000');
  assert.equal(await shell.evaluate(e=>e.isConnected),true);
  assert.deepEqual(uploads,[]);
  await checkRenewal(browser,origin,principal,points);
  services=[{app_id:'openviet_gis',status:'stopped',enabled:false,origin:null}];
  await page.goto(origin+'/app?app=openviet_gis');
  await expect(page.getByText('Ứng dụng chưa sẵn sàng cho tổ chức này.')).toBeVisible();
  await expect(rail('gis')).toHaveCount(0);
  await expect(view('gis')).toHaveCount(0);
  await expect(rail('flycam')).toHaveCount(1);
  assert.deepEqual(errors,[]);
  console.log('Shared shell, home, retention, Cloud and disabled service passed.');
} catch(err){
  console.log(page.url(),(await page.locator('body').innerText()).slice(0,500));
  throw err;
} finally {await browser.close();server.closeAllConnections();server.close();}
