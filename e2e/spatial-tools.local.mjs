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
  } else res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://mt0.google.com; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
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
  await dock.getByLabel('Bản đồ nền 2D').selectOption('off');
  await expect(page.locator('.ov-gis-overview')).toHaveCount(0);
  await dock.getByLabel('Bản đồ nền 2D').selectOption('local');
  const button=name=>view('gis').getByRole('button',{name,exact:true});
  const planar=page.getByTestId('gis-map-canvas');
  const angle=view('gis').getByLabel('Góc xoay bản đồ');
  const frame=await planar.boundingBox();
  const drag=async(x,y,dx,dy,key)=>{
    await page.mouse.move(x,y);
    await page.mouse.down({button:key});
    await page.mouse.move(x+dx,y+dy,{steps:6});
    await page.mouse.up({button:key});
  };
  await drag(frame.x+230,frame.y+234,100,8,'right');
  await expect(planar).toHaveAttribute('data-bearing','45');
  await planar.press(']');
  await expect(angle).toHaveValue('60');
  await angle.fill('90');
  await angle.press('Enter');
  await expect(planar).toHaveAttribute('data-bearing','90');
  if(process.env.OVF_LAYER_SHOTS)await page.screenshot({path:process.env.OVF_LAYER_SHOTS+'/rotate.png'});
  await button('Địa cầu').click();
  const globe=page.getByTestId('gis-globe-canvas');
  await expect(globe).toBeVisible();
  await expect(globe).toHaveAttribute('data-lon',/\d/);
  const longitude=await globe.getAttribute('data-lon');
  await expect.poll(()=>globe.getAttribute('data-lon')).not.toBe(longitude);
  await button('Dừng xoay').click();
  await expect(view('gis').locator('.ov-globe')).toHaveAttribute('data-spinning','false');
  if(process.env.OVF_LAYER_SHOTS)await page.screenshot({path:process.env.OVF_LAYER_SHOTS+'/globe.png'});
  const fixed=await globe.getAttribute('data-lon');
  await drag(frame.x+frame.width/2,frame.y+frame.height/2,135,-58,'left');
  await expect.poll(()=>globe.getAttribute('data-lon')).not.toBe(fixed);
  await button('Phóng to địa cầu').click();
  await expect.poll(async()=>Number(await globe.getAttribute('data-zoom'))).toBeGreaterThan(1);
  await button('Về Việt Nam').click();
  await expect(globe).toHaveAttribute('data-lon','107.0000');
  await button('Tiếp tục xoay').click();
  await expect(view('gis').locator('.ov-globe')).toHaveAttribute('data-spinning','true');
  await button('Bản đồ 2D').click();
  await expect(planar).toHaveAttribute('data-bearing','90');
  await button('Đặt hướng Bắc').click();
  await expect(planar).toHaveAttribute('data-bearing','0');
  console.log('Rotation, keyboard, heading, globe spin, pause, drag, zoom and retained 2D view passed.');
  if(process.env.OVF_LAYER_SHOTS)await dock.screenshot({path:process.env.OVF_LAYER_SHOTS+'/empty.png'});
  const tiles=page.getByTestId('gis-google-tiles');
  let broken=false;
  const image=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),'base64');
  await page.route('https://mt0.google.com/**',route=>broken?route.fulfill({status:404}):route.fulfill({body:image,contentType:'image/jpeg'}));
  for (const [source,code] of [['google-hybrid','y'],['google-satellite','s']]){
    await dock.getByLabel('Bản đồ nền 2D').selectOption(source);
    await expect(tiles.locator('image[data-loaded]').first()).toHaveAttribute('href',new RegExp('/vt/lyrs='+code));
  }
  broken=true;
  await dock.getByLabel('Bản đồ nền 2D').selectOption('off');
  await page.unroute('https://mt0.google.com/**');
  await page.route('https://mt0.google.com/**',route=>route.fulfill({status:503}));
  await dock.getByLabel('Bản đồ nền 2D').selectOption('google-hybrid');
  await expect(dock.getByLabel('Bản đồ nền 2D')).toHaveValue('local');
  console.log('Both Google layers, tile loading and fallback passed with fake tiles.');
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
  const initialWidth=(await panel.boundingBox()).width;
  const rect=await panel.boundingBox();
  await drag(rect.x+rect.width,rect.y+220,36,0,'left');
  await expect.poll(async()=>(await panel.boundingBox()).width).toBeGreaterThan(initialWidth+10);
  await panel.getByLabel('Lọc lớp theo tên').fill('flight');
  await expect(first).toHaveCount(0);
  await panel.getByLabel('Lọc lớp theo tên').clear();
  await panel.getByLabel('Hiển thị flight.geojson',{exact:true}).click({modifiers:['Alt']});
  await expect(panel.getByLabel('Hiển thị flycam.geojson',{exact:true})).not.toBeChecked();
  await expect(panel.getByLabel('Hiển thị flight.geojson',{exact:true})).toBeChecked();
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
  await action('Kiểu hiển thị flight.geojson').click();
  const style=panel.getByRole('dialog');
  const field=Object.entries(JSON.parse(points).features[0].properties).find(([,v])=>v==='flight.jpg')[0];
  await style.getByLabel('Trường nhãn').selectOption(field);
  await style.getByLabel('Bán kính điểm').press('End');
  await expect(page.locator('.ovg-labels')).toContainText('flight.jpg');
  await style.getByLabel('Đóng kiểu hiển thị').click();
  await tool('Địa cầu').click();
  await expect(globe).toBeVisible();
  await page.getByTestId('gis-local-feature').first().click();
  await expect(globe).toHaveAttribute('data-lon','105.2500');
  await expect(globe).toHaveAttribute('data-lat','10.5000');
  await tool('Bản đồ 2D').click();
  await tool('Bảng thuộc tính').click();
  const table=page.getByRole('region',{name:'Dữ liệu thuộc tính'});
  await table.getByLabel('Tìm thuộc tính').fill('unknown');
  await expect(table.locator('tbody')).not.toContainText('flight.jpg');
  await table.getByLabel('Tìm thuộc tính').fill('flight');
  await expect(table.locator('tbody')).toContainText('flight.jpg');
  const csv=page.waitForEvent('download');
  await table.getByLabel('Xuất CSV').click();
  assert.match(await readFile(await (await csv).path(),'utf8'),/flight.jpg/);
  await table.getByLabel('Tìm thuộc tính').clear();
  await table.locator('td[data-editable=true]').filter({hasText:'flight.jpg'}).first().dblclick();
  await table.getByLabel('Giá trị thuộc tính').fill('edited.jpg');
  await table.getByLabel('Giá trị thuộc tính').press('Enter');
  await expect(page.locator('.ovg-labels')).toContainText('edited.jpg');
  await tool('Hoàn tác').click();
  await expect(page.locator('.ovg-labels')).toContainText('flight.jpg');
  await tool('Làm lại').click();
  await expect(table.locator('tbody')).toContainText('edited.jpg');
  await tool('Hoàn tác').click();
  console.log('Field labels, style panel, globe focus, editing attributes and history passed.');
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
  await rail('gis').click();
  await tool('Công cụ và plugin').click();
  await tool('Chất lượng lớp').click();
  await expect(page.getByTestId('gis-quality')).toBeVisible();
  await tool('Công cụ và plugin').click();
  await page.getByRole('switch',{name:'Bật plugin Kiểm tra dữ liệu'}).uncheck();
  await expect(tool('Chất lượng lớp')).toHaveCount(0);
  await page.getByRole('switch',{name:'Bật plugin Kiểm tra dữ liệu'}).check();
  await tool('Vùng đệm').click();
  const proc=page.getByRole('dialog',{name:'Xử lý vector'});
  await proc.getByLabel('Tên lớp kết quả').fill('Vùng khảo sát');
  await proc.getByRole('button',{name:'Tạo lớp'}).click();
  await expect(action('Vùng khảo sát')).toBeVisible();
  await action('Thông tin lớp').click();
  await expect(page.getByTestId('gis-layer-info')).toContainText('Vùng khảo sát');
  await angle.fill('32.5');await angle.press('Enter');
  if(process.env.OVF_LAYER_SHOTS)await page.screenshot({path:process.env.OVF_LAYER_SHOTS+'/gis-info.png'});
  const exportFile=page.waitForEvent('download');
  await tool('Xuất dự án').click();
  const project=JSON.parse(await readFile(await (await exportFile).path(),'utf8'));
  assert.equal(project.camera.bearing,32.5);
  assert.equal(project.layers.length,3);
  assert.equal(project.layers[0].data.features[0].geometry.type,'Polygon');
  let stored=null,withoutReceipt=true;
  await page.route('**/api/cloud/drive**',async route=>{
    const req=route.request();
    if(req.method()==='POST'){
      if(withoutReceipt)return route.fulfill({status:200,body:'ok'});
      stored=req.postDataBuffer();
      return route.fulfill({status:201});
    }
    if(req.url().endsWith('/download'))return route.fulfill({body:stored,contentType:'application/json'});
    const item=stored?[{id:'1',owned:true,name:'Project.ovgis',size:stored.length,modified:'2026-01-01'}]:[];
    return route.fulfill({json:{items:item,max_bytes:5242880,quota:262144000}});
  });
  await page.keyboard.press('Control+s');
  await page.getByLabel('Tên dự án Cloud').fill('Project');
  await tool('Lưu bản mới').click();
  await expect(page.getByText(/Chưa nhận được xác nhận lưu/)).toBeVisible();
  await expect(tool('Dự án Cloud')).toContainText('Chưa lưu lên Cloud');
  withoutReceipt=false;
  await tool('Lưu bản mới').click();
  await expect(tool('Dự án Cloud')).toContainText('Đã lưu trên Cloud');
  assert.deepEqual(JSON.parse(stored.toString()),project);
  await button('Đặt hướng Bắc').click();
  await expect(tool('Dự án Cloud')).toContainText('Chưa lưu lên Cloud');
  page.once('dialog',d=>d.accept());
  await tool('Mở Project.ovgis').click();
  await expect(angle).toHaveValue('32.5');
  await expect(panel.locator('.ld-name')).toHaveCount(3);
  await expect(tool('Dự án Cloud')).toContainText('Đã lưu trên Cloud');
  await page.unroute('**/api/cloud/drive**');
  console.log('Plugins, buffer, inspection, project export and synthetic Cloud save/restore passed.');
  await view('gis').locator('input[type=file]').setInputFiles([
    ['Khảo sát.csv','Kinh độ,Vĩ độ,Tên\n105.25,10.5,Cổng'],
    ['Ranh.kml','<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>K</name><Point><coordinates>105.25,10.5</coordinates></Point></Placemark></Document></kml>'],
    ['GPS.gpx','<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="10.5" lon="105.25"><name>GPS</name></wpt></gpx>']
  ].map(([name,text])=>({name,mimeType:'application/octet-stream',buffer:Buffer.from(text)})));
  await expect(panel.locator('.ld-name')).toHaveCount(6);
  await expect(tool('Dự án Cloud')).toContainText('Chưa lưu lên Cloud');
  await view('gis').locator('input[type=file]').setInputFiles({name:'invalid.ovgis',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...project,version:99}))});
  await expect(view('gis').getByRole('alert').filter({hasText:'khác phiên bản'})).toBeVisible();
  await expect(panel.locator('.ld-name')).toHaveCount(6);
  console.log('CSV, KML, GPX and invalid project recovery passed.');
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
  if(process.env.OVF_LAYER_SHOTS)await page.screenshot({path:process.env.OVF_LAYER_SHOTS+'/failed.png'});
  console.log(page.url(),(await page.locator('body').innerText()).slice(0,500));
  throw err;
} finally {await browser.close();server.closeAllConnections();server.close();}
