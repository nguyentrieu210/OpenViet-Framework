import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {gisFixture} from './gis-fixtures.mjs';

const {chromium, expect} = createRequire(import.meta.url)('@playwright/test');
const servers = [], visits = {erp:0, gis:0, cad:0}, errors = [];
const fixture = gisFixture();
const principal = {user_id:'demo',tenant_id:'00000000-0000-4000-8000-000000000001',roles:['admin']};
const services = [];
const installed = ['accounting','people','expenses','inventory'];
let standalone = false;
const fw = await serve('framework'), erp = await serve('erp'), gis = await serve('gis'), cad = await serve('cad');
const bridge=(await readFile(new URL('../deploy/service-apps/Dockerfile.cad',import.meta.url),'utf8'))
  .replaceAll('\r','').split("/dist/ovf-workspace.js\n")[1].split('\nOVF_BRIDGE')[0];
for(const [app,origin] of [['erp',erp],['gis',gis],['cad',cad]]) {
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
    if (app==='cad') {
      res.setHeader('Content-Type','text/html');
      return res.end('<script>'+bridge+'</script><input aria-label="CAD draft">');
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
      if(app==='erp' && path==='/api/docs/inventory/StockMovement'){
        const filters=JSON.parse(url.searchParams.get('filters')||'[]');
        if(url.searchParams.get('status')!=='submitted' ||
          !['item','warehouse'].every(field=>filters.some(f=>f.field===field && f.op==='eq' && f.value===(field==='item'?'A1':'ĐN'))))
          return json({},400);
        const sample={app:'inventory',doctype:'StockMovement',status:'submitted',id:'stock-one',doc_no:'STK-01',
          data:{item:'A1',warehouse:'ĐN',direction:'Nhập',quantity:'12.34',posting_date:'2026-12-15',reference:'Lô 1'}};
        const items=filters.some(f=>f.field==='direction' && f.value==='Xuất')?[]:[sample];
        return json({items,total:items.length,offset:0,limit:25});
      }
      const data = {
        '/api/auth/me':principal,
        '/api/health':{status:'ok',documents_enabled:true},
        '/api/auth/config':app === 'erp' ? {oidc_pkce_enabled:true,issuer:erp,client_id:'erp',authorize_url:erp+'/authorize',token_url:erp+'/token'} : {},
        '/api/apps':app==='erp'?[{id:'erp_core',label:'ERP',version:1,dependencies:[],doctypes:[
          {name:'Department',label:'Phòng ban',version:1,fields:[],is_child:false,is_submittable:false},
        ]}]:[],
        '/api/erp/apps':installed,
        '/api/erp/modules':{company:'OVF-VN',version:0,pin_version:0,enabled:installed,pins:[]},
        '/api/erp/inventory/balances':{movements:6,rows:[
          {warehouse:'ĐN',item:'A1',quantity:'12.34'},
          {warehouse:'HN',item:'A1',quantity:'-0.02'},
          {warehouse:'HN',item:'B2',quantity:'0'},
          {warehouse:'HN',item:'B3',quantity:'9007199254740993.001'},
          {warehouse:'HN',item:'B4',quantity:'9007199254740993.002'},
        ]},
        '/api/docs/inventory/Item':{items:[{data:{code:'A1',description_vi:'Vật tư A',uom:'kg'}}]},
        '/api/marketplace/service-apps':services,
        '/api/accounting/companies':[{code:'OVF-VN',name:'OVF-VN',parent:null,version:0}],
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
      if(app==='framework' && file==='index.html')
        return res.end(data.toString().replace('<head>', '<head><meta name="openviet-spatial" content="local">'));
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
  const find=er.getByRole('searchbox',{name:'Tìm ứng dụng'});
  await find.fill('phong ban');
  await expect(er.getByRole('region',{name:'Mở nhanh danh mục'}).getByText('Phòng ban')).toBeVisible();
  await find.press('Escape');
  await er.getByRole('link',{name:'Kho',exact:true}).click();
  const stock=er.locator('section.erp-stock');
  const balances=stock.locator('tbody tr');
  await expect(balances).toHaveCount(5);
  await expect(stock).toContainText('Vật tư A');
  await stock.getByRole('button',{name:/Số lượng tồn/}).click();
  await expect(balances.first()).toContainText('-0,02');
  await expect(balances.last()).toContainText('9.007.199.254.740.993,002');
  await stock.getByRole('button',{name:/Tồn âm/}).click();
  await expect(balances).toHaveCount(1);
  await stock.getByRole('button',{name:/Hết hàng/}).click();
  await expect(balances).toHaveCount(1);
  await stock.getByRole('button',{name:/Tất cả/}).click();
  await stock.getByRole('searchbox').fill('dn');
  await expect(balances).toHaveCount(1);
  await stock.getByRole('button',{name:'Thẻ kho A1 tại ĐN'}).click();
  await expect(stock).toContainText('STK-01');
  await stock.getByLabel('Nghiệp vụ').selectOption('Xuất');
  await expect(stock).toContainText('Không có phiếu phù hợp.');
  await stock.getByRole('button',{name:'Tồn kho',exact:true}).click();
  await expect(stock.getByRole('searchbox')).toHaveValue('dn');
  await click('Kế toán & Sổ cái');
  await click('Bút toán nhật ký');
  const newJournal = er.getByRole('button',{name:'+ Tạo mới',exact:true});
  await page.evaluate(()=>document.documentElement.dataset.ovfPalette='iris');
  await expect(er.locator('html')).toHaveAttribute('data-ovf-palette','iris');
  await newJournal.click();
  const draft = er.getByPlaceholder('Diễn giải bút toán...');
  await draft.fill('Bản nháp kế toán');
  const tabs = er.locator('.ovf-surface:visible .dv-tab:visible');
  await expect(tabs).toHaveCount(0);
  await expect(page.locator('#workbench-nav .wb-sidebar-heading')).toContainText('Quản trị doanh nghiệp');
  await draft.press('Escape');
  await click('Hệ thống tài khoản');
  await expect(draft).toBeHidden();
  await click('Bút toán nhật ký');
  await newJournal.click();
  await expect(draft).toHaveValue('Bản nháp kế toán');
  await shot('ERP');
  await click('Mở OpenViet GIS');
  await map.getByRole('button',{name:'Mốc A',exact:true}).click();
  await map.getByRole('button',{name:'Sửa thuộc tính'}).click();
  const field = map.getByLabel(/^Tên/);
  await field.fill('Bản nháp khảo sát');
  await shot('GIS');
  const mode=page.getByRole('group',{name:'Nguồn GIS'});
  const files=mode.getByRole('button',{name:'Tệp',exact:true});
  const projects=mode.getByRole('button',{name:'Dự án',exact:true});
  await expect(projects).toHaveAttribute('aria-pressed','true');
  await files.click();
  await expect(field).toBeHidden();
  const local=page.locator('[data-tool=openviet_gis]');
  await local.locator('input[type=file]').setInputFiles({name:'Thử.csv',mimeType:'text/csv',buffer:Buffer.from('lon,lat,name\n105,10,Mốc')});
  await expect(local.locator('.ld-name')).toContainText('Thử.csv');
  await projects.click();
  await expect(field).toHaveValue('Bản nháp khảo sát');
  await files.click();
  await expect(local.locator('.ld-name')).toContainText('Thử.csv');
  await projects.click();
  await expect(field).toHaveValue('Bản nháp khảo sát');
  console.log('PASS project and file mode retain independent state');

  await expect(page.locator('iframe:visible')).toHaveCount(1);
  await expect(page.locator('iframe')).toHaveCount(2);
  await click('Mở OpenViet CAD');
  const drawing=area('CAD').getByLabel('CAD draft');
  await drawing.fill('Nét trục 1');
  await drawing.press('Control+k');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await click('Mở OpenViet ERP');
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('Bản nháp kế toán');
  await expect(tabs).toHaveCount(0);
  await draft.press('Escape');
  await newJournal.press('Control+k');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await click('Mở OpenViet GIS');
  await expect(field).toHaveValue('Bản nháp khảo sát');
  await expect(map.locator('.ovf-dockview')).toHaveCount(1);
  await click('Mở trang chủ');
  await expect(page.getByRole('region',{name:'Trang chủ Framework'})).toBeVisible();
  await expect(page.locator('iframe:visible')).toHaveCount(0);
  await click('Mở OpenViet ERP');
  await newJournal.click();
  await expect(draft).toHaveValue('Bản nháp kế toán');
  await click('Ứng dụng của tôi');
  await page.locator('[data-ovf-service="openviet_gis"] a').click();
  await expect(field).toHaveValue('Bản nháp khảo sát');
  await click('Mở OpenViet CAD');
  await expect(drawing).toHaveValue('Nét trục 1');
  expect(visits).toEqual({erp:1,gis:1,cad:1});
  expect(errors).toEqual([]);
  console.log('PASS Framework ↔ ERP ↔ GIS ↔ CAD bridge, independent sessions, live tabs, edits, palette, directory, one load each');
  standalone = true;
  for (const [title, origin] of [['ERP',erp], ['GIS',gis], ['CAD',cad]]) {
    await page.goto(fw+'/app');
    await click('Truy cập OpenViệt '+title);
    await expect(page).toHaveURL(origin+'/');
  }
  expect(visits).toEqual({erp:1,gis:1,cad:1});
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
