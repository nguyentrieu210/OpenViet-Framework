import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Browser protocol fixture only. Server/RS256/PG tests cover real authorization.
const EXPIRY = () => new Date(Date.now() + 900_000).toISOString();
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const TENANT_C = '33333333-3333-4333-8333-333333333333';
const SOURCE_TOKEN = () => [
  Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: 'organization-browser-user', exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url'),
  'protocol-fixture-signature',
].join('.');
function org(tenant_id, name, status = 'active', user_type = 'system') {
  return { tenant_id, name, user_id: 'identity:browser-user', status, roles: user_type === 'website' ? ['viewer'] : ['admin'], user_type, can_access_workbench: user_type === 'system' };
}
function principal(organization) {
  return { tenant_id: organization.tenant_id, user_id: organization.user_id, roles: organization.roles, capability_roles: organization.roles, user_type: organization.user_type, can_access_workbench: organization.can_access_workbench };
}
async function fixture(page, options = {}) {
  const source = SOURCE_TOKEN();
  const state = {
    organizations: options.pending ? [] : [org(TENANT_A, 'Tổ chức Alpha'), org(TENANT_B, 'Tổ chức Beta'), org(TENANT_C, 'Tổ chức đã ngừng', 'revoked')],
    avatar: {revision:0, jpeg:null},
    account_name: null,
    requests: [], creates: [], sessions: new Map(), source, failedOnce: false, currentSessionRevoked: Boolean(options.revokedSession),
  };
  const rejectedSession = 'ovf_session_' + 'f'.repeat(64);
  await page.addInitScript(({ token, sourceToken, expiresAt }) => {
    if (!localStorage.getItem('ovf:appearance:v1')) localStorage.setItem('ovf:appearance:v1','light');
    sessionStorage.setItem('ovf:session:token', token);
    sessionStorage.setItem('ovf:session:metadata', JSON.stringify({ apiBase: '', sourceToken, expiresAt }));
  }, { token: options.revokedSession || options.initialSession ? rejectedSession : source, sourceToken: options.revokedSession || options.initialSession ? source : undefined, expiresAt: Date.now() + 1800_000 });
  if (options.initialSession) state.sessions.set(rejectedSession, state.organizations[0]);
  let sequence = 0;
  const issue = organization => {
    const token = 'ovf_session_' + (++sequence).toString(16).padStart(64, '0');
    state.sessions.set(token, organization);
    return { token, expires_at: EXPIRY(), organization, principal: principal(organization) };
  };
  await page.route('**/api/**', async route => {
    if (new URL(route.request().url()).pathname === '/api/marketplace/service-apps') return route.fulfill({json: []});
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const authorization = request.headers().authorization || '';
    state.requests.push({ path, method, authorization, url: request.url() });
    const token = authorization.replace(/^Bearer /, '');
    const reply = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: status === 204 ? '' : JSON.stringify(body) });
    if (path === '/api/marketplace/status') return reply({installed:[], entitlements:[], billing_configured:false});
    if (path === '/api/health') return reply({ status: 'ok', documents_enabled: true, auth_mode: 'oidc_jwks', storage_backend: 'fixture', platform: 'Test', apps: 0, doctypes: 0 });
    if (path === '/api/auth/config') return reply({ auth_mode: 'oidc_jwks', oidc_pkce_enabled: true, organizations_enabled: true, issuer: 'https://identity.test', client_id: 'ovf-web', authorize_url: 'https://identity.test/authorize', token_url: 'https://identity.test/token', scopes: 'openid profile email', provider_name: 'Test Identity', allow_developer_login: false });
    if (path === '/api/auth/me') {
      if (state.currentSessionRevoked && token === rejectedSession) return reply({ error: 'unauthorized' }, 401);
      if (state.sessions.has(token)) return reply(principal(state.sessions.get(token)));
      if (token === source && options.currentTenantDenied) return reply({ error: 'forbidden' }, 403);
      if (token === source && !options.pending) return reply(principal(state.organizations[0]));
      return reply({ error: 'identity_access_pending' }, 403);
    }
    if (path === '/api/identity/name' && method === 'POST') {
      const input = request.postDataJSON();
      if (token !== source) return reply({},401);
      expect(Object.keys(input).sort()).toEqual(['display_name','revision']);
      if (input.revision !== (state.account_name?.revision ?? 0)) return reply({},409);
      state.account_name = {revision:input.revision+1,display_name:input.display_name};
      return reply(state.account_name);
    }
    if (path === '/api/identity/avatar' && method === 'POST') {
      if (token !== source) return reply({},401);
      expect(request.headers()['content-type']).toBe('image/jpeg');
      expect(new URL(request.url()).searchParams.get('revision')).toBe(String(state.avatar.revision));
      state.avatar = {revision:state.avatar.revision+1,jpeg:request.postDataBuffer().toString('base64')};
      return reply(state.avatar);
    }
    if (path === '/api/identity/avatar' && method === 'PUT') {
      const input = request.postDataJSON();
      if (token !== source) return reply({},401);
      if (input.revision !== state.avatar.revision) return reply({},409);
      state.avatar = {revision:input.revision+1,jpeg: input.action === 'remove' ? null : input.jpeg};
      return reply(state.avatar);
    }
    if (path === '/api/identity') {
      if (options.revokedSession && (token !== source || options.invalidSource)) return reply({ error: 'unauthorized' }, 401);
      return reply({ account_name:state.account_name, avatar:state.avatar, issuer: 'https://identity.test', subject: 'organization-browser-user', email: 'member@example.test', email_verified: true, display_name: state.initialName || 'Người dùng thử', expires_at: EXPIRY(), organizations: state.organizations });
    }
    if (path === '/api/organizations' && method === 'POST') {
      const body = request.postDataJSON(); state.creates.push(body);
      if (options.failFirstCreate && !state.failedOnce) { state.failedOnce = true; return reply({ message: 'Kết nối tạm thời gián đoạn.' }, 503); }
      const created = org(TENANT_A, body.name); state.organizations = [created];
      return reply(issue(created), 201);
    }
    if (/^\/api\/organizations\/[^/]+\/session$/.test(path)) {
      const selected = state.organizations.find(value => value.tenant_id === path.split('/')[3]);
      if (!selected || selected.status !== 'active' || token !== source) return reply({ error: 'forbidden' }, 403);
      return reply(issue(selected));
    }
    if (path === '/api/auth/session/logout') { state.sessions.delete(token); return reply(null, 204); }
    if (path === '/api/invitations/accept') {
      state.accepted = request.postDataJSON();
      const joined = org(TENANT_B, 'Cổng khách hàng Beta', 'active', 'website');
      state.organizations.push(joined); return reply(issue(joined));
    }
    if (path === '/api/organization/members') return reply([{ ...principal(state.organizations[0] || org(TENANT_A, 'Alpha')), display_name: 'Người dùng thử', email: 'member@example.test', status: 'active' }]);
    if (path === '/api/admin/roles' || path === '/api/organization/invitations' || path === '/api/apps' || path.startsWith('/api/member-content/') || path === '/api/notifications') return reply([]);
    return reply([]);
  });
  return state;
}

async function demoOverview(page, viewer = false, customize) {
  const state = await fixture(page);
  if (viewer) state.organizations[0].roles = ['viewer'];
  const manifest = JSON.parse(readFileSync(new URL('../examples/demo-app/app.json', import.meta.url), 'utf8'));
  customize?.(manifest.doctypes.find(doc=>doc.name==='Task'));
  const docs = manifest.doctypes.map(doc => ({...doc, app:manifest.id}));
  const reply = json => route => route.fulfill({json});
  await page.route('**/api/apps', reply([manifest]));
  await page.route('**/api/doctypes', reply(docs));
  await page.route('**/api/events', route => route.fulfill({status:204}));
  await page.route('**/api/form-layouts/**', reply({fields:{}}));
  for (const doc of docs) {
    await page.route('**/api/doctypes/demo/'+doc.name, reply(doc));
    await page.route('**/api/docs/demo/'+doc.name+'**', reply({items:[],total:0,offset:0,limit:20}));
  }
  const task = {id:'1',document_id:TENANT_C,app:'demo',doctype:'Task',body:'Rà soát kế hoạch tháng 12',
    status:'draft',doc_no:'TASK-0012',due_date:'2026-12-18',created_at:'2026-12-12T00:00:00Z'};
  await page.route('**/api/work-queue?sent=false',reply([task,
    {...task,id:'2',app:'elsewhere',body:'Việc khác ứng dụng'},
    {...task,id:'3',status:'submitted',body:'Tổng hợp báo cáo'},
    {...task,id:'4',document_id:TENANT_B,doctype:'ApprovalRequest',body:'Đề xuất mua thiết bị',doc_no:'REQ-0017',due_date:null},
  ]));
  await page.route('**/api/docs/demo/Task/'+TENANT_C,reply({...task,id:TENANT_C,version:1,data:{subject:task.body}}));
  await page.goto('/app?app=demo');
  return page.getByRole('region',{name:'Không gian nghiệp vụ'});
}

async function demoTasks(page,viewer=false,customize){
 const home=await demoOverview(page,viewer,customize);
 const rows=['Khảo sát hiện trạng vườn cây','Tổng hợp báo cáo tuần','Rà soát bản đồ địa chính','Xác nhận lịch họp đội kỹ thuật','Đối chiếu số liệu tháng 12','Chuẩn bị hồ sơ nghiệm thu'].map((subject,i)=>({
 id:'77777777-1111-4444-8888-00000000000'+i,doc_no:'TASK-00'+(19-i),app:'demo',doctype:'Task',status:i===2?'submitted':'draft',version:1,data:{subject,status:i===1?'done':'in_progress',priority:3,due_date:'2026-12-18',notes:'Kiểm tra hồ sơ trước khi gửi.'},created_at:'2026-12-12T00:00:00Z',updated_at:'2026-12-13T04:30:00Z'}));
 await page.route('**/api/docs/demo/Task**',r=>{
   const u=new URL(r.request().url());
   if(u.pathname.endsWith('/export/page'))return r.fulfill({json:rows.filter(row=>r.request().postDataJSON().includes(row.id))});
   if(r.request().method()==='PATCH'){
     const row=rows.find(item=>u.pathname.endsWith('/'+item.id));
     const patch=r.request().postDataJSON();
     if(!row||row.version!==patch.expected_version)return r.fulfill({status:409,json:{}});
     row.data={...row.data,...patch.data};
     row.version++;
     return r.fulfill({json:row});
   }
   if(r.request().method()==='POST')return r.fulfill({json:{...rows[0],data:r.request().postDataJSON().data,version:2}});
   if(u.pathname.endsWith('/Task')){
    const items=rows.filter(x=>(!u.searchParams.get('q')||x.data.subject.includes(u.searchParams.get('q'))));
    return r.fulfill({json:{items,total:items.length,limit:25,offset:0}});
   }
   return r.fulfill({json:rows.find(x=>u.pathname.endsWith(x.id))??[]});
 });
 return home;
}

test('Metadata inputs search long lists and save option keys, dates, times and link references',async({page})=>{
  const home=await demoTasks(page,false,doc=>doc.fields.push(
    {name:'district',field_type:'select',label:'Khu vực',options:['north','south','east','west','a','b','c','d','high']},
    {name:'start_time',field_type:'time',label:'Giờ bắt đầu'},
    {name:'meeting',field_type:'datetime',label:'Thời điểm họp'}));
  const calls=[];
  page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/api/docs/demo/Task'))calls.push(r.postDataJSON());});
  await page.route('**/api/docs/demo/Category/lookup**',r=>r.fulfill({json:[{value:'FOR',id:TENANT_C,label:'Lâm nghiệp'}]}));
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  await page.getByRole('button',{name:'+ Tạo mới',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Tạo Công việc'});
  await dialog.locator('[name=subject]').fill('Kiểm thử lựa chọn');
  const district=dialog.getByRole('combobox',{name:'Khu vực'});
  await district.fill('Cao');
  await district.press('Enter');
  await expect(district).toHaveValue('Cao');
  await district.click();
  await district.fill('north');
  await district.press('Escape');
  await expect(district).toHaveValue('Cao');
  await dialog.locator('[name=due_date]').fill('2026-12-18');
  await dialog.locator('[name=start_time]').fill('09:10:31');
  await dialog.locator('[name=meeting]').fill('2026-12-18T09:10:31');
  const link=dialog.locator('.link-control-row input').first();
  await link.fill('Lam');
  await dialog.getByRole('option',{name:/Lâm nghiệp/}).click();
  await expect(link).toHaveValue('Lâm nghiệp');
  const key=await link.getAttribute('name');
  await dialog.getByRole('button',{name:'Lưu bản nháp'}).click();
  await expect(dialog).toHaveCount(0);
  const instant=await page.evaluate(()=>new Date('2026-12-18T09:10:31').toISOString());
  expect(calls[0].data).toMatchObject({[key]:'FOR',district:'high',due_date:'2026-12-18',start_time:'09:10:31',meeting:instant});
});

test('Automatic views follow metadata, share filters and open details on the right',async({page})=>{
  const home=await demoTasks(page);
  const patches=[];
  page.on('request',r=>{if(r.method()==='PATCH')patches.push(r.postDataJSON());});
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const picker=page.getByLabel('Kiểu hiển thị',{exact:true});
  await expect(picker.locator('option')).toHaveText(['Danh sách','Kanban','Lịch']);
  await picker.selectOption({label:'Kanban'});
  const card=page.locator('.wb-kanban article').filter({hasText:'Khảo sát hiện trạng'});
  await expect(page.getByLabel('Chuyển cột Rà soát bản đồ địa chính')).toBeDisabled();
  await expect(card.locator('select')).toHaveValue('in_progress');
  await card.locator('select').selectOption('done');
  await expect(page.locator('.wb-kanban-column[aria-label="Cột Hoàn thành"]')).toContainText('Khảo sát hiện trạng');
  expect(patches).toEqual([{expected_version:1,data:{status:'done'}}]);
  await card.getByRole('button').click();
  const editor=page.locator('input[name=subject]:visible');
  await expect(editor).toHaveValue('Khảo sát hiện trạng vườn cây');
  await expect.poll(async()=> (await editor.boundingBox()).x).toBeGreaterThan((await picker.boundingBox()).x+250);
  const search=page.getByLabel('Tìm tất cả bản ghi');
  await search.fill('Khảo sát');
  await search.press('Enter');
  await expect(page.locator('.wb-kanban article')).toHaveCount(1);
  await picker.selectOption({label:'Lịch'});
  await page.getByLabel('Tháng hiển thị').fill('2026-12');
  await expect(page.locator('.wb-calendar-day[aria-label="2026-12-18"] button')).toHaveText('Khảo sát hiện trạng vườn cây');
  await picker.selectOption({label:'Danh sách'});
  await expect(page.locator('.wb-data-grid tbody tr')).toHaveCount(1);
  await expect(page.locator('.wb-data-grid tbody')).toContainText('Hoàn thành');
});

test('Automatic gallery uses only authenticated attachments and keeps viewer cards locked',async({page})=>{
  const id='c0000000-1111-4444-8888-000000000001';
  const home=await demoTasks(page,true,doc=>doc.fields.push({name:'photo',label:'Ảnh',field_type:'image'}));
  let loaded=false;
  await page.route('**/api/attachments/**/download',route=>{
    expect(new URL(route.request().url()).pathname).toBe('/api/attachments/'+id+'/download');
    expect(route.request().headers().authorization).toMatch(/^Bearer .+/);
    loaded=true;
    return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});
  });
  await page.route('**/api/docs/demo/Task?**',route=>{
    const items=[id,'https://invalid.test/foreign.png',null].map((photo,i)=>({id:'task'+i,app:'demo',doctype:'Task',status:'draft',version:1,data:{subject:'Ảnh '+i,status:'open',photo}}));
    return route.fulfill({json:{items,total:3}});
  });
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const picker=page.getByLabel('Kiểu hiển thị',{exact:true});
  await picker.selectOption({label:'Kanban'});
  await expect(page.locator('.wb-kanban article select:enabled')).toHaveCount(0);
  await expect(page.locator('.wb-kanban article[draggable=false]')).toHaveCount(3);
  await picker.selectOption({label:'Thư viện ảnh'});
  const gallery=page.locator('.wb-record-gallery');
  await expect(gallery.locator('img')).toHaveAttribute('src',/^blob:/);
  expect(loaded).toBe(true);
  await expect(gallery).toContainText('Ảnh không khả dụng');
  await expect(gallery).toContainText('Chưa có ảnh');
  await picker.selectOption({label:'Danh sách'});
  await expect(gallery).toHaveCount(0);
});

test('Account appearance syncs to a fresh browser and colors the title bar',async({page,browser})=>{
  let stored=null;
  async function device(tab){
    const state=await fixture(tab);
    await tab.route('**/api/identity',route=>route.fulfill({json:{issuer:'https://identity.test',subject:'organization-browser-user',email_verified:true,organizations:state.organizations,appearance:stored}}));
    await tab.route('**/api/identity/appearance',async route=>{
      const req=route.request();
      expect(req.headers().authorization).toBe('Bearer '+state.source);
      const data=req.postDataJSON();
      expect(Object.keys(data).sort()).toEqual(['palette','revision','theme']);
      expect(data.revision).toBe(stored?.revision??0);
      stored={...data,revision:data.revision+1};
      await route.fulfill({json:stored});
    });
    await tab.goto('/');
    await expect(tab.locator('.ovf-workbench')).toBeVisible();
  }
  await device(page);
  await expect.poll(()=>stored?.revision).toBe(1);
  await page.getByRole('button',{name:'Màu chủ đề',exact:true}).click();
  await page.getByRole('button',{name:'Hồng phấn'}).click();
  await page.getByRole('button',{name:'Tối',exact:true}).click();
  await expect.poll(()=>stored?.theme).toBe('dark');
  expect(stored.palette).toBe('rose');
  await expect(page.locator('meta[name=theme-color]')).not.toHaveAttribute('content','#102b3b');
  const other=await browser.newPage();
  try{
    await device(other);
    await expect(other.locator('.ovf-workbench')).toHaveAttribute('data-theme','dark');
    await expect(other.locator('html')).toHaveAttribute('data-ovf-palette','rose');
    await expect(other.locator('meta[name=theme-color]')).toHaveAttribute('content',await page.locator('meta[name=theme-color]').getAttribute('content'));
    await other.reload();
    await expect(other.locator('html')).toHaveAttribute('data-ovf-palette','rose');
  }finally{await other.close();}
});

test('Document workbench opens Framework lists and deep links in a single right detail',async({page})=>{
  await demoTasks(page);
  await page.route('**/api/work-queue?sent=false',r=>r.fulfill({json:[]}));
  await page.goto('/app?view=workspace');
  await page.getByRole('button',{name:'Mở thanh điều hướng'}).click();
  const nav=page.locator('#workbench-nav');
  const tasks=nav.getByRole('button',{name:'Công việc',exact:true});
  await expect(nav).toBeVisible();
  if(!await tasks.isVisible()) await nav.getByRole('button',{name:/Demo App/}).first().click();
  await tasks.click();
  const grid=page.locator('.wb-data-grid:visible');
  const detail=page.locator('.document-panel[data-detail]:visible');
  await grid.locator('.doc-subject').first().click();
  await expect(detail.locator('input[name=subject]')).toHaveValue(/Khảo sát/);
  await expect(tasks).toHaveAttribute('aria-current','page');
  await expect(page.locator('.document-panel .arco-tabs-header-nav:visible,.dv-tab:visible')).toHaveCount(0);
  await page.goto('/app?app=demo&doctype=Task&record=77777777-1111-4444-8888-000000000001');
  await expect(detail.locator('input[name=subject]')).toHaveValue('Tổng hợp báo cáo tuần');
  await expect(grid).toBeVisible();
  await page.reload();
  await expect(detail).toHaveCount(1);
  await expect(grid).toBeVisible();
});

test('Grid shortcuts filter a cell, remove a chip and preview a keyboard selection',async({page})=>{
  const home=await demoTasks(page);
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const rows=page.locator('.wb-data-grid tbody tr');
  const search=page.getByRole('searchbox',{name:'Tìm tất cả bản ghi'});
  await expect(rows).toHaveCount(6);
  const request=page.waitForRequest(r=>r.url().includes('/api/docs/demo/Task?')&&r.url().includes('filters='));
  await rows.first().locator('[data-field=status]').click({button:'right'});
  await page.getByRole('menuitem',{name:'Lọc theo giá trị này'}).click();
  const filters=JSON.parse(new URL((await request).url()).searchParams.get('filters'));
  expect(filters[0]).toMatchObject({field:'data.status',op:'eq'});
  await page.locator('.doc-filter-chips button').click();
  await expect(page.locator('.doc-filter-chips')).toHaveCount(0);
  await search.fill('Khảo sát'); await expect(rows).toHaveCount(1);
  await search.press('Escape'); await expect(rows).toHaveCount(6);
  await search.press('ArrowDown'); await expect(rows.first()).toBeFocused();
  await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Shift+Space');
  await expect(page.locator('.doc-selection')).toContainText('Đã chọn 2');
  await page.keyboard.press('Control+a'); await page.keyboard.press('Control+Enter');
  const modal=page.getByRole('dialog',{name:'Cập nhật nhiều dòng'});
  await modal.getByLabel('Trường cần sửa').selectOption('status');
  await modal.locator('select[name=status]').selectOption('done');
  await expect(modal.getByRole('table')).toContainText('Không được sửa');
  await expect(modal.getByRole('table')).toContainText('Giữ nguyên');
  await modal.getByText('Hủy',{exact:true}).click();
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.doc-selection')).toHaveCount(0);
});

test('Grid editing stops after the in-flight draft and retains unsent rows',async({page})=>{
  const home=await demoTasks(page);
  const writes=[];
  let release;
  const hold=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/docs/demo/Task/*',async route=>{
    if(route.request().method()==='PATCH'){
      writes.push(route.request().postDataJSON());
      await hold;
    }
    await route.fallback();
  });
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  await page.getByRole('checkbox',{name:'Chọn cả trang',exact:true}).check();
  await page.locator('.doc-selection').getByText('Cập nhật').click();
  const modal=page.getByRole('dialog',{name:'Cập nhật nhiều dòng'});
  await modal.getByLabel('Trường cần sửa').selectOption('status');
  await modal.locator('select[name=status]').selectOption('open');
  await modal.getByText('Cập nhật 5 phiếu').click();
  try {
    await expect.poll(()=>writes.length).toBe(1);
    await modal.getByText('Dừng sau phiếu này').click();
  } finally {release();}
  await expect(page.locator('.doc-grid-report')).toContainText('Đã lưu 1/5');
  await expect(page.locator('.doc-selection')).toContainText('Đã chọn 4');
  expect(writes).toHaveLength(1);
});

test('Grid editing sends only the changed field, supports Tab and Escape and skips locked rows',async({page})=>{
  const home=await demoTasks(page);
  const patches=[];
  page.on('request',r=>{if(r.method()==='PATCH')patches.push(r.postDataJSON());});
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const rows=page.locator('.wb-data-grid tbody tr');
  await expect(rows).toHaveCount(6);
  await expect(rows.nth(2).locator('[data-editable]')).toHaveCount(0);
  await expect(rows.first().locator('[data-type=link]')).not.toHaveAttribute('data-editable');
  const title=rows.first().locator('.doc-subject');
  await title.dblclick();
  const input=title.locator('input');
  await input.fill('Thay đổi chưa lưu');
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('Thay đổi chưa lưu');
  await input.press('Escape');
  await expect(title).toContainText('Khảo sát');
  await title.press('F2');
  await input.fill('');
  await expect(title.getByRole('button',{name:'Lưu ô'})).toBeDisabled();
  await input.fill('Sửa nhanh');
  await input.press('Tab');
  await expect(title).toContainText('Sửa nhanh');
  const status=rows.first().locator('[data-type=select]');
  await expect(status).toBeFocused();
  await status.press('Enter');
  await status.locator('select').selectOption('done');
  await status.locator('select').press('Control+s');
  await expect(status).toContainText('Hoàn thành');
  expect(patches).toEqual([{expected_version:1,data:{subject:'Sửa nhanh'}},{expected_version:2,data:{status:'done'}}]);
  await title.getByRole('button',{name:'Sửa Tiêu đề'}).click();
  await expect(input).toBeFocused();
  expect(await page.locator('.document-panel:visible').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await title.getByRole('button',{name:'Hủy sửa ô'}).click();
});

test('Grid editing previews eligible drafts and reports individual conflicts without retry',async({page})=>{
  const home=await demoTasks(page);
  const writes=[];
  await page.route('**/api/docs/demo/Task/*',async route=>{
    const request=route.request();
    if(request.method()==='PATCH'){
      writes.push(request.postDataJSON());
      if(request.url().endsWith('01'))return route.fulfill({status:409,json:{}});
    }
    await route.fallback();
  });
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const rows=page.locator('.wb-data-grid tbody tr');
  await rows.first().getByRole('checkbox').click();
  await rows.nth(2).getByRole('checkbox').click({modifiers:['Shift']});
  await expect(page.locator('.doc-selection')).toContainText('Đã chọn 3');
  await page.locator('.doc-selection').getByText('Cập nhật').click();
  const modal=page.getByRole('dialog',{name:'Cập nhật nhiều dòng'});
  await modal.getByLabel('Trường cần sửa').selectOption('status');
  await modal.locator('select[name=status]').selectOption('done');
  await expect(modal).toContainText('2/3');
  await expect(modal.getByText('Cập nhật 1 phiếu')).toBeEnabled();
  await modal.locator('select[name=status]').selectOption('open');
  expect(writes).toHaveLength(0);
  await modal.getByText('Cập nhật 2 phiếu').click();
  await expect(page.locator('.doc-grid-report')).toContainText('Đã lưu 1/2');
  await expect(page.locator('.doc-grid-report')).toContainText('TASK-0018');
  await expect(rows.first()).toContainText('Đang mở');
  await expect(rows.nth(1).getByRole('checkbox')).toBeChecked();
  expect(writes).toEqual(Array(2).fill({expected_version:1,data:{status:'open'}}));
  await page.getByRole('searchbox',{name:'Tìm tất cả bản ghi'}).fill('Khảo sát');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('.doc-selection')).toHaveCount(0);
});

test('Grid editing persists column order and only exports checked IDs for viewers',async({page})=>{
  const home=await demoTasks(page,true);
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const table=page.locator('.wb-data-grid');
  const headings=table.locator('th[draggable=true]');
  await expect(headings.first()).toContainText('Tiêu đề');
  await headings.last().dragTo(headings.first());
  await expect(headings.first()).toContainText('Trạng thái');
  await page.reload();
  await page.getByRole('button',{name:'Công việc',exact:true}).first().click();
  await expect(headings.first()).toContainText('Trạng thái');
  await expect(table.locator('[data-editable]')).toHaveCount(0);
  await table.getByLabel('Chọn cả trang').check();
  await expect(page.locator('.doc-selection')).toContainText('Đã chọn 6');
  await expect(page.locator('.doc-selection').getByText('Cập nhật')).toHaveCount(0);
  await table.getByLabel('Chọn cả trang').uncheck();
  await table.getByLabel('Chọn dòng 2').check();
  const request=page.waitForRequest('**/api/docs/demo/Task/export/page');
  const downloading=page.waitForEvent('download');
  await page.locator('.doc-selection').getByText('Xuất CSV').click();
  expect((await request).postDataJSON()).toEqual(['77777777-1111-4444-8888-000000000001']);
  const file=await downloading;
  expect(file.suggestedFilename()).toBe('Task-selected.csv');
  const csv=readFileSync(await file.path(),'utf8');
  expect(csv).toContain('TASK-0018');
  expect(csv).not.toContain('TASK-0019');
  expect(csv.indexOf('Trạng thái')).toBeLessThan(csv.indexOf('Tiêu đề'));
  await page.getByRole('button',{name:'Cột',exact:true}).click();
  await page.getByRole('button',{name:'Mặc định',exact:true}).click();
  await expect(headings.first()).toContainText('Tiêu đề');
});

test('Compact grid centers the first action and keeps filters, views and configuration out of the table',async({page})=>{
  const home=await demoOverview(page);
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const button=name=>page.getByRole('button',{name,exact:true});
  const empty=page.locator('.doc-empty');
  await expect(empty).toBeVisible();
  for(const width of [1360,390]){
    await page.setViewportSize({width,height:800});
    expect(await empty.evaluate(el=>{
      const children=[...el.children].map(child=>child.getBoundingClientRect());
      const grid=el.closest('table').getBoundingClientRect();
      return Math.abs((grid.left+grid.right-Math.min(...children.map(r=>r.left))-Math.max(...children.map(r=>r.right)))/2);
    })).toBeLessThan(5);
  }
  await button('Tạo bản ghi đầu tiên').click();
  const dialog=page.getByRole('dialog',{name:'Tạo Công việc'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Lưu bản nháp'})).toBeInViewport();
  await dialog.locator('[name="subject"]').fill('Phiếu đang nhập');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await button('+ Tạo mới').click();
  await expect(dialog.locator('[name="subject"]')).toHaveValue('Phiếu đang nhập');
  page.once('dialog',confirm=>confirm.accept());
  await button('Hủy').click();
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({width:1360,height:800});
  // Wait for Dockview to finish relayout before comparing positions across a popover.
  await expect.poll(async()=> (await empty.boundingBox())?.width ?? 0).toBeGreaterThan(850);
  await empty.scrollIntoViewIfNeeded();
  const top=(await empty.boundingBox()).y;
  await button('Lọc').click();
  await button('+ Điều kiện').click();
  await expect(page.getByLabel('Giá trị lọc 1')).toBeVisible();
  expect((await empty.boundingBox()).y).toBe(top);
  await button('Đã lưu').click();
  await expect(page.getByLabel('Giá trị lọc 1')).toBeHidden();
  await page.getByLabel('Tên chế độ xem',{exact:true}).fill('Của tôi');
  await button('Lưu chế độ xem').click();
  await expect(button('Của tôi')).toBeVisible();
  await page.keyboard.press('Escape');
  await button('Thao tác khác').click();
  await button('Cấu hình chế độ xem').click();
  await expect(page.getByRole('dialog',{name:'Cấu hình chế độ xem'})).toBeVisible();
  await expect(page.getByLabel('Mã cấu hình')).toBeHidden();
  await expect(page.getByRole('combobox',{name:'Ngày bắt đầu',exact:true})).toHaveValue('due_date');
  await expect(page.getByRole('combobox',{name:'Loại chế độ xem'}).locator('option')).toHaveText(['Lịch','Kanban']);
  await page.getByText('Nâng cao',{exact:true}).click();
  await expect(page.getByLabel('Mã cấu hình')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button('Tạo bản ghi đầu tiên')).toBeVisible();
  await page.locator('#workbench-nav').getByRole('button',{name:'Danh mục',exact:true}).click();
  await button('Thao tác khác').click();
  await expect(button('Cấu hình chế độ xem')).toHaveCount(0);
});

test('Modal saves once and leaves the list search intact',async({page})=>{
  const home=await demoTasks(page);
  const calls=[];
  page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/api/docs/demo/Task'))calls.push(r.postDataJSON());});
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const search=page.getByRole('searchbox',{name:'Tìm tất cả bản ghi'});
  await search.fill('Khảo sát');
  await search.press('Enter');
  await expect(page.locator('.wb-data-grid tbody tr')).toHaveCount(1);
  const url=page.url();
  await page.getByRole('button',{name:'+ Tạo mới',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Tạo Công việc'});
  await modal.locator('input[name="subject"]').fill('Tài liệu cho nhóm');
  await modal.getByRole('button',{name:'Lưu bản nháp'}).click();
  await expect(modal).toHaveCount(0);
  await expect(search).toHaveValue('Khảo sát');
  await expect(page.locator('.wb-data-grid tbody tr')).toHaveCount(1);
  expect(calls).toHaveLength(1);
  expect(calls[0].data.subject).toBe('Tài liệu cho nhóm');
  await expect(page).toHaveURL(url);
});

test('Document workbench moves an existing category into the right group and keeps compact print controls',async({page})=>{
  await page.setViewportSize({width:1550,height:870});
  const home=await demoOverview(page);
  const row={id:TENANT_B,app:'demo',doctype:'Category',status:'draft',version:1,data:{category_code:'Test',category_name:'test',active:true},created_at:'2026-12-12T00:00:00Z',updated_at:'2026-12-13T04:30:00Z'};
  await page.route('**/api/docs/demo/Category**',r=>{
    const url=new URL(r.request().url()).pathname;
    if(url.endsWith('/attachments'))return r.fulfill({json:[]});
    if(url.endsWith('/timeline'))return r.fulfill({json:[
      {id:'audit:2',kind:'audit:update',created_by:'identity:browser-user',created_at:'2026-12-14T06:20:00Z'},
      {id:'comment',kind:'comment',body:'Đã kiểm tra danh mục.',created_by:'identity:browser-user',created_at:'2026-12-14T04:00:00Z'}]});
    if(url.endsWith('/shares'))return r.fulfill({json:[]});
    if(url.endsWith('/audit'))return r.fulfill({json:[{version:1,action:'create',created_at:'2026-12-13T04:00:00Z',data_snapshot:{}}]});
    if(r.request().method()==='PATCH'){
      row.data={...row.data,...r.request().postDataJSON().data};
      row.version++;
    }
    return r.fulfill({json:new URL(r.request().url()).pathname.endsWith('/Category')?{items:[row],total:1,limit:25,offset:0}:row});});
  const nav=page.locator('#workbench-nav').getByRole('button',{name:'Danh mục',exact:true});
  await nav.click();
  const grid=page.locator('.wb-data-grid:visible');
  const detail=page.locator('.document-panel[data-detail]:visible');
  const input=page.locator('input[name=category_code]:visible');
  await expect(grid).toContainText('Test');
  const button=name=>detail.getByRole('button',{name,exact:true});
  await grid.locator('.doc-subject').first().click();
  await expect(input).toHaveValue('Test');
  await page.locator('input[name=category_name]:visible').fill('Nội dung đã nhập');
  await nav.click();
  await grid.locator('.doc-subject').click();
  await expect(detail).toHaveCount(1);
  await expect(grid).toBeVisible();
  const box=await grid.boundingBox();
  expect((await detail.boundingBox()).x).toBeGreaterThanOrEqual(box.x+box.width-1);
  const name=detail.locator('input[name=category_name]');
  await expect(name).toHaveValue('Nội dung đã nhập');
  expect(Math.abs((await name.boundingBox()).y-(await input.boundingBox()).y)).toBeLessThan(2);
  await button('Lưu').click();
  await expect(grid).toContainText('Nội dung đã nhập');
  await button('Đóng chi tiết').click();
  await grid.locator('.doc-subject').click();
  await expect(name).toHaveValue('Nội dung đã nhập');
  const actions=detail.getByRole('group',{name:'Thao tác phiếu'});
  await expect(actions.getByRole('button')).toHaveCount(3);
  await expect(detail.getByText('Đã kiểm tra danh mục.')).toBeVisible();
  await detail.getByText('Lịch sử thay đổi',{exact:true}).click();
  await expect(detail.locator('.doc-version-log')).toContainText('v1');
  await expect(name).toBeVisible();
  expect(await actions.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2);
  await button('In chứng từ').click();
  const print=page.getByRole('dialog',{name:'Xem trước bản in'});
  await expect(print.locator('.wb-print-page')).toContainText('Nội dung đã nhập');
  await expect(print.getByLabel('Mã mẫu in')).toBeHidden();
  await print.getByRole('button',{name:'Ngang'}).click();
  const paper=await print.locator('.wb-print-page').boundingBox();
  expect(paper.width).toBeGreaterThan(paper.height);
  await print.getByText('Đầu và chân trang').click();
  await print.getByLabel('Đầu trang',{exact:true}).fill('OpenViệt');
  await expect(print.locator('.wb-print-letterhead')).toContainText('OpenViệt');
  await page.emulateMedia({media:'print'});
  await expect(print.locator('.wb-print-controls')).toBeHidden();
  await expect(print.locator('.wb-print-bar')).toBeHidden();
  await expect(print.locator('.wb-print-page')).toBeVisible();
  expect((await page.pdf()).length).toBeGreaterThan(1000);
  await page.emulateMedia({media:'screen'});
  await print.getByRole('button',{name:'Đóng'}).click();
  await expect(grid).toBeVisible();
  await expect(name).toBeVisible();
});

test('Document workbench keeps one right detail, separates record actions and preserves drafts',async({page})=>{
  const home=await demoTasks(page);
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const list=page.locator('.document-panel[data-section=list]:visible');
  const rows=list.locator('.wb-data-grid tbody tr');
  const detail=page.locator('.document-panel[data-detail]:visible');
  const input=detail.locator('input[name=subject]');
  const button=name=>page.getByRole('button',{name,exact:true});
  await expect(rows).toHaveCount(6);
  await button('Thao tác khác').click();
  await expect(button('Nhập CSV / XLSX')).toBeVisible();
  await expect(button('Thùng rác')).toBeVisible();
  await expect(button('Tệp đính kèm')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await rows.first().getByRole('checkbox').check();
  await expect(detail).toHaveCount(0);
  await button('Bỏ chọn').click();
  await rows.first().locator('.doc-subject').click();
  await expect(input).toHaveValue(/Khảo sát/);
  await expect(rows.first()).toHaveAttribute('aria-current','true');
  const left=await list.boundingBox();
  expect((await detail.boundingBox()).x).toBeGreaterThanOrEqual(left.x+left.width-1);
  await expect(page.locator('.document-panel .arco-tabs-header-nav:visible,.dv-tab:visible')).toHaveCount(0);
  await input.fill('Bản nháp đang giữ');
  await rows.nth(1).locator('.doc-number').click();
  await expect(input).toHaveValue('Tổng hợp báo cáo tuần');
  await expect(detail).toHaveCount(1);
  await expect(detail.getByRole('group',{name:'Thao tác phiếu'})).toBeVisible();
  await expect(button('Xóa bản nháp')).toBeVisible();
  await expect(button('Đính kèm tệp')).toBeVisible();
  await page.route('**/api/team-chat?directory=true',r=>r.fulfill({json:{people:[{user_id:'identity:opaque-member-key',name:'Nguyễn An'}]}}));
  await button('Giao việc').click();
  const member=detail.getByLabel('Người nhận việc');
  await member.fill('nguyen');
  await detail.getByRole('option',{name:'Nguyễn An'}).click();
  await expect(member).toHaveValue('Nguyễn An');
  await expect(detail.getByLabel('Nội dung trao đổi')).toBeVisible();
  await expect(button('Nhập CSV / XLSX')).toHaveCount(0);
  await detail.getByText('Lịch sử thay đổi',{exact:true}).click();
  await expect(detail).toHaveAttribute('data-section','form');
  await expect(input).toBeVisible();
  await rows.first().locator('.doc-number').click();
  await expect(input).toHaveValue('Bản nháp đang giữ');
  await expect(rows.first().locator('[data-editable]')).toHaveCount(0);
  await button('Đóng chi tiết').click();
  await expect(detail).toHaveCount(0);
  await expect(rows).toHaveCount(6);
  await rows.nth(1).locator('.doc-number').click();
  await expect(input).toHaveValue('Tổng hợp báo cáo tuần');
  await page.locator('#workbench-nav').getByRole('button',{name:'Danh mục',exact:true}).click();
  await expect(page.locator('.doc-empty:visible')).toBeVisible();
  await expect(detail).toHaveCount(0);
});

test('Document workbench shares metadata, shortcuts and a compact grid',async({page})=>{
  const home=await demoTasks(page);
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const rows=page.locator('.wb-data-grid tbody tr[tabindex="0"]:visible');
  await expect(rows).toHaveCount(6);
  await expect(page.locator('.ovf-surface:visible .dv-tab:visible,.document-panel .panel-header:visible')).toHaveCount(0);
  const search=page.getByRole('searchbox',{name:'Tìm tất cả bản ghi'});
  await page.keyboard.press('Control+Shift+f');
  await expect(search).toBeFocused();
  await search.fill('Khảo sát');
  await search.press('Enter');
  await expect(rows).toHaveCount(1);
  for(const width of [1360,390,320]){
    await page.setViewportSize({width,height:812});
    const gap=await search.evaluate(input=>input.getBoundingClientRect().left+parseFloat(getComputedStyle(input).paddingLeft)-input.parentElement.querySelector('svg').getBoundingClientRect().right);
    expect(gap).toBeGreaterThanOrEqual(6);
  }
  await page.setViewportSize({width:1360,height:860});
  await search.clear();
  await search.press('Enter');
  await expect(rows).toHaveCount(6);
  await rows.first().click({button:'right'});
  await page.getByRole('menuitem',{name:'Xem nhanh'}).click();
  await expect(page.getByRole('dialog',{name:'Xem nhanh'})).toContainText('Đang thực hiện');
  await page.keyboard.press('Escape');
  await rows.first().press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  const input=page.locator('input[name="subject"]:visible');
  await expect(input).toHaveValue('Tổng hợp báo cáo tuần');
  await expect(page.locator('[name="due_date"]:visible')).toHaveAttribute('type','date');
  await page.locator('select[name="status"]:visible').selectOption({label:'Đang thực hiện'});
  await input.fill('Bản thử chưa lưu');
  await expect(page.locator('.doc-dirty:visible')).toBeVisible();
  await page.keyboard.press('Control+Shift+f');
  await expect(search).toBeFocused();
  await expect(rows).toHaveCount(6);
  await rows.nth(1).press('Enter');
  await expect(page.locator('.document-panel[data-detail]:visible')).toHaveAttribute('data-section','form');
  await expect(input).toHaveValue('Bản thử chưa lưu');
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('Bản thử chưa lưu');
  const saved=page.waitForRequest(r=>r.method()==='PATCH' && r.url().includes('/api/docs/demo/Task/'));
  await input.press('Control+s');
  await expect(page.getByText('Đã cập nhật bản nháp')).toBeVisible();
  expect((await saved).postDataJSON()).toMatchObject({expected_version:1,data:{subject:'Bản thử chưa lưu',status:'in_progress'}});
  await expect(page.locator('.doc-dirty:visible')).toHaveCount(0);
  await input.press('Alt+n');
  const modal=page.getByRole('dialog',{name:'Tạo Công việc'});
  const fresh=modal.locator('input[name="subject"]');
  await expect(fresh).toHaveValue('');
  await fresh.fill('Phiếu mới');
  await modal.locator('select[name="status"]').selectOption('open');
  await fresh.press('Control+s');
  await expect(page.getByText(/Đã tạo chứng từ mới/)).toBeVisible();
  await expect(modal).toHaveCount(0);
  await expect(input).toHaveValue('Bản thử chưa lưu');
});

test('Document workbench changes sections on small screens and respects read-only access',async({page})=>{
  const home=await demoTasks(page,true);
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const row=page.locator('.wb-data-grid tbody tr[tabindex="0"]:visible').first();
  await expect(row).toBeVisible();
  await expect(page.locator('.document-panel').getByRole('button',{name:/Tạo mới/})).toHaveCount(0);
  await page.setViewportSize({width:320,height:620});
  const panel=page.locator('.document-panel:visible');
  await expect(panel).toHaveAttribute('data-section','list');
  await page.getByRole('combobox',{name:'Sắp xếp',exact:true}).selectOption({label:'Tiêu đề'});
  await expect(page.getByRole('button',{name:'Tăng dần'})).toBeVisible();
  await row.getByRole('button',{name:'Mở',exact:true}).click();
  await expect(panel).toHaveAttribute('data-section','form');
  await expect(page.locator('input[name="subject"]:visible')).not.toBeEditable();
  await expect(page.locator('form.metadata-form button[type="submit"]:visible')).toHaveCount(0);
  await page.getByRole('button',{name:'Đóng chi tiết'}).click();
  await expect(row).toBeVisible();
  expect(await page.locator('.document-panel:visible').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});

test('Document workbench opens a second record without a redundant tab bar',async({page})=>{
  const home=await demoTasks(page);
  await home.getByRole('button',{name:'Công việc',exact:true}).click();
  const row=page.locator('.wb-data-grid tbody tr[tabindex="0"]:visible').first();
  await row.locator('.doc-subject').click();
  await expect(page.locator('input[name="subject"]:visible')).toHaveValue('Khảo sát hiện trạng vườn cây');
  await expect(page.locator('.dv-tab:visible')).toHaveCount(0);
  await page.locator('input[name="subject"]:visible').fill('Nội dung vừa sửa');
  await expect(page.locator('.document-panel[data-detail]').getByRole('button',{name:'Lưu',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Phiếu đang mở và bố cục'}).click();
  const dialog=page.getByRole('dialog',{name:'Phiếu đang mở'});
  await expect(dialog).toContainText('TASK-0019');
  await dialog.getByRole('button',{name:/Đóng .*TASK-0019/}).click();
  await expect(row).toBeVisible();
  await page.getByRole('button',{name:'Phiếu đang mở và bố cục'}).click();
  const undo=dialog.getByRole('button',{name:'Mở lại phiếu vừa đóng'});
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(page.locator('input[name="subject"]:visible')).toHaveValue('Nội dung vừa sửa');
});

test('Demo overview uses the app catalog and reopens one quick-create draft', async ({page}) => {
  const overview = await demoOverview(page);
  const button = name => overview.getByRole('button',{name,exact:true});
  const nav = page.locator('#workbench-nav');
  await expect(overview.getByRole('heading',{name:'Demo App'})).toBeVisible();
  await expect(overview.getByRole('region',{name:'Phân hệ nghiệp vụ'}).getByRole('button')).toHaveCount(4);
  await expect(overview).not.toContainText('Dòng chi tiết đề xuất');
  await expect(overview.getByText('Rà soát kế hoạch tháng 12')).toBeVisible();
  await expect(overview).not.toContainText('Việc khác ứng dụng');
  await button('Đã duyệt').click();
  await expect(overview.getByText('Tổng hợp báo cáo')).toBeVisible();
  await button('Cần xử lý').click();
  const quickCreate = async () => {
    await button('Tạo mới').click();
    await page.getByRole('menuitem',{name:'Ghi chú',exact:true}).click();
  };
  await quickCreate();
  const field = page.locator('.doc-dialog[open] input[name="title"]:visible');
  await field.fill('Bản nháp cá nhân');
  await page.keyboard.press('Escape');
  await nav.getByRole('button',{name:'Tổng quan',exact:true}).click();
  await quickCreate();
  await expect(field).toHaveValue('Bản nháp cá nhân');
  await expect(page.locator('.ovf-surface:visible .dv-tab').filter({hasText:'Tạo Ghi chú'})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await nav.getByRole('button',{name:'Công việc',exact:true}).click();
  await expect(page).toHaveURL(/app=demo&doctype=Task$/);
  await nav.getByRole('button',{name:'Tổng quan',exact:true}).click();
  await expect(overview).toBeVisible();
  await button('Danh mục').click();
  await expect(page).toHaveURL(/app=demo&doctype=Category$/);
  await nav.getByRole('button',{name:'Tổng quan',exact:true}).click();
  await overview.getByText('Rà soát kế hoạch tháng 12').click();
  await expect(page).toHaveURL(new RegExp('app=demo&doctype=Task&record='+TENANT_C+'$'));
});

test('Demo overview fits mobile and hides quick create for viewers', async ({page}) => {
  await page.setViewportSize({width:375,height:760});
  const overview = await demoOverview(page,true);
  await expect(overview.getByText('Đề xuất mua thiết bị')).toBeVisible();
  await expect(overview.getByRole('button',{name:'Tạo mới'})).toHaveCount(0);
  expect(await overview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await overview.getByRole('button',{name:'Công việc',exact:true}).click();
  await expect(page).toHaveURL(/app=demo&doctype=Task$/);
});

test('pending identity creates its own organization with retry-stable idempotency and an issued session', async ({ page }) => {
  const state = await fixture(page, { pending: true, failFirstCreate: true });
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Tổ chức của bạn', exact: true })).toBeVisible();
  await page.getByLabel('Tên tổ chức', { exact: true }).fill('Công ty Minh An');
  await page.getByLabel('Tên hiển thị của bạn').fill('Nguyễn An');
  await page.getByRole('button', { name: 'Tạo tổ chức và bắt đầu', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Kết nối tạm thời gián đoạn');
  await expect(page.getByLabel('Tên tổ chức', { exact: true })).toHaveValue('Công ty Minh An');
  await page.getByRole('button', { name: 'Tạo tổ chức và bắt đầu', exact: true }).click();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(page.locator('.wh-org')).toHaveText('Công ty Minh An');
  expect(state.creates).toHaveLength(2);
  expect(state.creates[0].idempotency_key).toBe(state.creates[1].idempotency_key);
  expect(Object.keys(state.creates[0]).sort()).toEqual(['display_name', 'idempotency_key', 'name']);
  const saved = await page.evaluate(() => ({ token: sessionStorage.getItem('ovf:session:token'), metadata: JSON.parse(sessionStorage.getItem('ovf:session:metadata')) }));
  expect(saved.token).toMatch(/^ovf_session_/);
  expect(saved.metadata.sourceToken).toBe(state.source);
});

test('account menu switches only an available organization and account shows the new tenant', async ({ page }) => {
  const state = await fixture(page);
  state.initialName = 'Trần Mai';
  state.organizations[0].display_name = 'Trần Mai';
  state.organizations[1].display_name = 'Mai Anh';
  await page.goto('/apps');
  await expect(page.locator('.session-pill')).toContainText('Trần Mai');
  await expect(page.locator('.ovf-my-apps')).toBeVisible();
  await expect(page.locator('.ovf-org-selector')).toHaveCount(0);
  await page.locator('.wh-org').click();
  await page.getByRole('button',{name:'Quản lý tổ chức'}).click();
  const selector = page.getByLabel('Không gian tổ chức', { exact: true });
  await expect(selector).toHaveValue(TENANT_A);
  await expect(selector.locator('option[value="' + TENANT_C + '"]')).toBeDisabled();
  await selector.selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Beta');
  await expect(page.locator('.session-pill')).toContainText('Trần Mai');
  const switchRequest = state.requests.find(value => value.path === '/api/organizations/' + TENANT_B + '/session');
  expect(switchRequest.authorization).toBe('Bearer ' + state.source);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.wh-org').click();
  await page.getByRole('button',{name:'Quản lý tổ chức'}).click();
  await expect(page.getByRole('dialog').getByLabel('Không gian tổ chức')).toHaveValue(TENANT_B);
  await page.getByRole('button',{name:'Hồ sơ',exact:true}).click();
  await expect(page.getByRole('heading', { name: 'Tài khoản của tôi', exact: true })).toBeVisible();
  await expect(page.locator('.ovf-entry-account-details').first()).toContainText(TENANT_B);
  await expect(page.locator('.org-profile strong')).toHaveText('Trần Mai');
  await expect(page.getByRole('heading', { name: 'Danh tính xác thực', exact: true })).toBeVisible();
});

test('addressed invitation survives identity-pending routing and removes the fragment before acceptance', async ({ page }) => {
  const state = await fixture(page, { pending: true });
  const invitation = 'ovf_invite_' + 'a'.repeat(64);
  await page.goto('/invite#token=' + invitation);
  await expect(page).toHaveURL(/\/invite$/);
  await expect(page.getByLabel('Mã lời mời', { exact: true })).toHaveValue(invitation);
  await expect(page.getByRole('heading', { name: 'Tham gia tổ chức', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Chấp nhận lời mời', exact: true }).click();
  await expect(page).toHaveURL(/\/portal$/);
  expect(state.accepted).toEqual({ invitation_token: invitation });
  expect(state.requests.every(value => !value.url.includes(invitation))).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem('ovf:pending-invitation'))).toBeNull();
});


test('a suspended current tenant keeps the verified identity available for another organization', async ({ page }) => {
  const state = await fixture(page, { currentTenantDenied: true });
  state.organizations[0].status = 'suspended';
  await page.goto('/apps');
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole('heading', { name: 'Tổ chức của bạn', exact: true })).toBeVisible();
  const selector = page.getByLabel('Không gian tổ chức', { exact: true });
  await selector.selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Beta');
});

test('a revoked organization session preserves a separately verified source identity for another organization', async ({ page }) => {
  const state = await fixture(page, { revokedSession: true });
  state.organizations[0].status = 'revoked';
  await page.goto('/apps');
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.locator('.ovf-workbench')).toHaveCount(0);
  await page.getByLabel('Không gian tổ chức', { exact: true }).selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Beta');
  expect(state.requests.some(value => value.path === '/api/identity' && value.authorization === 'Bearer ' + state.source)).toBe(true);
});

test('a revoked organization session cannot recover from an invalid source credential', async ({ page }) => {
  await fixture(page, { revokedSession: true, invalidSource: true });
  await page.goto('/apps');
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.locator('.ovf-workbench')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('ovf:session:token'))).toBeNull();
});

test('revocation of an open organization session drops the tenant principal before selecting another organization', async ({ page }) => {
  const state = await fixture(page, { initialSession: true });
  await page.goto('/apps');
  await expect(page.getByRole('region',{name:'Ứng dụng của bạn'})).toBeVisible();
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Alpha');
  state.currentSessionRevoked = true;
  state.organizations[0].status = 'revoked';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.locator('.ovf-workbench')).toHaveCount(0);
  await page.getByLabel('Không gian tổ chức', { exact: true }).selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Beta');
});

test('onboarding dialog uses store theme and accepts only a local invitation link on mobile', async ({page}) => {
  await page.setViewportSize({width:375,height:760});
  await page.addInitScript(() => localStorage.setItem('ovf:appearance:v1','dark'));
  const state = await fixture(page, {pending:true});
  await page.goto('/setup');
  const dialog = page.getByRole('dialog', {name:'Tổ chức của bạn'});
  await expect(dialog).toHaveAttribute('data-theme','dark');
  await expect(dialog.getByText('Đã xác minh')).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByLabel('Tên hiển thị của bạn').clear();
  await expect(dialog.getByLabel('Tên hiển thị của bạn')).toHaveValue('');
  await dialog.getByRole('button',{name:'Nhập mã lời mời'}).click();
  const token = 'ovf_invite_' + '2'.repeat(64);
  const field = page.getByLabel('Mã lời mời', {exact:true});
  const accept = page.getByRole('button',{name:'Chấp nhận lời mời'});
  await field.fill('https://other.test/invite#token=' + token);
  await accept.click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(state.accepted).toBeUndefined();
  await field.fill(new URL('/invite#token=' + token, page.url()).href);
  await accept.click();
  await expect(page).toHaveURL(/\/portal$/);
  expect(state.accepted).toEqual({invitation_token:token});
  expect(state.requests.every(r => !r.url.includes(token))).toBe(true);
});

test('account name follows profile edits through reload, Demo and other organizations', async ({page}) => {
  const state = await fixture(page);
  const member = state.organizations[0];
  member.display_name = 'Mai Trần';
  state.initialName = member.display_name;
  state.organizations[1].display_name = 'Other name';
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await expect(page.locator('.session-pill')).toContainText('Mai Trần');
  await page.locator('.session-pill').click();
  const dialog = page.getByRole('dialog',{name:'Tài khoản của tôi'});
  await expect(dialog.locator('.org-profile strong')).toHaveText('Mai Trần');
  expect((await dialog.boundingBox()).width).toBeGreaterThan(1000);
  expect((await dialog.boundingBox()).height).toBeGreaterThan(600);
  await dialog.getByRole('button',{name:'Sửa tên hiển thị'}).click();
  const input = dialog.getByLabel('Tên hiển thị',{exact:true});
  await expect(input).toHaveValue('Mai Trần');
  await input.fill('  ');
  await expect(dialog.getByRole('button',{name:'Lưu tên'})).toBeDisabled();
  await input.fill(' Trần   Mai ');
  await page.getByRole('button',{name:'Lưu tên'}).click();
  await expect(dialog.getByText('Đã lưu tên hiển thị.')).toBeVisible();
  await expect(dialog.locator('.org-profile strong')).toHaveText('Trần Mai');
  await dialog.getByRole('button',{name:'Thành viên',exact:true}).click();
  await expect(dialog.getByText('Trần Mai (Bạn)')).toBeVisible();
  await dialog.getByRole('button',{name:'Đổi tên'}).click();
  await expect(input).toHaveValue('Trần Mai');
  await dialog.getByRole('button',{name:'Hủy',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.session-pill')).toContainText('Trần Mai');
  await page.goto('/app?app=demo');
  await expect(page.locator('.session-pill')).toContainText('Trần Mai');
  await page.getByRole('button',{name:'Chọn tổ chức',exact:true}).click();
  await page.getByRole('button',{name:'Tổ chức Beta',exact:true}).click();
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Beta');
  await expect(page.locator('.session-pill')).toContainText('Trần Mai');
  expect(state.requests.some(r=>r.path === '/api/organization/members' && r.method === 'PUT')).toBe(false);
});

test('account name can be set before organization setup and stale writes are rejected', async ({page}) => {
  const state = await fixture(page, {pending:true});
  await page.setViewportSize({width:360,height:740});
  await page.goto('/account');
  const dialog = page.getByRole('dialog',{name:'Tài khoản của tôi'});
  const edit = dialog.getByRole('button',{name:'Sửa tên hiển thị'});
  await edit.click();
  const field = dialog.getByLabel('Tên hiển thị',{exact:true});
  await field.fill('Nguyễn An');
  expect(await dialog.locator('.account-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole('button',{name:'Lưu tên'}).click();
  await expect(dialog.locator('.org-profile strong')).toHaveText('Nguyễn An');
  await edit.click();
  await field.fill('Vân');
  state.account_name = {revision:2,display_name:'Linh'};
  await dialog.getByRole('button',{name:'Lưu tên'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Tên đã thay đổi');
  await expect(dialog.locator('.org-profile strong')).toHaveText('Linh');
});

test('account profile keeps identifiers private until expanded and fits narrow screens', async ({page}) => {
  const state = await fixture(page);
  const member = 'identity:' + 'a'.repeat(64);
  state.organizations[0].user_id = member;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {
      writeText: async value => { window.copiedSubject = value; },
    }});
  });
  await page.goto('/account');
  const dialog = page.getByRole('dialog', {name:'Tài khoản của tôi'});
  await expect(dialog.getByText('Tổ chức Alpha')).toBeVisible();
  await expect(dialog.getByText('Quản trị viên', {exact:true}).first()).toBeVisible();
  await expect(dialog.getByText(member)).toBeHidden();
  await expect(dialog.getByText(TENANT_A)).toBeHidden();
  await dialog.getByRole('button', {name:'Sao chép mã'}).click();
  await expect(dialog.getByText('Đã sao chép')).toBeVisible();
  expect(await page.evaluate(() => window.copiedSubject)).toBe('organization-browser-user');
  await dialog.getByText('Thông tin chi tiết').click();
  await expect(dialog.getByText(member)).toBeVisible();
  for (const width of [375, 320]) {
    await page.setViewportSize({width, height:640});
    await expect(dialog.getByRole('button', {name:'Vai trò', exact:true})).toBeInViewport();
    await expect(dialog.getByRole('button', {name:'Đóng', exact:true})).toBeInViewport();
    expect(await dialog.locator('.account-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await dialog.getByRole('button', {name:'Tổ chức', exact:true}).click();
  await expect(dialog.getByLabel('Không gian tổ chức')).toBeVisible();
});

test('account without membership can return to setup and never loads admin lists', async ({page}) => {
  const state = await fixture(page, {pending:true});
  await page.goto('/account');
  const dialog = page.getByRole('dialog', {name:'Tài khoản của tôi'});
  await expect(dialog.getByText('member@example.test')).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Thành viên'})).toHaveCount(0);
  await dialog.getByRole('button',{name:'Chọn tổ chức'}).click();
  await dialog.getByRole('button',{name:'Tạo tổ chức mới'}).click();
  await expect(page.getByRole('heading',{name:'Tổ chức của bạn'})).toBeVisible();
  expect(state.requests.some(r => r.path.startsWith('/api/organization/') || r.path === '/api/admin/roles')).toBe(false);
});

test('account directory assigns multiple roles, confirms revocation and protects custom admin grants', async ({page}) => {
  const state = await fixture(page);
  const writes = [];
  const owner = {...principal(state.organizations[0]),display_name:'An',status:'active'};
  const guest = {...owner,user_id:'user-2',display_name:'Nguyễn Bình',roles:['viewer']};
  const profile = {name:'team_admin',label:'Quản lý nhóm',capability_roles:['admin'],enabled:true,revision:3};
  const invite = {id:TENANT_B,status:'pending',recipient_email:'guest@example.test',roles:['viewer'],user_type:'system',expires_at:EXPIRY()};
  await page.route(/\/api\/(organization\/(members|invitations).*|admin\/roles)$/, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') return route.fulfill({json:path.endsWith('members') ? [owner,guest] : path.endsWith('roles') ? [profile] : [invite]});
    writes.push({method:request.method(), path, body:request.postDataJSON()});
    return route.fulfill({json:{invitation_token:'ovf_invite_' + 'e'.repeat(64)}});
  });
  await page.goto('/account');
  const button = name => page.getByRole('button',{name,exact:true});
  await button('Thành viên').click();
  await expect(button('Đổi tên')).toBeVisible();
  await page.getByRole('searchbox', {name:'Tìm kiếm'}).fill('Bình');
  await expect(button('Đổi tên')).toHaveCount(0);
  await button('Sửa quyền').click();
  await page.getByLabel('Biên tập',{exact:true}).check();
  await button('Lưu quyền thành viên').click();
  await expect(page.getByText('Đã cập nhật thành viên.')).toBeVisible();
  expect(writes[0].body).toMatchObject({roles:['viewer','editor'],user_id:guest.user_id});
  await button('Thu hồi').click();
  await page.keyboard.press('Escape');
  await expect(button('Xác nhận thu hồi')).toHaveCount(0);
  expect(writes).toHaveLength(1);
  await button('Thu hồi').click();
  await button('Xác nhận thu hồi').click();
  await expect(page.getByText('Đã thu hồi quyền truy cập.')).toBeVisible();
  expect(writes[1]).toMatchObject({method:'DELETE',path:'/api/organization/members/user-2'});
  await button('Mời thành viên').click();
  await page.getByLabel('Email người nhận').fill('guest@example.test');
  await page.getByLabel('Quản lý nhóm').check();
  await expect(page.getByLabel('Tôi xác nhận cấp quyền quản trị tổ chức')).toBeVisible();
  await page.getByLabel('Loại thành viên').selectOption('website');
  await expect(page.getByLabel('Quản lý nhóm')).toHaveCount(0);
  await expect(page.getByLabel('Quản trị viên',{exact:true})).toHaveCount(0);
  await button('Tạo lời mời').click();
  await expect(page.getByLabel('Liên kết lời mời')).toHaveValue(/\/invite#token=ovf_invite_/);
  expect(writes[2].body).toMatchObject({roles:['viewer'],user_type:'website',email:'guest@example.test'});
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Liên kết lời mời')).toHaveCount(0);
  await button('Lời mời').click();
  await button('Thu hồi lời mời').click();
  await button('Xác nhận thu hồi').click();
  await expect(page.getByText('Đã thu hồi lời mời.')).toBeVisible();
  expect(writes[3]).toMatchObject({method:'DELETE',path:'/api/organization/invitations/' + invite.id});
  await button('Vai trò').click();
  await button('Sửa vai trò').click();
  await page.getByLabel('Quản trị viên',{exact:true}).uncheck();
  await page.getByLabel('Xem dữ liệu',{exact:true}).check();
  await button('Lưu vai trò').click();
  await expect(page.getByText('Đã lưu vai trò Quản lý nhóm.')).toBeVisible();
  expect(writes[4].body).toMatchObject({name:'team_admin', expected_revision:3, capability_roles:['viewer']});
  await button('Tạo vai trò').click();
  await page.getByLabel('Mã vai trò').fill('ke_toan');
  await page.getByLabel('Tên vai trò').fill('Kế toán');
  await button('Lưu vai trò').click();
  await expect(page.getByText('Đã lưu vai trò Kế toán.')).toBeVisible();
  expect(writes[5].body).toEqual({name:'ke_toan',label:'Kế toán',enabled:true,expected_revision:null,capability_roles:['viewer']});
});

test('portal members can view their account but never request the organization directory', async ({page}) => {
  const state = await fixture(page);
  state.organizations[0] = org(TENANT_A, 'Cổng khách hàng', 'active', 'website');
  await page.goto('/account');
  const dialog = page.getByRole('dialog',{name:'Tài khoản của tôi'});
  await expect(dialog.getByText('Danh tính xác thực')).toBeVisible();
  await expect(dialog.getByRole('button',{name:/Thành viên|Vai trò|Lời mời/})).toHaveCount(0);
  expect(state.requests.some(r => r.path.startsWith('/api/organization/') || r.path === '/api/admin/roles')).toBe(false);
});

test('a pending identity stays on the home page and opens onboarding only on demand', async ({page}) => {
  const state = await fixture(page, {pending:true});
  await page.goto('/');
  const choose = page.getByRole('button',{name:'Chọn tổ chức',exact:true});
  await expect(choose).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await choose.click();
  await expect(page.getByRole('dialog',{name:'Tổ chức của bạn'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(choose).toBeVisible();
  expect(state.requests.some(r => r.path === '/api/apps')).toBe(false);
});

test('organization creation keeps an explicitly requested workspace and drops unapproved query parameters', async ({page}) => {
  await fixture(page, {pending:true});
  await page.goto('/app?view=workspace&panel=cloud&discard=extra');
  await page.getByLabel('Tên tổ chức', {exact:true}).fill('Công ty thử');
  await page.getByRole('button',{name:'Tạo tổ chức và bắt đầu'}).click();
  await expect(page).toHaveURL(new URL('/cloud',page.url()).href);
});

test('Store keeps the same home and search while library, marketplace, website and portal share the main surface', async ({page}) => {
  await fixture(page);
  await page.goto('/');
  const search = page.locator('.ovf-workbench .ovf-store-search input');
  await search.fill('OpenViệt');
  await page.locator('.wb-launch').click();
  const dialog = page.getByRole('dialog');
  const section = page.locator('#workbench-main .ovf-section');
  await expect(dialog).toHaveCount(0);
  await expect(section.getByRole('heading',{name:'Ứng dụng của bạn'})).toBeVisible();
  const nav = page.getByRole('navigation', {name:'Trang chủ OpenViệt'});
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(page.getByRole('button',{name:'Developer Studio'})).toHaveCount(0);
  await expect(page.getByRole('searchbox')).toHaveCount(1);
  const mine = page.locator('.eco-filters').getByRole('button',{name:'Ứng dụng của tôi'});
  await expect(nav.getByRole('link', { name:'Ứng dụng của tôi' })).toHaveCount(0);
  await expect(mine).toHaveAttribute('aria-pressed','true');
  await expect(search).toHaveValue('OpenViệt');
  await nav.getByRole('link',{name:'Quản lý'}).click();
  await expect(section.getByRole('heading',{name:'Kho ứng dụng'})).toBeVisible();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(nav.getByRole('link',{name:/Website/})).toHaveCount(0);
  await nav.getByRole('link',{name:'Khám phá'}).click();
  await mine.click();
  await search.fill('Website');
  const website = section.getByRole('link',{name:'Mở Website & Portal',exact:true});
  await expect(website).toHaveCount(1);
  await website.click();
  await expect(section.getByRole('heading',{name:'Website & Portal'})).toBeVisible();
  await section.getByRole('link',{name:'Về ứng dụng'}).click();
  await expect(mine).toHaveAttribute('aria-pressed','true');
  await search.fill('OpenViệt');
  await nav.getByRole('link',{name:'Cá nhân'}).click();
  await expect(section.getByRole('heading',{name:'Cổng cá nhân'})).toBeVisible();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', {name: 'Mở trang chủ', exact: true}).click();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(search).toHaveValue('OpenViệt');
  await page.locator('.session-pill').click();
  await expect(dialog.getByRole('heading',{name:'Tài khoản của tôi'})).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(search).toHaveValue('OpenViệt');
});

test('Framework account and organization controls keep the active workspace', async ({page}) => {
  await fixture(page);
  await page.goto('/app?view=workspace');
  const account = page.locator('.session-pill');
  const dialog = page.getByRole('dialog', {name:'Tài khoản của tôi'});
  await expect(account).toContainText('Người dùng thử');
  await expect(account).toHaveAccessibleName('Tài khoản của tôi');
  const url = page.url();
  const choose = page.getByRole('button', {name:'Chọn tổ chức', exact:true});
  const menu = page.getByRole('region', {name:'Tổ chức của bạn'});
  await choose.click();
  await expect(dialog).toHaveCount(0);
  await expect(menu.getByRole('button',{name:'Tổ chức Alpha'})).toHaveAttribute('aria-current','true');
  await expect(menu.getByText('Tổ chức đã ngừng')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(choose).toBeFocused();
  await expect(menu).toHaveCount(0);
  await choose.click();
  await menu.getByRole('button',{name:'Quản lý tổ chức'}).click();
  await expect(dialog.getByRole('button', {name:'Tổ chức', exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page).toHaveURL(url);
  await dialog.getByRole('button', {name:'Đóng', exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await account.click();
  await expect(dialog.getByRole('button', {name:'Hồ sơ', exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page).toHaveURL(url);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await page.goForward();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(url);
});

test('direct management links require an admin and close to the same home on mobile', async ({page}) => {
  await page.setViewportSize({width:375,height:740});
  const state = await fixture(page);
  state.organizations[0].roles = ['viewer'];
  await page.goto('/marketplace');
  await expect(page.getByRole('heading',{name:'Bạn chưa có quyền quản trị'})).toBeVisible();
  expect(state.requests.some(r => r.path.startsWith('/api/admin/') || r.path === '/api/marketplace/status')).toBe(false);
  await page.getByRole('button',{name:'Quay lại',exact:true}).click();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(page.locator('.ovf-workbench .ovf-store-search input')).toBeVisible();
});

test('Studio uses the same module grid and hides raw identity labels', async ({page}) => {
  await demoOverview(page);
  await page.goto('/studio');
  const studio=page.locator('.app-home:visible');
  await expect(studio.getByRole('heading',{name:'Developer Studio'})).toBeVisible();
  await expect(studio).not.toContainText(/undefined|identity:/);
  await expect(page.locator('#workbench-nav')).toBeVisible();
  await expect(page.locator('.session-pill')).not.toContainText('identity:');
  await studio.getByRole('searchbox').fill('cong viec');
  await expect(studio.locator('.app-modules button')).toHaveCount(1);
  await studio.getByRole('button',{name:'Công việc',exact:true}).click();
  await expect(page.locator('.document-panel:visible')).toHaveCount(1);
  await page.goto('/marketplace');
  await expect(page.locator('.ovf-manage')).toBeVisible();
  await expect(page.locator('#workbench-nav')).toBeHidden();
});

test('Framework bell and personal inbox share read state and one feed', async ({page}) => {
  await fixture(page);
  const rows = ['Công việc mới', 'Hồ sơ đã duyệt'].map((title, i) => ({
    id: String(i), title, body:'Nhóm khảo sát', is_read:false, created_at:'2026-12-14T01:00:00Z',
  }));
  await page.route('**/api/notifications**', route => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({json:rows});
    if (req.url().endsWith('/0/read')) rows[0].is_read = true;
    else if (req.url().endsWith('/read-all')) rows.forEach(item => item.is_read = true);
    else return route.fulfill({status:404});
    return route.fulfill({status:204});
  });
  await page.goto('/portal');
  const portal = page.getByRole('region',{name:'Thông báo của tôi'});
  const bell = page.getByRole('button',{name:'Xem thông báo'});
  await portal.getByRole('button',{name:'Đánh dấu đã đọc Công việc mới'}).click();
  await expect(portal.getByText('Chưa đọc (1)')).toBeVisible();
  await bell.click();
  await expect(portal).toBeFocused();
  await expect(page.locator('.wh-feed:visible')).toHaveCount(1);
  await page.getByRole('navigation',{name:'Trang chủ OpenViệt'}).getByRole('link',{name:'Khám phá'}).click();
  await expect(portal).toHaveCount(0);
  await bell.click();
  const popup = page.getByRole('dialog',{name:'Thông báo'});
  await expect(popup.getByText('Chưa đọc (1)')).toBeVisible();
  await popup.getByRole('button',{name:'Đọc tất cả'}).click();
  await expect(popup.getByText('Chưa đọc (0)')).toBeVisible();
  await expect(bell.locator('i')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
});

test('Framework bell stays on Store, preserves search and confirms reads with the server', async ({ page }) => {
  const state = await fixture(page);
  const notices = ['Lời mời mới', 'Phiếu chờ duyệt', 'Đã xử lý'].map((title, index) => ({
    id: String(index + 1), title, body: 'Tổ chức Alpha', is_read: index === 2, created_at: '2026-12-13T03:00:00Z',
  }));
  let reject = true;
  await page.route(/\/api\/notifications(?:[/?].*)?$/, route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') return route.fulfill({ json: notices });
    expect(request.method()).toBe('POST');
    expect(request.headers().authorization).toMatch(/^Bearer /);
    if (reject) { reject = false; return route.fulfill({ status: 503 }); }
    if (path === '/api/notifications/1/read') notices[0].is_read = true;
    else if (path === '/api/notifications/read-all') notices.forEach(item => { item.is_read = true; });
    else return route.fulfill({ status: 404 });
    return route.fulfill({ status: 204 });
  });
  await page.goto('/');
  const search = page.locator('.ovf-workbench .ovf-store-search input');
  await search.fill('OpenViệt');
  await expect(page.getByRole('button', { name: 'Cài đặt giao diện' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  const bell = page.getByRole('button', { name: 'Xem thông báo' });
  await expect(bell.locator('i')).toBeVisible();
  await bell.click();
  const panel = page.getByRole('dialog', { name: 'Thông báo' });
  await expect(panel.getByRole('article')).toHaveCount(3);
  await panel.getByRole('button', { name: 'Chưa đọc (2)' }).click();
  await expect(panel.getByRole('article')).toHaveCount(2);
  const mark = panel.getByRole('button', { name: 'Đánh dấu đã đọc Lời mời mới' });
  await mark.click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await mark.click();
  await expect(panel.getByRole('article')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Đọc tất cả' }).click();
  await expect(panel.getByText('Bạn đã đọc hết thông báo.')).toBeVisible();
  await expect(bell.locator('i')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(bell).toBeFocused();
  await expect(search).toHaveValue('OpenViệt');
  await expect(page).toHaveURL(new URL('/', page.url()).href);
  expect(state.requests.some(r => r.path.startsWith('/api/jobs'))).toBe(false);
});

test('Framework bell fits mobile and dismisses in place after retry', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await fixture(page);
  let offline = true;
  await page.route('**/api/notifications?*', route => offline ? route.fulfill({ status: 503 }) : route.fulfill({ json: [] }));
  await page.goto('/');
  const bell = page.getByRole('button', { name: 'Xem thông báo' });
  await bell.click();
  const panel = page.getByRole('dialog', { name: 'Thông báo' });
  await expect(panel.getByRole('alert')).toBeVisible();
  const box = await panel.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  offline = false;
  await panel.getByRole('button', { name: 'Làm mới thông báo' }).click();
  await expect(panel.getByText('Chưa có thông báo.')).toBeVisible();
  await page.locator('.ovf-workbench .ovf-store-search input').click();
  await expect(panel).toHaveCount(0);
  await expect(bell).toHaveAttribute('aria-expanded', 'false');
});

test('Framework notifications from navigation keep the workspace and layout controls', async ({ page }) => {
  await fixture(page);
  await page.goto('/app?view=workspace');
  await page.getByRole('button', { name: 'Mở thanh điều hướng' }).click();
  const nav = page.locator('#workbench-nav');
  await nav.getByRole('button', { name: 'Thông báo', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Thông báo' })).toBeVisible();
  await expect(page.locator('.dv-tab').filter({ hasText: 'Thông báo' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Đặt lại bố cục', exact: true }).click();
  await expect(page.locator('.ovf-work-page:visible')).toHaveCount(1);
  await expect(page.locator('.dv-tab:visible')).toHaveCount(0);
});

test('Store website editor keeps its draft through account, preview, and responsive changes', async ({ page }) => {
  await fixture(page);
  const saved = [];
  await page.route('**/api/site-content/page**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: saved });
    const body = route.request().postDataJSON();
    const row = { key: 'thu-nghiem', version: 1, payload: body.payload };
    saved.push(row);
    return route.fulfill({ json: row });
  });
  await page.goto('/website');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const editor = page.getByRole('region', { name: 'Soạn nội dung' });
  const preview = page.getByRole('region', { name: 'Bản xem trực tiếp' });
  await editor.getByLabel('Đường dẫn / mã').fill('thu-nghiem');
  await editor.getByLabel('Tiêu đề', {exact:true}).fill('Trang thử');
  await editor.getByLabel('Nội dung khối 1').fill('Bản nháp mới');
  await expect(preview.getByText('Bản nháp mới')).toBeVisible();
  await page.locator('.session-pill').click();
  await expect(page.getByRole('dialog', { name: 'Tài khoản của tôi' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor.getByLabel('Tiêu đề', {exact:true})).toHaveValue('Trang thử');
  await page.getByRole('button', { name: 'Xem trước', exact:true }).click();
  await expect(editor).toBeHidden();
  await preview.getByRole('button', { name: 'Xem trên điện thoại' }).click();
  expect((await preview.locator('.site-sheet').boundingBox()).width).toBeLessThanOrEqual(360);
  await page.getByRole('button', { name: 'Sửa nội dung' }).click();
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  await page.setViewportSize({width:375,height:750});
  await expect(preview).toBeHidden();
  await expect(editor).toBeVisible();
  expect(await page.locator('.ovf-section').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await editor.getByRole('button', { name: 'Nhân bản' }).first().click();
  await expect(editor.getByLabel('Nội dung khối 2')).toHaveValue('Bản nháp mới');
  await editor.getByRole('button', { name: 'Xóa khối' }).first().click();
  await page.getByRole('button', { name: 'Xem trước', exact:true }).click();
  await expect(preview.getByText('Bản nháp mới')).toBeVisible();
  await page.getByRole('button', { name: 'Lưu bản nháp', exact:true }).click();
  await expect(page.locator('.ovf-site-success')).toContainText('Đã lưu bản nháp');
  expect(saved[0].payload.title).toBe('Trang thử');
});

test('Store aliases use the home view, preserve Back and reload, and respect the current role', async ({ page }) => {
  const state = await fixture(page);
  state.organizations[0].roles = ['viewer'];
  await page.goto('/apps');
  const tabs = page.getByRole('navigation', { name: 'Trang chủ OpenViệt' });
  const mine = page.locator('.eco-filters').getByRole('button',{name:'Ứng dụng của tôi'});
  await expect(tabs.getByRole('link',{name:'Khám phá'})).toHaveAttribute('aria-current','page');
  await expect(mine).toHaveAttribute('aria-pressed','true');
  await expect(page).toHaveURL(new URL('/', page.url()).href);
  await expect(tabs.getByRole('link', {name: /Quản lý|Website/})).toHaveCount(0);
  await expect(page.locator('.ovf-my-apps a[href="/website"]')).toHaveCount(0);
  await page.reload();
  await expect(mine).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('heading', { name: 'Ứng dụng của bạn' })).toBeVisible();
  await tabs.getByRole('link', {name:'Cá nhân'}).click();
  await expect(page.getByRole('heading', {name:'Cổng cá nhân'})).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Ứng dụng của bạn' })).toBeVisible();
  await tabs.getByRole('link', {name:'Khám phá'}).click();
  await expect(page.getByRole('region', {name:'Trang chủ Framework'})).toBeVisible();
  await expect(page).toHaveURL(new URL('/', page.url()).href);
  expect(state.requests.some(r => r.path.startsWith('/api/admin/') || r.path === '/api/marketplace/status')).toBe(false);
});

test('Store ecosystem lists all products, filters and opens Website & Portal in place', async ({page}) => {
  await fixture(page);
  await page.goto('/');
  const eco = page.getByRole('region',{name:'Hệ sinh thái OpenViệt'});
  await expect(page.locator('.ovf-ecosystem')).toHaveCount(1);
  await expect(page.getByRole('heading',{name:/^(Ứng dụng OpenViệt|Tiện ích làm việc)$/})).toHaveCount(0);
  await expect(eco).toBeInViewport();
  const titles = await eco.locator('strong').allTextContents();
  expect(titles).toEqual(expect.arrayContaining(['OpenViệt Framework','OpenViệt AI','OpenViệt GIS','OpenViệt ERP','Website & Portal']));
  expect(new Set(titles).size).toBe(titles.length);
  await eco.getByRole('button',{name:/^Tiện ích/}).click();
  await expect(eco.getByText('Website & Portal')).toHaveCount(0);
  const apps = eco.getByRole('button',{name:/^Ứng dụng( \d+)?$/});
  await apps.click();
  await eco.getByRole('button',{name:'Chi tiết Website & Portal'}).click();
  const detail = page.locator('[data-detail="website"]');
  await expect(detail.getByText('Thiết kế trang')).toBeVisible();
  await expect(detail.getByText('Tải xuống')).toHaveCount(0);
  await detail.getByRole('button',{name:'Quay lại'}).click();
  await expect(apps).toHaveAttribute('aria-pressed','true');
  await eco.getByRole('button',{name:'Truy cập Website & Portal'}).click();
  await expect(page.getByRole('region',{name:'Soạn nội dung'})).toBeVisible();
  await expect(page).toHaveURL(new URL('/', page.url()).href);
});

test('Store ecosystem lets viewers discover Website & Portal without editor access', async ({page}) => {
  const state = await fixture(page);
  state.organizations[0].roles = ['viewer'];
  await page.setViewportSize({width:375,height:752});
  await page.goto('/');
  const eco = page.locator('.ovf-ecosystem');
  await expect(eco.getByText('Website & Portal')).toBeVisible();
  expect(await eco.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(eco.getByRole('button',{name:'Truy cập Website & Portal'})).toHaveCount(0);
  await page.getByRole('searchbox',{name:'Tìm ứng dụng'}).fill('website');
  await page.getByRole('button',{name:'Chi tiết Website & Portal'}).click();
  const detail = page.locator('[data-detail="website"]');
  await expect(detail.getByText(/Cần quyền quản trị tổ chức/)).toBeVisible();
  await expect(detail.getByRole('button',{name:'Mở Website & Portal'})).toHaveCount(0);
  expect(state.requests.some(r => r.path.startsWith('/api/site-content'))).toBe(false);
});

test('Website & Portal opens from My apps on mobile', async ({page}) => {
  await page.setViewportSize({width:375,height:752});
  await fixture(page);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Trang chủ OpenViệt' });
  await expect(nav).toBeVisible();
  await expect(nav.locator('a[href="/website"]')).toHaveCount(0);
  await expect(nav.getByRole('link',{name:/Của tôi|Ứng dụng của tôi/})).toHaveCount(0);
  const eco = page.locator('.ovf-ecosystem');
  const mine = eco.getByRole('button',{name:'Ứng dụng của tôi',exact:true});
  await mine.click();
  await expect(mine).toHaveAttribute('aria-pressed','true');
  await expect(eco.locator('.ovf-my-apps')).toBeVisible();
  await expect(eco.locator('.eco-grid')).toHaveCount(1);
  await expect(eco.locator('.eco-card[data-tone="website"]')).toHaveCount(1);
  await eco.getByRole('button',{name:/^Tiện ích/}).click();
  await expect(mine).toHaveAttribute('aria-pressed','false');
  await expect(eco.locator('.ovf-my-apps')).toHaveCount(0);
  await mine.click();
  await page.getByRole('searchbox',{name:'Tìm ứng dụng'}).fill('Website');
  const tile = page.getByRole('link',{name:'Mở Website & Portal',exact:true});
  await expect(tile).toHaveCount(1);
  await tile.click();
  await expect(page.getByRole('region',{name:'Soạn nội dung'})).toBeVisible();
  await page.goBack();
  await expect(tile).toBeVisible();
});

test('one account photo follows the user across home, Demo, refresh and organization switch', async ({page}) => {
  const state = await fixture(page);
  const pill = page.locator('.session-pill');
  const dialog = page.getByRole('dialog', {name:'Tài khoản của tôi'});
  const edit = dialog.getByRole('button', {name:'Đổi ảnh đại diện'});
  const file = dialog.getByLabel('Tệp ảnh đại diện');
  await page.goto('/');
  await pill.click();
  await edit.click();
  await file.setInputFiles({name:'bad.png', mimeType:'image/png', buffer:Buffer.from('bad')});
  await expect(dialog.getByText('Không đọc được ảnh này.', {exact:false})).toBeVisible();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 240;
    const ctx = canvas.getContext('2d');
    const fill = ctx.createLinearGradient(0,0,320,240);
    fill.addColorStop(0,'#093397'); fill.addColorStop(1,'#78e9ec');
    ctx.fillStyle = fill; ctx.fillRect(0,0,320,240);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(160,100,45,0,2*Math.PI); ctx.fill();
    ctx.beginPath(); ctx.arc(160,245,88,0,2*Math.PI); ctx.fill();
    return canvas.toDataURL().split(',')[1];
  });
  await file.setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await dialog.getByLabel('Thu phóng ảnh').press('ArrowRight');
  await dialog.locator('canvas').press('ArrowLeft');
  expect(state.avatar.jpeg).toBeNull();
  await page.setViewportSize({width:360,height:740});
  expect(await dialog.locator('.account-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.route('**/api/identity/avatar?revision=*', route => route.fulfill({status:502,body:'upstream unavailable'}), {times:2});
  await dialog.getByRole('button',{name:'Lưu ảnh'}).click();
  await expect(dialog.getByRole('alert')).toContainText('HTTP 502');
  await expect(dialog.locator('canvas')).toBeVisible();
  await dialog.getByRole('button',{name:'Lưu ảnh'}).click();
  await expect(edit.locator('img')).toBeVisible();
  expect(await edit.locator('img').evaluate(async img => {await img.decode(); return [img.naturalWidth,img.naturalHeight];})).toEqual([256,256]);
  const src = 'data:image/jpeg;base64,' + state.avatar.jpeg;
  expect(src.startsWith('data:image/jpeg;base64,/9j/')).toBeTruthy();
  await page.setViewportSize({width:1360,height:860});
  await page.keyboard.press('Escape');
  await expect(pill.locator('img')).toHaveAttribute('src',src);
  await page.goto('/app?app=demo');
  await expect(pill.locator('img')).toHaveAttribute('src',src);
  await page.reload();
  await expect(pill.locator('img')).toHaveAttribute('src',src);
  await page.getByRole('button',{name:'Chọn tổ chức',exact:true}).click();
  await page.getByRole('button',{name:'Tổ chức Beta',exact:true}).click();
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Beta');
  await expect(pill.locator('img')).toHaveAttribute('src',src);
  await pill.click();
  await edit.click();
  await dialog.getByRole('button',{name:'Gỡ ảnh',exact:true}).click();
  await dialog.getByRole('button',{name:'Xác nhận gỡ'}).click();
  await expect(edit.locator('img')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(pill.locator('img')).toHaveCount(0);
  expect(state.avatar).toEqual({revision:2,jpeg:null});
});

const profileButton = (page, name) => page.getByRole('button', {name,exact:true});
async function startPhoto(page) {
  await page.goto('/account');
  await profileButton(page,'Đổi ảnh đại diện').click();
  const jpeg = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
  await page.getByLabel('Tệp ảnh đại diện').setInputFiles({name:'sample.jpg',mimeType:'image/jpeg',buffer:Buffer.from(jpeg,'base64')});
  await expect(page.locator('.photo-editor canvas')).toBeVisible();
}

test('a late photo response preserves the new name draft', async ({page}) => {
  await fixture(page);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/identity/avatar?revision=*', async route => {
    await gate;
    await route.fulfill({json:{revision:1, jpeg:route.request().postDataBuffer().toString('base64')}});
  });
  await startPhoto(page);
  const event = page.waitForRequest('**/api/identity/avatar?revision=*');
  await profileButton(page,'Lưu ảnh').click();
  await event;
  await profileButton(page,'Sửa tên hiển thị').click();
  await page.locator('#account-display-name').fill('Tên đang viết');
  release();
  await expect(page.locator('.org-avatar img')).toBeVisible();
  await expect(page.locator('#account-display-name')).toHaveValue('Tên đang viết');
});

test('a lost photo confirmation retries the same bytes and revision exactly once', async ({page}) => {
  const state = await fixture(page);
  const attempts = [];
  await page.route('**/api/identity/avatar?revision=*', async route => {
    const data = route.request().postDataBuffer().toString('base64');
    attempts.push([route.request().url(), data]);
    if (attempts.length === 1) {
      state.avatar = {revision:1, jpeg:data};
      return route.abort('failed');
    }
    return route.fulfill({json:state.avatar});
  });
  await startPhoto(page);
  await profileButton(page,'Lưu ảnh').click();
  await expect(page.locator('.org-avatar img')).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(page.locator('.photo-editor')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('work sender and recipient use readable names without exposing identity keys', async ({page}) => {
  const state = await fixture(page);
  state.account_name = {display_name:'Đỗ An',revision:1};
  const doc = {app:'demo',name:'Claim',label:'Phiếu',fields:[],version:1};
  const row = {id:'a1',document_id:TENANT_C,app:'demo',doctype:'Claim',body:'Việc',doc_no:'KS-1',
    status:'draft',created_at:new Date().toISOString(),created_by:state.organizations[0].user_id,assignee_user_id:state.organizations[0].user_id};
  const reply = json => route => route.fulfill({json});
  await page.route('**/api/apps',reply([{id:'demo',label:'Demo',version:1,dependencies:[],doctypes:[doc]}]));
  await page.route('**/api/doctypes',reply([doc]));
  await page.route('**/api/events',route=>route.fulfill({status:204}));
  await page.route('**/api/work-queue?sent=false',reply([row]));
  await page.route('**/api/work-queue?sent=true',reply([{...row,id:'a2',assignee_user_id:'identity:other',assignee_name:'Đinh Bình'}]));
  await page.route('**/api/docs/demo/Claim/'+TENANT_C,reply({...row,id:TENANT_C,version:1,data:{title:'Tên mẫu'}}));
  await page.goto('/');
  await expect(page.locator('.session-pill')).toContainText('Đỗ An');
  await profileButton(page,'Mở Việc của tôi').click();
  await expect(page.locator('.wh-detail')).toContainText('Đỗ An');
  await page.getByRole('button',{name:/Đã gửi/}).first().click();
  await expect(page.locator('.wh-detail')).toContainText('Đinh Bình');
  await expect(page.locator('.wh-detail')).not.toContainText('identity:');
});

test('name before first explicit save is stable across organizations', async ({page}) => {
  const state = await fixture(page);
  state.organizations[0].display_name='An';
  state.organizations[1].display_name='Mai';
  await page.goto('/');
  await expect(page.locator('.session-pill')).toContainText('Người dùng thử');
  await profileButton(page,'Chọn tổ chức').click();
  await profileButton(page,'Tổ chức Beta').click();
  await expect(page.locator('.wh-org')).toHaveText('Tổ chức Beta');
  await expect(page.locator('.session-pill')).toContainText('Người dùng thử');
});

test('profile accepts 200 Unicode code points and rejects 201 without silent truncation', async ({page}) => {
  const state = await fixture(page);
  await page.goto('/account');
  await profileButton(page,'Sửa tên hiển thị').click();
  const input = page.locator('#account-display-name');
  const value = 'ễ'.repeat(199) + '𠮷';
  await input.fill(value+'A');
  await expect(profileButton(page,'Lưu tên')).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('200');
  await input.fill(value);
  await profileButton(page,'Lưu tên').click();
  await expect(page.locator('.org-profile strong')).toHaveText(value);
  expect(state.account_name.display_name).toBe(value);
});

test('dark home keeps the selected rail item legible and the whole AI artwork aligned', async ({ page }) => {
  const state = await fixture(page);
  await page.addInitScript(() => {
    localStorage.setItem('ovf:appearance:v1','dark');
    localStorage.setItem('openviet.store.motionPaused','true');
  });
  await page.setViewportSize({width:1920,height:930});
  await page.goto('/');
  const home = page.locator('.wb-activity .wb-rail-btn.is-active');
  await expect(home).toHaveCSS('color', 'rgb(151, 206, 255)');
  await page.getByRole('button',{name:'Hiện OpenViệt AI',exact:true}).click();
  const art = page.locator('.ovf-promo [data-art=assistant]');
  await expect(art).toBeVisible();
  await expect(page.locator('.ovf-store-hero .ovf-slide-frame')).toHaveCount(1);
  const choose = page.locator('.wh-org');
  await choose.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Tổ chức Alpha',exact:true}).click();
  await expect(choose).toHaveAttribute('aria-expanded','false');
  await choose.click();
  await page.locator('.ovf-store-search input').click();
  await expect(choose).toHaveAttribute('aria-expanded','false');
  expect(state.requests.filter(r => r.path.endsWith('/session'))).toHaveLength(0);
  for (const width of [1920,1360,390]) {
    await page.setViewportSize({width,height:930});
    const dimensions = await art.evaluate(node => [node, ...node.children].map(el => [el.clientWidth,el.clientHeight]));
    const [[w,h],img,svg] = dimensions;
    expect(img).toEqual(svg);
    expect(img[0]).toBeLessThanOrEqual(w);
    expect(img[1]).toBeLessThanOrEqual(h);
    expect(Math.abs(img[0] - img[1]*2)).toBeLessThanOrEqual(2);
  }
});

test('Team chat shares one rail with AI, remembers the bubble and keeps text out of layout storage', async ({page})=>{
  await fixture(page);
  const everyone='00000000-0000-0000-0000-000000000000';
  const member='identity:browser-user';
  const rooms=[{id:everyone,name:'Kênh chung',members:null,unread:1}];
  const messages=[{seq:1,room:everyone,sender:'u2',name:'Minh An',text:'Xin chào cả nhóm!',sent:new Date().toISOString()}];
  await page.route('**/api/team-chat**',r=>{
    const req=r.request();
    if(req.method()==='GET'){
      const room=new URL(req.url()).searchParams.get('room');
      return r.fulfill({json:{rooms,messages:messages.filter(m=>m.room===room),people:[{user_id:'u2',name:'Minh An'}]}});
    }
    const p=req.postDataJSON();
    if(p.action==='create')rooms.push({...p,unread:0,members:[member,...p.members]});
    if(p.action==='send')messages.push({...p,seq:2,sender:member,sent:new Date().toISOString()});
    if(p.action==='seen')rooms.find(x=>x.id===p.room).unread=0;
    return r.fulfill({status:204});
  });
  const btn=name=>page.getByRole('button',{name,exact:true});
  const chat=page.locator('.tc-panel');
  await page.goto('/');
  await expect(chat).toBeHidden();
  await expect(btn('Chat nhóm')).toContainText('1');
  await btn('Chat nhóm').click();
  await expect(chat).toContainText('Xin chào cả nhóm!');
  await expect(btn('Chat nhóm')).not.toContainText('1');
  await page.getByLabel('Nhắn tin',{exact:true}).fill('Bản nháp 320');
  await btn('OpenViet AI').click();
  await expect(chat).toBeHidden();
  await expect(page.locator('.ovf-assistant-rail')).toBeVisible();
  await btn('Chat nhóm').click();
  await expect(page.locator('.ovf-assistant-rail')).toBeHidden();
  await expect(page.getByLabel('Nhắn tin',{exact:true})).toHaveValue('Bản nháp 320');
  await btn('Tạo nhóm riêng').click();
  await page.getByLabel('Tên nhóm',{exact:true}).fill('Đội khảo sát');
  await chat.getByRole('button',{name:/Minh An/}).click();
  await chat.getByRole('button',{name:/Tạo nhóm ·/}).click();
  await expect(chat).toContainText('Đội khảo sát');
  await page.getByLabel('Nhắn tin',{exact:true}).fill('Bản vẽ mới 576');
  await page.getByLabel('Nhắn tin',{exact:true}).press('Enter');
  await expect(chat).toContainText('Bản vẽ mới 576');
  await page.reload();
  await expect(chat).toContainText('Bản vẽ mới 576');
  await expect(chat).toContainText('Đội khảo sát');
  await btn('Dùng bóng chat').click();
  await btn('Thu thành bóng chat').click();
  const bubble=btn('Mở bóng chat');
  const pos=await bubble.boundingBox();
  await page.mouse.move(pos.x+20,pos.y+20);
  await page.mouse.down();await page.mouse.move(240,280,{steps:5});await page.mouse.up();
  await expect(bubble).toBeVisible();
  await page.reload();
  await expect(bubble).toBeVisible();
  expect((await bubble.boundingBox()).x).toBeLessThan(260);
  await page.setViewportSize({width:390,height:780});
  await bubble.click();
  await expect(chat).toContainText('Bản vẽ mới 576');
  expect((await chat.boundingBox()).width).toBeLessThanOrEqual(390);
  await btn('Ghim bên phải').click();
  await btn('Đóng Chat nhóm').click();
  await page.reload();
  await expect(page.locator('.ovf-store')).toBeVisible();
  await expect(chat).toBeHidden();
  await expect(bubble).toBeHidden();
  const prefs=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('ovf:side:')).map(k=>localStorage.getItem(k)).join(''));
  expect(prefs).not.toContain('Bản vẽ mới');
  expect(prefs).not.toContain('Bản nháp');
});

test('AI stays on the right of Cloud and home without creating docks, including old links and reload', async ({page}) => {
  await fixture(page);
  await page.route('**/api/cloud/files**', route => route.fulfill({json:{items:[]}}));
  await page.goto('/');
  const button = name => page.getByRole('button',{name,exact:true});
  const input = page.getByLabel('Nhập lệnh AI');
  const rail = page.getByRole('complementary',{name:'OpenViệt AI'});
  await expect(page.locator('.ovf-store')).toBeVisible();
  await expect(button('OpenViet AI')).toHaveAttribute('aria-pressed','false');
  await expect(rail).toBeHidden();
  await button('OpenViet AI').click();
  await expect(button('OpenViet AI')).toHaveAttribute('aria-pressed','true');
  await expect(input).toBeFocused();
  await input.fill('Lệnh chưa gửi');
  await button('OpenViet AI').click();
  await expect(button('OpenViet AI')).toHaveAttribute('aria-pressed','false');
  await expect(rail).not.toBeVisible();
  await button('Truy cập OpenViệt AI').click();
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Lệnh chưa gửi');
  await expect(button('OpenViet AI')).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('.ovf-workbench')).toHaveCount(1);
  await expect(page.locator('.ovf-dockview')).toHaveCount(0);
  await input.fill('Bản nháp trợ lý');
  await button('OpenVietCloud').click();
  await expect(page).toHaveURL(/\/cloud$/);
  await expect(button('OpenVietCloud')).toHaveAttribute('aria-pressed','true');
  await expect(button('Quay lại')).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'OpenViệt Cloud'})).toBeVisible();
  await expect(page.locator('.ovf-dockview')).toHaveCount(0);
  await expect(input).toHaveValue('Bản nháp trợ lý');
  const [main,side] = await Promise.all([page.locator('#workbench-main').boundingBox(),rail.boundingBox()]);
  expect(main.x + main.width).toBeLessThanOrEqual(side.x + 1);
  await page.getByPlaceholder('Tìm theo tên tệp').fill('Dự án');
  await button('OpenVietCloud').click();
  await expect(page.getByPlaceholder('Tìm theo tên tệp')).toHaveValue('Dự án');
  await page.goBack();
  await expect(input).toHaveValue('Bản nháp trợ lý');
  await page.goForward();
  await expect(page).toHaveURL(/\/cloud$/);
  await page.reload();
  await expect(rail).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(page.getByRole('region',{name:'Kho tệp dùng chung'})).toBeVisible();
  await button('Tài khoản của tôi').click();
  await expect(page.getByRole('dialog',{name:'Tài khoản của tôi'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/cloud$/);
  await page.goto('/app?view=workspace&panel=assistant');
  await expect(page).toHaveURL(new URL('/',page.url()).href);
  await expect(input).toBeVisible();
  await expect(page.locator('.ovf-dockview')).toHaveCount(0);
  await button('Mở trang chủ').click();
  await expect(page.getByRole('region',{name:'Trang chủ Framework'})).toBeVisible();
  await button('Mở Việc của tôi').click();
  await expect(page).toHaveURL(/\/work$/);
  await expect(button('Mở Việc của tôi')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.ovf-dockview')).toHaveCount(0);
  await expect(rail).toBeVisible();
  await button('Thu gọn trợ lý').click();
  await page.reload();
  await expect(page.getByRole('region',{name:'Việc của tôi'})).toBeVisible();
  await expect(rail).toBeHidden();
  await expect(page.locator('.ovf-dockview')).toHaveCount(0);
});

test('Cloud resumes verified file blocks after refresh, pause and an acknowledgement lost in transit',async({page})=>{
  await fixture(page);
  const bytes=Buffer.alloc(9*1024*1024,41);
  const block=4194304;
  const file={name:'Raster.tif',mimeType:'image/tiff',buffer:bytes};
  const ops=[],parts=[],items=[];
  let next=0,first=true,hold=true;
  await page.route('**/api/cloud/drive**',async r=>{
    const req=r.request(),path=new URL(req.url()).pathname;
    if(req.method()==='GET')return r.fulfill({json:{items,max_bytes:1073741824,part_bytes:block,quota:2147483648,organization_quota:8589934592,
      usage:{used:0,reserved:0,organization_used:0,organization_reserved:0,organization_count:0}}});
    if(path.endsWith('/finish')){
      expect(next).toBe(3);
      items.push({id:ops[0],name:file.name,content_type:file.mimeType,size:bytes.length,owned:true,readers:[],parent:null,modified:new Date().toISOString(),revision:1});
      return r.fulfill({status:204});
    }
    if(req.method()==='POST'){
      const manifest=req.postDataJSON();
      expect(manifest.hashes).toHaveLength(3);
      expect(manifest.size).toBe(bytes.length);
      ops.push(path.split('/').at(-1));
      return r.fulfill({json:{next,complete:false}});
    }
    const i=Number(path.split('/').at(-1));
    expect(i).toBe(next);
    expect(req.postDataBuffer().equals(bytes.subarray(i*block,(i+1)*block))).toBe(true);
    parts.push(i);next++;
    if(first){first=false;return r.abort();}
    while(hold)await new Promise(resolve=>setTimeout(resolve,40));
    return r.fulfill({json:{next,complete:false}});
  });
  await page.goto('/cloud');
  const btn=name=>page.getByRole('button',{name,exact:true});
  const choose=async()=>{
    await expect(btn('Tải lên')).toBeEnabled();
    await page.getByLabel('Tải tệp trực tiếp').setInputFiles(file);
  };
  await expect(page.getByText('Tối đa 1 GiB mỗi tệp')).toBeVisible();
  await choose();
  await expect(page.getByText(/Đang kết nối lại/)).toBeVisible();
  await page.reload();
  await choose();
  await expect.poll(()=>next).toBe(2);
  try{await btn('Tạm dừng').click();}finally{hold=false;}
  await expect(page.getByText(/Đã tạm dừng/)).toBeVisible();
  expect(parts).toEqual([0,1]);
  await btn('Tiếp tục').click();
  await expect(btn(file.name)).toBeVisible();
  expect(parts).toEqual([0,1,2]);
  expect(new Set(ops).size).toBe(1);
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('ovf:upload:')))).toEqual([]);
});

async function driveFixture(page){
  await fixture(page);
  const row=(id,name,fields={})=>({id,name,parent:null,folder:false,modified:'2026-12-12T18:10:02Z',content_type:'text/plain',readers:[],owned:true,size:12480,revision:1,trashed:false,organization:false,...fields});
  const folder={folder:true,content_type:'',size:0};
  const items=[row('f','Hồ sơ',folder),row('g','Dự án',folder),row('child','Dự án',{...folder,parent:'f'}),
    row('pdf','Báo cáo.pdf',{content_type:'application/pdf'}),row('img','Bản đồ.jpg',{content_type:'image/jpeg'}),
    row('txt','Tài liệu.txt'),row('x','Dự toán.xlsx'),row('public','Chung.txt',{owned:false,organization:true}),row('private','Riêng.txt',{owned:false})];
  const state={items,ops:[],fail:'',actions:[],pdf:null};
  await page.route('**/api/admin/users',r=>r.fulfill({json:[{user_id:'test-minh',display_name:'Nguyễn Minh',email:'minh@example.test',status:'active'}]}));
  await page.route('**/api/cloud/drive**',async r=>{
    const req=r.request(),url=new URL(req.url());
    if(url.pathname.endsWith('/pdf/download'))return r.fulfill({body:state.pdf,contentType:'application/pdf'});
    if(url.pathname.endsWith('download'))return r.fulfill({body:'Văn bản mẫu',contentType:'text/plain'});
    if(req.method()==='GET'){
      if(state.fail==='list'){state.fail='';return r.abort();}
      return r.fulfill({json:{items,max_bytes:5242880,quota:262144000}});
    }
    if(url.pathname.endsWith('/actions')){
      const {id,revision,change}=req.postDataJSON();
      const item=items.find(i=>i.id===id);
      state.actions.push({id,change});
      if(state.fail===id||revision!==item.revision)return r.fulfill({status:409,json:{message:'stale revision'}});
      item.revision++;
      if(change.action==='move')item.parent=change.parent;
      if(change.action==='share')item.readers=change.readers;
      if(change.action==='trash')item.trashed=true;
      if(change.action==='restore'){item.trashed=false;item.parent=null;}
      return r.fulfill({status:204});
    }
    const id=url.searchParams.get('operation'),parent=url.searchParams.get('parent');
    const name=decodeURIComponent(req.headers()['x-filename-utf8']);
    state.ops.push(id);
    if(state.fail==='upload'){state.fail='';return r.abort();}
    if(!items.some(i=>i.id===id))items.push(row(id,name,{parent}));
    return r.fulfill({status:201});
  });
  await page.goto('/cloud');
  const btn=name=>page.getByRole('button',{name,exact:true});
  await expect(btn('Báo cáo.pdf')).toBeVisible();
  return {state,btn};
}

test('Cloud recovery distinguishes a failed refresh from an uncertain upload and reuses the operation',async({page})=>{
  const {state,btn}=await driveFixture(page);
  const add=name=>page.getByLabel('Tải tệp trực tiếp').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from('X')});
  await btn('Hồ sơ').click();
  await page.getByLabel('Tìm theo tên tệp').fill('Báo cáo');
  await expect(btn('Báo cáo.pdf')).toBeVisible();
  await expect(page.locator('.ov-search-scope')).toContainText('Tệp của tôi / Hồ sơ');
  state.fail='list';await add('Tệp A.txt');
  await expect(btn('Tải lại danh sách')).toBeVisible();
  await expect(btn('Tải lên')).toBeDisabled();
  await btn('Tải lại danh sách').click();
  await expect(btn('Tệp A.txt')).toBeVisible();
  expect(state.ops).toHaveLength(1);
  expect(state.items.at(-1).parent).toBe('f');
  state.fail='upload';await add('Tệp B.txt');
  await btn('Thử tải lại').click();
  await expect(btn('Tệp B.txt')).toBeVisible();
  expect(state.ops[1]).toBe(state.ops[2]);
  await btn('Tệp tổ chức').click();await expect(btn('Chung.txt')).toBeVisible();
  await btn('Được chia sẻ').click();await expect(btn('Riêng.txt')).toBeVisible();
  await expect(btn('Chung.txt')).toHaveCount(0);
  await expect(page.locator('.ov-drive-row input[type=checkbox]')).toHaveCount(0);
});

test('Cloud renders real PDF pages and text locally',async({page})=>{
  const {state,btn}=await driveFixture(page);
  const pdfTab=await page.context().newPage();
  await pdfTab.setContent('<h1>Cloud 123</h1><p style="break-before:page">Trang 2</p>');
  state.pdf=await pdfTab.pdf();await pdfTab.close();
  await btn('Báo cáo.pdf').click();
  await expect(page.locator('canvas[aria-label="Trang 1"]')).toBeVisible();
  await btn('Trang sau').click();
  await expect(page.locator('canvas[aria-label="Trang 2"]')).toBeVisible();
  await btn('Phóng to').click();await expect(page.getByText('125%')).toBeVisible();
  await btn('Đóng xem trước').click();await btn('Tài liệu.txt').click();
  await expect(page.locator('.ov-file-text')).toContainText('Văn bản mẫu');
});

test('Cloud grid, context menu, named sharing, drag moves and partial batch failures',async({page})=>{
  const {state,btn}=await driveFixture(page);
  await btn('Dạng lưới').click();
  await btn('Tài liệu.txt').click({button:'right'});
  await page.getByRole('menuitem',{name:'Chia sẻ',exact:true}).click({timeout:5000});
  await page.getByPlaceholder('Tên, email hoặc mã thành viên').fill('minh');
  await page.getByText('Nguyễn Minh',{exact:true}).click();
  await btn('Lưu').click();
  await expect.poll(()=>state.items.find(i=>i.id==='txt').readers).toEqual(['test-minh']);
  await page.getByLabel('Chọn Tài liệu.txt').check();
  await page.getByLabel('Chọn Báo cáo.pdf').check();
  await btn('Tài liệu.txt').dragTo(btn('Hồ sơ'));
  const picker=page.getByLabel('Thư mục đích');
  await expect(picker).toHaveValue('f',{timeout:4500});
  await expect(picker).toContainText('Tệp của tôi / Hồ sơ / Dự án');
  expect(state.actions).toHaveLength(1);
  await btn('Lưu').click();await expect(btn('Tài liệu.txt')).toHaveCount(0);
  await btn('Hồ sơ').click();
  await page.getByLabel('Chọn Tài liệu.txt').check();
  await page.getByLabel('Chọn Báo cáo.pdf').check();
  state.fail='pdf';
  await btn('Chuyển vào thùng rác').click();
  await page.locator('.ov-drive-edit').getByRole('button',{name:'Chuyển vào thùng rác'}).click();
  await expect(page.locator('.ov-drive .arco-alert')).toContainText('1 mục chưa lưu');
  await expect(btn('Tài liệu.txt')).toHaveCount(0);
  await expect(btn('Báo cáo.pdf')).toBeVisible();
  await btn('Thùng rác').click();
  await page.getByLabel('Chọn tất cả mục của tôi').check();
  await btn('Khôi phục').click();
  await btn('Lưu').click();
  await expect(btn('Tài liệu.txt')).toHaveCount(0);
  await btn('Tệp của tôi').click();
  await expect(btn('Tài liệu.txt')).toBeVisible();
  await page.setViewportSize({width:390,height:820});
  await expect(page.locator('.ov-drive-list')).toHaveAttribute('data-layout','grid');
  expect(await page.locator('.ov-drive-body').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

test('Direct Cloud uploads without a document, restores private files and navigates folders', async ({page})=>{
  await fixture(page);
  const items=[];
  let searches=0;
  await page.route('**/api/search**',r=>{searches++;return r.fulfill({json:{items:[]}});});
  await page.route('**/api/cloud/drive**',async r=>{
    const request=r.request(), url=new URL(request.url());
    if(request.method()==='GET')return r.fulfill({json:{items,max_bytes:5242880,quota:262144000}});
    if(url.pathname.endsWith('actions')){
      const {id,change,revision}=request.postDataJSON();
      if(change.action==='folder')items.push({id,name:change.name,owned:true,folder:true,modified:new Date().toISOString(),content_type:'',readers:[],parent:null,size:0,revision:1});
      else{
        const row=items.find(i=>i.id===id);
        expect(revision).toBe(row.revision++);
        if(change.action==='trash'||change.action==='restore'){row.trashed=change.action==='trash';row.organization=false;row.parent=null;}
        if(change.action==='share')row.organization=change.organization;
      }
      return r.fulfill({status:204});
    }
    expect(request.postDataBuffer().toString()).toBe('test');
    items.push({id:url.searchParams.get('operation'),parent:url.searchParams.get('parent'),name:decodeURIComponent(request.headers()['x-filename-utf8']),content_type:'text/plain',owned:true,readers:[],size:4,modified:new Date().toISOString(),revision:1});
    return r.fulfill({status:201});
  });
  await page.goto('/cloud');
  const btn=name=>page.getByRole('button',{name,exact:true});
  await btn('Thư mục').click();
  await page.getByLabel('Tên mới').fill('Dự án');
  await btn('Lưu').click();
  await btn('Dự án').click();
  await page.getByLabel('Tải tệp trực tiếp').setInputFiles({name:'Kế hoạch.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
  await expect(btn('Kế hoạch.txt')).toBeVisible();
  expect(items[1].parent).toBe(items[0].id);
  expect(searches).toBe(0);
  const menu=async name=>{
    await btn('Thao tác với Kế hoạch.txt').click();
    await page.getByRole('menuitem',{name,exact:true}).click();
  };
  await menu('Chia sẻ');
  await page.getByRole('checkbox',{name:/cả tổ chức/}).check();
  await btn('Lưu').click();
  await expect(page.locator('.ov-drive-row')).toContainText('Tổ chức');
  await btn('Tệp tổ chức').click();
  await menu('Chuyển vào thùng rác');
  await btn('Chuyển vào thùng rác').click();
  await expect(btn('Kế hoạch.txt')).toHaveCount(0);
  await btn('Thùng rác').click();
  await btn('Kế hoạch.txt').click();
  await btn('Lưu').click();
  await expect(btn('Kế hoạch.txt')).toHaveCount(0);
  await page.setViewportSize({width:390,height:820});
  await page.reload();
  await expect(page.locator('.ov-drive-row').filter({hasText:'Kế hoạch.txt'})).toContainText('Riêng tư');
  expect(await page.locator('.ov-drive').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
});

test('Unified assistant distinguishes questions, local data and unavailable apps on home',async({page})=>{
  await fixture(page);
  const sent=[];
  await page.route('**/api/work-queue?sent=false',r=>r.fulfill({json:[
    {id:'todo',doc_no:'T-001',body:'Việc nội bộ',status:'draft'},
  ]}));
  await page.route('**/router/**',r=>{
    if(r.request().url().endsWith('/account'))return r.fulfill({json:{limit:100,remaining:100,ready:true}});
    if(r.request().url().endsWith('/memory'))return r.fulfill({json:{notes:[],history:[],revision:'',saveHistory:false}});
    sent.push(r.request().postDataJSON());
    return r.fulfill({json:{choices:[{message:{content:'Đã nhận câu hỏi'}}]}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'OpenViet AI',exact:true}).click();
  const rail=page.locator('.ovf-assistant-rail');
  const input=rail.getByLabel('Nhập lệnh AI');
  const ask=async text=>{await input.fill(text);await input.press('Enter');};
  await ask('Mở GIS');
  await expect(rail.getByText(/OpenViệt GIS chưa có trong danh sách ứng dụng/)).toBeVisible();
  await ask('Xem hôm nay có việc gì');
  await expect(rail.getByText(/Việc nội bộ/)).toBeVisible();
  await ask('Xem thông báo chưa đọc');
  await expect(rail.getByText(/Có 0 thông báo chưa đọc/)).toBeVisible();
  await ask('Mở https://example.test');
  await expect(rail.getByText(/thay cho đường dẫn/)).toBeVisible();
  expect(sent).toHaveLength(0);
  await ask('Tìm hiểu về Cloud');
  await expect(rail.getByText('Đã nhận câu hỏi')).toBeVisible();
  expect(sent[0].messages).toEqual([{role:'user',content:'Tìm hiểu về Cloud'}]);
  expect(new URL(page.url()).pathname).toBe('/');
});

test('Gateway chat separates free and personal requests and never stores a personal key',async({page})=>{
  await fixture(page);
  const sent=[];
  await page.route('**/router/**',r=>{
    if(r.request().url().endsWith('memory'))return r.fulfill({json:{notes:[],history:[],saveHistory:false,revision:''}});
    if(r.request().url().endsWith('account'))return r.fulfill({json:{limit:100,remaining:100,ready:true,issued:false}});
    sent.push(r.request().postDataJSON());
    return r.fulfill({json:{choices:[{message:{content:'Đã trả lời '+sent.length}}]},headers:{'X-RateLimit-Remaining':'99'}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'OpenViet AI',exact:true}).click();
  const field=page.getByLabel('Nhập lệnh AI',{exact:true});
  await expect(page.getByText(/Còn 100\/100/)).toBeVisible();
  await field.fill('Câu hỏi miễn phí');await field.press('Enter');
  await expect(page.getByText(/Còn 99\/100/)).toBeVisible();
  expect(sent[0].model).toBe('openviet-free');
  expect(sent[0].api_key).toBeUndefined();
  await page.getByLabel('Cài đặt trò chuyện').click();
  await page.getByLabel('Nguồn AI').selectOption('personal');
  await page.getByLabel('Khóa API nhà cung cấp').fill('fixture-key');
  await page.getByLabel('Quay lại trò chuyện').click();
  await field.fill('Câu hỏi cá nhân');await field.press('Enter');
  await expect(page.getByText('Đã trả lời 2')).toBeVisible();
  expect(sent[1].provider).toBe('openrouter');
  expect(sent[1].messages).toEqual([{role:'user',content:'Câu hỏi cá nhân'}]);
  await page.getByLabel('Cài đặt trò chuyện').click();
  await page.getByLabel('Nhà cung cấp AI').selectOption('gemini');
  await expect(page.getByLabel('Khóa API nhà cung cấp')).toHaveValue('');
  expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain('fixture-key');
});

test('Unified assistant routes local tools and remembers only selected Cloud context across reloads',async({page})=>{
  await fixture(page);
  let memory={notes:[],history:[],revision:'',saveHistory:false};
  const sent=[];
  await page.route('**/api/cloud/drive',r=>r.fulfill({json:{items:[],quota:50000,max_bytes:500}}));
  await page.route('**/api/work-queue?sent=false',r=>r.fulfill({json:[
    {id:'todo',doc_no:'T-001',body:'Kiểm tra nội bộ',status:'draft',due_date:'2023-04-15'},
    {id:'done',doc_no:'T-002',body:'Đã xong',status:'submitted'},
  ]}));
  await page.route('**/router/**',r=>{
    const req=r.request();
    if(req.url().endsWith('/account'))return r.fulfill({json:{limit:100,remaining:100,ready:true}});
    if(req.url().endsWith('/memory')){
      if(req.method()==='PUT')memory={...req.postDataJSON(),revision:'next'};
      return r.fulfill({json:memory});
    }
    sent.push(req.postDataJSON());
    return r.fulfill({json:{choices:[{message:{content:'Đây là câu trả lời '+sent.length}}]}});
  });
  const open=()=>page.getByRole('button',{name:'OpenViet AI',exact:true}).click();
  await page.goto('/');await open();
  const rail=page.locator('.ovf-assistant-rail');
  const field=rail.getByLabel('Nhập lệnh AI');
  const submit=async text=>{await field.fill(text);await field.press('Enter');await expect(field).toHaveValue('');};
  await expect(rail.getByRole('textbox')).toHaveCount(1);
  await expect(rail.getByText('Lệnh nhanh')).toHaveCount(0);
  await submit('Tóm tắt việc cần xử lý');
  await expect(rail.getByText(/1 việc cần xử lý · 1 quá hạn/)).toContainText('Kiểm tra nội bộ');
  await submit('Mở Cloud rồi tìm tệp dự toán.xlsx');
  await expect(page.getByPlaceholder('Tìm theo tên tệp')).toHaveValue('dự toán.xlsx');
  await submit('Ghi nhớ: Gọi tôi là Triệu');
  await expect(rail.getByText(/Đã ghi nhớ/)).toBeVisible();
  expect(sent).toHaveLength(0);
  await rail.getByLabel('Bộ nhớ',{exact:true}).click();
  await rail.getByLabel('Lưu 8 lượt chat gần nhất').click();
  await expect(rail.getByLabel('Lưu 8 lượt chat gần nhất')).toBeChecked();
  await rail.getByLabel('Quay lại trò chuyện').click();
  await submit('Giải thích Cloud là gì?');
  await expect(rail.getByText('Đây là câu trả lời 1')).toBeVisible();
  expect(JSON.stringify(sent[0])).toContain('Gọi tôi là Triệu');
  expect(JSON.stringify(sent[0])).not.toContain('dự toán.xlsx');
  expect(JSON.stringify(sent[0])).not.toContain('Kiểm tra nội bộ');
  expect(JSON.stringify(memory)).not.toContain('Kiểm tra nội bộ');
  await expect.poll(()=>memory.history.length).toBe(1);
  await page.reload();
  await expect(rail).toBeVisible();
  await expect(rail.getByText('Đây là câu trả lời 1')).toBeVisible();
  await rail.getByLabel('Bộ nhớ',{exact:true}).click();
  await rail.getByLabel('Quên ghi chú 1').click();
  await expect.poll(()=>memory.notes.length).toBe(0);
  await rail.getByLabel('Quay lại trò chuyện').click();
  await rail.getByLabel('Cài đặt trò chuyện').click();
  await rail.getByLabel('Xóa trò chuyện').click();
  await expect.poll(()=>memory.history.length).toBe(0);
  await submit('Bạn biết gì về tôi?');
  expect(sent[1].messages).toEqual([{role:'user',content:'Bạn biết gì về tôi?'}]);
});

test('Cloud filters loaded files, sorts, downloads and preserves pagination in a small viewport', async ({page}) => {
  await fixture(page);
  await page.setViewportSize({width:390,height:844});
  await page.route('**/api/cloud/providers',route=>route.fulfill({json:[]}));
  const base = {app:'demo',doctype:'Claim',document_id:TENANT_C,created_at:new Date().toISOString(),created_by:'identity:private'};
  const items = [
    {...base,id:'a',filename:'Tệp ảnh.jpg',content_type:'image/jpeg',size_bytes:12},
    {...base,id:'b',filename:'Báo cáo.pdf',content_type:'application/pdf',size_bytes:36},
    {...base,id:'c',filename:'Ảnh 02.png',content_type:'image/png',size_bytes:25},
  ];
  await page.route('**/api/cloud/files**',route=>route.fulfill({json:new URL(route.request().url()).searchParams.has('before')
    ? {items:items.slice(2)} : {items:items.slice(0,2),next:'more'}}));
  await page.route('**/api/attachments/b/download',route=>route.fulfill({body:'test',contentType:'application/pdf'}));
  await page.goto('/cloud');
  await page.getByRole('button',{name:'Tệp ứng dụng',exact:true}).click();
  const rows = page.locator('.ovf-cloud-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).not.toContainText('identity:');
  await page.getByLabel('Sắp xếp tệp').selectOption('size');
  await expect(rows.first()).toContainText('Báo cáo.pdf');
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'Tải xuống Báo cáo.pdf'}).click();
  expect((await download).suggestedFilename()).toBe('Báo cáo.pdf');
  await page.getByLabel('Lọc loại tệp').selectOption('image');
  await expect(rows).toHaveCount(1);
  await page.getByRole('button',{name:'Xem thêm tệp'}).click();
  await expect(rows).toHaveCount(2);
  await page.getByLabel('Sắp xếp tệp').selectOption('name');
  await expect(rows.first()).toContainText('Ảnh 02.png');
  expect(await page.locator('.ovf-welcome').evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('Cloud leaves an application draft intact and AI remains contextual inside the app', async ({page}) => {
  const overview = await demoOverview(page);
  await overview.getByRole('button',{name:'Tạo mới',exact:true}).click();
  await page.getByRole('menuitem',{name:'Ghi chú',exact:true}).click();
  const draft = page.locator('.doc-dialog[open] input[name="title"]:visible');
  await draft.fill('Chưa lưu');
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'OpenVietCloud',exact:true}).click();
  await expect(page).toHaveURL(/\/cloud$/);
  await expect(page.locator('.dv-tab:visible')).toHaveCount(0);
  await expect(page.locator('.ovf-dockview')).toHaveCount(1);
  await page.goBack();
  const resume=async()=>{
    await overview.getByRole('button',{name:'Tạo mới',exact:true}).click();
    await page.getByRole('menuitem',{name:'Ghi chú',exact:true}).click();
    await expect(draft).toHaveValue('Chưa lưu');
  };
  await resume();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'OpenViet AI',exact:true}).click();
  await expect(page).toHaveURL(/app=demo/);
  await expect(page.getByLabel('Nhập lệnh AI')).toBeVisible();
  await resume();
});

test('Gateway chat shows prompts immediately, stops in flight and confirms a multi-step proposal locally',async({page})=>{
  await fixture(page);
  const sent=[];
  let release;
  const hold=new Promise(resolve=>release=resolve);
  await page.route('**/api/work-queue?sent=false',r=>r.fulfill({json:[{id:'A',doc_no:'T-901',body:'Việc nội bộ',status:'draft'}]}));
  await page.route('**/router/**',async r=>{
    if(r.request().url().endsWith('/account'))return r.fulfill({json:{limit:100,remaining:100,ready:true}});
    if(r.request().url().endsWith('/memory'))return r.fulfill({json:{notes:[],history:[],revision:'',saveHistory:false}});
    sent.push(r.request().postDataJSON());
    const n=sent.length;
    if(n===1)await hold;
    const chunk=n===2?{proposal:[{name:'work_summary'},{name:'unread_notifications'}]}:{choices:[{delta:{content:n===1?'Bản cũ':'Hoàn tất'}}]};
    await r.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n'}).catch(()=>{});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'OpenViet AI',exact:true}).click();
  const rail=page.locator('.ovf-assistant-rail');
  const field=rail.getByLabel('Nhập lệnh AI');
  const ask=async text=>{await field.fill(text);await field.press('Enter');};
  await ask('Nói về Hà Nội');
  await expect(rail.getByText('Nói về Hà Nội')).toBeVisible();
  await expect(field).toHaveValue('');
  await expect.poll(()=>sent.length).toBe(1);
  await rail.getByLabel('Dừng',{exact:true}).click();
  await expect(rail.getByText('Đã dừng')).toBeVisible();
  release();
  await ask('Hôm nay có gì cần chú ý?');
  await expect(rail.getByText(/T-901/)).toHaveCount(0);
  await rail.getByText('Chạy 2 bước').click();
  await expect(rail.locator('.ov-ai-step')).toHaveCount(2);
  await expect(rail.getByText(/T-901/)).toBeVisible();
  await ask('Giải thích quang hợp');
  await expect(rail.getByText('Hoàn tất',{exact:true})).toBeVisible();
  await expect(rail.getByText('Phản hồi chưa hoàn tất',{exact:true})).toBeVisible();
  expect(sent[2].messages).toEqual([{role:'user',content:'Giải thích quang hợp'}]);
  expect(sent[2].stream).toBe(true);
  await expect(rail.getByText('Bản cũ')).toHaveCount(0);
});

test('Unified assistant captures a region, reviews uploads and uses verified web sources without provider keys',async({page})=>{
  await fixture(page);
  let legacyRequests=0;
  await page.route('**/api/ai/connection',r=>{legacyRequests++;return r.abort();});
  const sent=[];
  await page.route('**/router/**',r=>{
    if(r.request().url().endsWith('/account'))return r.fulfill({json:{limit:100,remaining:100,ready:true}});
    if(r.request().url().endsWith('/memory'))return r.fulfill({json:{notes:[],history:[],revision:'',saveHistory:false}});
    const data=r.request().postDataJSON();sent.push(data);
    const events=[{choices:[{delta:{content:'**Kết quả** '+(data.kind??'chat')}}]}];
    if(data.kind==='web')events.push({sources:[{url:'https://example.org/',title:'Nguồn mẫu'},{url:'javascript:void(0)',title:'Không hợp lệ'}]});
    return r.fulfill({headers:{'X-RateLimit-Remaining':String(100-sent.length)},contentType:'text/event-stream',body:events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n'});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'OpenViet AI',exact:true}).click();
  const rail=page.locator('.ovf-assistant-rail');
  const field=rail.getByLabel('Nhập lệnh AI');
  const click=label=>rail.getByRole('button',{name:label,exact:true}).click({timeout:8000});
  await click('Chụp vùng');
  await expect(page.getByRole('dialog',{name:'Chọn vùng ảnh'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rail).toBeVisible();
  await click('Chụp vùng');
  await page.mouse.move(120,180);await page.mouse.down();
  await page.mouse.move(415,380,{steps:6});await page.mouse.up();
  await expect(rail.getByLabel('Gỡ ảnh 1')).toBeVisible({timeout:17000});
  await field.fill('Đọc ảnh');
  const oldPanel=rail.locator('.ovf-ai-connection, input[type=password]');
  await expect(oldPanel).toHaveCount(0);
  await click('Cài đặt trò chuyện');
  await expect(rail.getByRole('log')).toBeHidden();
  await expect(field).toBeHidden();
  await expect(rail.getByLabel('Nguồn AI')).toBeDisabled();
  await expect(oldPanel).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(field).toHaveValue('Đọc ảnh');
  await expect(rail.getByLabel('Gỡ ảnh 1')).toBeVisible();
  await expect(rail.getByRole('log')).toBeVisible();
  await field.press('Enter');
  expect(legacyRequests).toBe(0);
  expect(sent).toHaveLength(0);
  await click('Gửi OpenViệt Cloud');
  await expect(rail.getByText('Kết quả image')).toBeVisible();
  expect(sent[0].kind).toBe('image');
  const png=Buffer.from(sent[0].images[0].data,'base64');
  expect(png.readUInt32BE(16)).toBe(295);
  expect(png.readUInt32BE(20)).toBe(200);
  await rail.getByLabel('Chọn tài liệu').setInputFiles({name:'test.csv',mimeType:'text/csv',buffer:Buffer.from('Item,qty\nLotus,321')});
  await expect(rail.getByText('test.csv')).toBeVisible();
  await field.fill('Tính tổng');await field.press('Enter');
  await expect(rail.locator('pre')).toContainText('Lotus,321');
  expect(sent).toHaveLength(1);
  await click('Gửi OpenViệt Cloud');
  await expect(rail.getByText('Kết quả file')).toBeVisible();
  expect(sent[1]).toEqual({kind:'file',prompt:'Tính tổng',excerpt:'Item,qty\nLotus,321'});
  await click('Tìm trên web');await field.fill('Tìm tài liệu');await field.press('Enter');
  await expect(rail.getByRole('link',{name:'1. Nguồn mẫu'})).toHaveAttribute('href','https://example.org/');
  await expect(rail.getByText('Không hợp lệ')).toHaveCount(0);
  expect(sent[2]).toEqual({kind:'web',prompt:'Tìm tài liệu'});
  await click('Tìm trên web');await field.fill('Chào bạn');await field.press('Enter');
  await expect(rail.getByText('Kết quả chat')).toBeVisible();
  expect(sent[3].messages).toEqual([{role:'user',content:'Chào bạn'}]);
  await click('Trả lời lại');
  await expect(rail.getByText('Kết quả chat')).toHaveCount(2);
  await click('Chat mới');
  await expect(rail.locator('.ovf-ai-turn')).toHaveCount(0);
  await click('Lịch sử trò chuyện');await click('Chào bạn');
  await expect(rail.getByText('Kết quả chat')).toHaveCount(2);
  await expect(rail.getByText('Kết quả image')).toHaveCount(0);
  await expect(rail.locator('.ov-chat-text strong')).toHaveCount(2);
});
