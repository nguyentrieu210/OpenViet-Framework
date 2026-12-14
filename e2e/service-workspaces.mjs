import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {gisFixture} from './gis-fixtures.mjs';

const {chromium, expect} = createRequire(import.meta.url)('@playwright/test');
const servers = [], visits = {erp:0, gis:0}, errors = [];
const fixture = gisFixture();
const principal = {user_id:'demo',tenant_id:'00000000-0000-4000-8000-000000000001',roles:['admin']};
const services = [];
let standalone = false;
const fw = await serve('framework'), erp = await serve('erp'), gis = await serve('gis');
for(const [app,origin] of [['erp',erp],['gis',gis]]) {
  services.push({app_id:'openviet_'+app,enabled:true,status:'ready',origin,digest:app});
}

async function serve(app) {
  const dir = new URL('../apps/web/dist'+(app === 'framework' ? '' : '-'+app)+'/',import.meta.url);
  const server = createServer(async (req,res) => {
    const url = new URL(req.url,'http://localhost'), path = url.pathname;
    const json = (body,status=200) => res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body));
    if (path === '/__ovf/parent') return res.end(fw);
    if (path === '/__ovf/workspace') {
      visits[app]++;
      res.setHeader('Content-Security-Policy','frame-ancestors '+fw);
    }
    if (app === 'erp' && path === '/authorize') {
      const redirect = new URL(url.searchParams.get('redirect_uri'));
      redirect.searchParams.set('code','synthetic');
      redirect.searchParams.set('state',url.searchParams.get('state'));
      return res.writeHead(302,{Location:redirect.href}).end();
    }
    if (app === 'erp' && path === '/token') return json({access_token:'erp-only',token_type:'Bearer'});
    if (path.startsWith('/api/')) {
      const token = req.headers.authorization;
      if (token && token !== 'Bearer '+app+'-only') errors.push('wrong audience at '+app+path);
      if (app === 'gis') {
        const reply = fixture.respond(req.url,req.method,req.headers);
        return json(reply.json,reply.status);
      }
      if (path === '/api/events') return res.writeHead(200,{'Content-Type':'text/event-stream'}).end();
      const data = {
        '/api/auth/me':principal,
        '/api/health':{status:'ok',documents_enabled:true},
        '/api/auth/config':app === 'erp' ? {oidc_pkce_enabled:true,issuer:erp,client_id:'erp',authorize_url:erp+'/authorize',token_url:erp+'/token'} : {},
        '/api/erp/apps':['accounting','people','expenses'],
        '/api/marketplace/service-apps':services,
        '/api/accounting/accounts':[],'/api/accounting/journals':[],
      };
      if (path.startsWith('/api/accounting/') && !data[path]) return json({message:'Chưa có dữ liệu báo cáo'},404);
      return json(data[path] ?? []);
    }
    const file = /^\/assets\/[\w.-]+$/.test(path) ? path.slice(1) : 'index.html';
    try {
      const data=await readFile(new URL(file,dir));
      res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8');
      if (standalone && app === 'framework' && file === 'index.html') {
        return res.end(data.toString().replace('<head>', '<head><meta name="openviet-workspaces" content="standalone">'));
      }
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  servers.push(server);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return 'http://127.0.0.1:'+server.address().port;
}
const browser = await chromium.launch();
const page = await browser.newPage({viewport:{width:1536,height:930}});
page.setDefaultTimeout(6000);
page.on('pageerror',e=>errors.push(e.message));
const click = name=>page.getByRole('button',{name,exact:true}).click();
const area = name=>page.frameLocator('iframe[title="OpenViet '+name+'"]');
const er = area('ERP'), map = area('GIS');
const shot = async name => {
  if(process.env.OVF_SWITCH_SHOTS) await page.screenshot({path:process.env.OVF_SWITCH_SHOTS+'/Framework-'+name+'.png'});
};
try {
  await page.addInitScript(origin=>{
    if(location.origin===origin){
      localStorage.setItem('ovf:appearance:v1','light');
      sessionStorage.setItem('ovf:session:token','framework-only');
    }
  },fw);
  await page.goto(fw+'/app');
  await expect(page.getByRole('region',{name:'Trang chủ Framework'})).toBeVisible();
  await expect(page.locator('.dv-tab:visible')).toHaveCount(0);
  await click('Truy cập OpenViệt ERP');
  await expect(page).toHaveURL(fw+'/app?app=openviet_erp');
  await expect(er.locator('.topbar')).toHaveCount(0);
  await er.getByText('Đăng nhập để làm việc với dữ liệu').click();
  await er.getByText('Đăng nhập bằng SSO (OIDC)').click();
  await expect(er.getByText('Đăng nhập để làm việc với dữ liệu')).toHaveCount(0);
  await click('Kế toán & Sổ cái');
  await click('Bút toán nhật ký');
  const draft = er.getByPlaceholder('Diễn giải bút toán...');
  await draft.fill('Bản nháp kế toán');
  const tabs = er.locator('.ovf-surface:visible .dv-tab');
  await expect(tabs).toHaveCount(4);
  const titles = await tabs.allTextContents();
  await shot('ERP');
  await click('Mở OpenViet GIS');
  await map.getByRole('button',{name:'Mốc A',exact:true}).click();
  await map.getByRole('button',{name:'Sửa thuộc tính'}).click();
  const field = map.getByLabel(/^Tên/);
  await field.fill('Bản nháp khảo sát');
  await shot('GIS');
  await expect(page.locator('iframe:visible')).toHaveCount(1);
  await expect(page.locator('iframe')).toHaveCount(2);
  await click('Mở OpenViet ERP');
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('Bản nháp kế toán');
  expect(await tabs.allTextContents()).toEqual(titles);
  await draft.press('Control+k');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await click('Mở OpenViet GIS');
  await expect(field).toHaveValue('Bản nháp khảo sát');
  await expect(map.locator('.ovf-dockview')).toHaveCount(1);
  await click('Mở trang chủ');
  await expect(page.getByRole('region',{name:'Trang chủ Framework'})).toBeVisible();
  await expect(page.locator('iframe:visible')).toHaveCount(0);
  await click('Mở OpenViet ERP');
  await expect(draft).toHaveValue('Bản nháp kế toán');
  await click('Ứng dụng của tôi');
  await page.locator('[data-ovf-service="openviet_gis"] a').click();
  await expect(field).toHaveValue('Bản nháp khảo sát');
  expect(visits).toEqual({erp:1,gis:1});
  expect(errors).toEqual([]);
  console.log('PASS Framework ↔ ERP ↔ GIS, independent sessions, live tabs, edits, palette, directory, one load each');
  standalone = true;
  for (const [title, origin] of [['ERP',erp], ['GIS',gis]]) {
    await page.goto(fw+'/app');
    await click('Truy cập OpenViệt '+title);
    await expect(page).toHaveURL(origin+'/');
  }
  expect(visits).toEqual({erp:1,gis:1});
  expect(errors).toEqual([]);
  console.log('PASS standalone services open directly without a frame');
} catch (e) {
  for(const f of page.frames()) console.error(f.url(),(await f.locator('body').innerText({timeout:1000}).catch(()=>'?')).slice(0,520));
  console.error(errors.slice(0,3));
  throw e;
} finally {
  await browser.close();
  servers.forEach(s=>{s.close();s.closeAllConnections();});
}
