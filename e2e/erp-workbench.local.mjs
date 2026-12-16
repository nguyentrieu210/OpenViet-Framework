import {test,expect} from './erp-fixture.mjs';
import {isolatedQaAdmin,isolatedQaUser} from './helpers.mjs';

test('ERP retains the shared shell, draft and navigation width across applications',async({page,request})=>{
 const {token}=isolatedQaAdmin('shared-shell');
 await page.setViewportSize({width:1460,height:780});
 await page.addInitScript(t=>{
   sessionStorage.setItem('ovf:session:token',t);
   localStorage.setItem('ovf:appearance:v1','light');
   localStorage.setItem('ovf:palette:v1','rose');
 },token);
 const errors=[],wrong=[],navigation=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{
   if(r.isNavigationRequest())navigation.push(new URL(r.url()).pathname);
   const p=new URL(r.url()).pathname;
   if(p.startsWith('/api/') && (r.headers()['x-ovf-company'] || p.includes('/erp_core/') || p.includes('/accounting/')))wrong.push(p);
 });
 const res=await request.post('/api/docs/erp_core/Employee',{headers:{Authorization:'Bearer '+token,'Idempotency-Key':crypto.randomUUID()},
   data:{data:{employee_code:'E01',full_name:'Nhân viên A',employment_type:'full_time',active:true}}});
 expect(res.status()).toBe(201);
 await page.goto('/');
 const rail=page.locator('.wb-activity'),nav=page.locator('#workbench-nav');
 const erp=rail.getByRole('button',{name:/Mở OpenVi[eệ]t ERP/});
 await expect(erp).toBeVisible();
 const shell=await page.locator('.ovf-workbench').elementHandle();
 await erp.click();
 await expect(page.locator('.erp-directory')).toBeVisible();
 const modules=nav.locator('.ovf-business-list');
 const resizer=page.getByRole('separator',{name:'Thay đổi chiều rộng điều hướng'});
 await resizer.press('ArrowRight');
 await resizer.press('ArrowRight');
 const w=(await nav.boundingBox()).width;
 for(const m of ['Kho','Khách hàng','Nhân sự']){
   await modules.getByRole('button',{name:m,exact:true}).click();
   await expect(modules.getByRole('button',{name:m,exact:true})).toHaveAttribute('aria-current','page');
   expect((await nav.boundingBox()).width).toBe(w);
 }
 await nav.getByText('Nhân viên',{exact:true}).first().click();
 await page.getByText('Nhân viên A',{exact:true}).first().click();
 const name=page.locator('.document-panel[data-detail]:visible input[name="full_name"]');
 await name.fill('Nội dung chưa lưu');
 await modules.evaluate(n=>n.scrollTop=n.scrollHeight);
 await page.waitForTimeout(200);
 const y=await modules.evaluate(n=>n.scrollTop);
 expect(y).toBeGreaterThan(0);
 await rail.getByRole('button',{name:/Mở Demo App/}).click();
 await expect(nav).toContainText('Demo App');
 await rail.getByRole('button',{name:'Mở trang chủ'}).click();
 await expect(page.locator('.ovf-store:visible')).toBeVisible();
 await erp.click();
 await expect(name).toHaveValue('Nội dung chưa lưu');
 expect((await nav.boundingBox()).width).toBe(w);
 expect(await modules.evaluate(n=>n.scrollTop)).toBe(y);
 await expect(page.locator('.ovf-workbench')).toHaveCount(1);
 expect(await shell.evaluate(el=>el.isConnected)).toBe(true);
 await expect(page.locator('iframe[title="OpenViet ERP"]')).toHaveCount(0);
 await page.screenshot({path:test.info().outputPath('erp-shared-shell.png')});
 await page.goBack();
 await expect(page.locator('.ovf-store:visible')).toBeVisible();
 await page.goForward();
 await expect(name).toHaveValue('Nội dung chưa lưu');
 expect(navigation).toEqual(['/']);
 expect(wrong).toEqual([]);
 expect(errors).toEqual([]);
});

test('Studio keeps the drawing starter label inside one button background',async({page})=>{
 const {token}=isolatedQaAdmin('starter-rose');
 await page.addInitScript(t=>{
   sessionStorage.setItem('ovf:session:token',t);
   localStorage.setItem('ovf:appearance:v1','light');
   localStorage.setItem('ovf:palette:v1','rose');
 },token);
 await page.goto('/studio');
 await page.locator('#workbench-nav').getByRole('button',{name:/DocType Builder/}).click();
 const group=page.getByRole('group',{name:'Tạo từ mẫu'});
 const btn=group.getByRole('button',{name:'Hồ sơ bản vẽ'});
 await expect(btn).toBeVisible();
 expect(await btn.evaluate(node=>[...node.querySelectorAll('span')].every(label=>{
   return getComputedStyle(label).backgroundColor==='rgba(0, 0, 0, 0)' && label.clientHeight<=node.clientHeight;
 }))).toBe(true);
 await group.screenshot({path:test.info().outputPath('studio-rose.png')});
 await btn.click();
 await expect(page.getByLabel('Tên DocType',{exact:true})).toHaveValue('DrawingRegister');
});

test('Company modules and personal pins survive reload and remain isolated', async({page,request})=>{
 const {token}=isolatedQaAdmin('company-modules');
 const headers={Authorization:'Bearer '+token};
 const errors=[];page.on('pageerror',err=>errors.push(err.message));
 await page.addInitScript(t=>{
   sessionStorage.setItem('ovf:session:token',t);
   localStorage.setItem('ovf:appearance:v1','light');
   localStorage.setItem('ovf:palette:v1','rose');
 },token);
 const company=await request.post('/api/accounting/companies',{headers,data:{code:'SMALL',name:'Chi nhánh nhỏ',parent:'OVF-VN',expected_version:null}});
 expect(company.ok()).toBe(true);
 await page.goto('/erp/?app=people');
 const nav=page.locator('#workbench-nav');
 const rows=nav.locator('.wb-module-row');
 const click=async(name,scope=page)=>scope.getByRole('button',{name,exact:true}).click();
 const choose=page.getByRole('combobox',{name:'Công ty',exact:true});
 const settings=async()=>{
   await click('Quản lý công ty');
   await click('Phân hệ',page.getByRole('dialog'));
 };
 const save=async()=>{await click('Lưu phân hệ');await expect(page.getByRole('dialog')).toHaveCount(0)};
 await expect(rows).toHaveCount(13);
 await click('Ghim Kho',nav);
 await expect(rows.first().locator('.nav-btn')).toHaveText('Kho');
 await page.reload();
 await expect(rows.first().locator('.nav-btn')).toHaveText('Kho');
 await expect(rows.first().locator('.wb-module-pin')).toHaveAttribute('aria-pressed','true');
 await choose.selectOption('SMALL');
 await expect(choose).toHaveValue('SMALL');
 await expect(rows.first().locator('.nav-btn')).toContainText('Kế toán');
 await settings();
 await click('Bỏ chọn tất cả');
 await page.getByRole('checkbox',{name:'Kho',exact:true}).check();
 await page.screenshot({path:test.info().outputPath('modules-company.png')});
 await save();
 await expect(rows).toHaveCount(1);
 await expect(rows.first().locator('.nav-btn')).toHaveAttribute('aria-current','page');
 await page.reload();
 await expect(rows).toHaveCount(1);
 await expect(rows.first().locator('.nav-btn')).toHaveText('Kho');
 await click('Mở trang chủ',page.locator('.wb-activity'));
 const shelf=page.locator('.ovf-store:visible .ovf-ecosystem');
 await click('Ứng dụng của tôi',shelf);
 await expect(shelf.locator('.eco-card[data-module]')).toHaveCount(1);
 await page.reload();
 await expect(shelf.locator('.eco-card[data-module=inventory]')).toBeVisible();
 await shelf.getByRole('link',{name:'Mở Kho',exact:true}).click();
 await expect(choose).toHaveValue('SMALL');
 await settings();await click('Bỏ chọn tất cả');
 page.once('dialog',dialog=>dialog.accept());
 await save();
 await expect(rows).toHaveCount(0);
 await expect(page.getByText('Công ty chưa bật phân hệ nào.')).toBeVisible();
 await settings();await click('Chọn tất cả');await save();
 await expect(rows).toHaveCount(13);
 await choose.selectOption('OVF-VN');
 await expect(rows.first().locator('.nav-btn')).toHaveText('Kho');
 await click('Bỏ ghim Kho',nav);
 await expect(rows.first().locator('.nav-btn')).toContainText('Kế toán');
 expect(errors).toEqual([]);
});

test('Store lists ERP modules, respects company choices and opens the selected module in one shell',async({page,request})=>{
 const {token}=isolatedQaAdmin('store-erp');
 const headers={Authorization:'Bearer '+token,'X-OVF-Company':'OVF-VN'};
 const endpoint='/api/erp/modules?company=OVF-VN';
 const configure=await request.put(endpoint,{headers,data:{version:0,enabled:['people','inventory']}});
 expect(configure.ok()).toBe(true);
 expect((await request.put('/api/erp/module-pins?company=OVF-VN',{headers,data:{version:0,pins:['inventory']}})).ok()).toBe(true);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(t=>{
   sessionStorage.setItem('ovf:session:token',t);
   localStorage.setItem('ovf:appearance:v1','light');
 },token);
 await page.goto('/');
 const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
 const store=page.locator('.ovf-store:visible');
 const grid=store.locator('.ovf-ecosystem');
 const cards=grid.locator('.eco-card[data-module]');
 await expect(button('Ứng dụng của tôi',grid)).toBeVisible();
 await expect(button('Chi tiết Kho',grid)).toHaveCount(1);
 await expect(button('Mở Kho',page.locator('.wb-activity'))).toHaveCount(0);
 await expect(button('Truy cập Bán hàng',grid)).toHaveCount(0);
 await button('ERP 13',grid).click();
 await expect(button('ERP 13',grid)).toHaveAttribute('aria-pressed','true');
 await expect(cards).toHaveCount(13);
 await expect(button('Truy cập Kho',grid)).toBeVisible();
 await expect(button('Truy cập Bán hàng',grid)).toHaveCount(0);
 await grid.evaluate(n=>n.scrollIntoView());
 await page.screenshot({path:test.info().outputPath('market-erp.png')});
 await button('Chi tiết Bán hàng',grid).click();
 const info=store.locator('.ovf-store-info');
 await expect(info.getByRole('heading',{name:'Bán hàng',exact:true})).toBeVisible();
 await expect(button('Mở Bán hàng',info)).toHaveCount(0);
 const enable=info.getByRole('button',{name:/^Bật cho /});
 page.once('dialog',d=>d.dismiss());
 await enable.click();
 await expect(enable).toBeVisible();
 page.once('dialog',d=>d.accept());
 await enable.click();
 await expect(button('Mở Bán hàng',info)).toBeVisible();
 await expect.poll(async()=> (await (await request.get(endpoint,{headers})).json()).enabled.sort()).toEqual(['inventory','people','sales']);
 await button('Quay lại',info).click();
 await button('Ứng dụng của tôi',grid).click();
 await expect(cards).toHaveCount(3);
 await expect(cards.first()).toHaveAttribute('data-module','inventory');
 await button('Chi tiết Kho',grid).click();
 await expect(info.getByRole('heading',{name:'Kho',exact:true})).toBeVisible();
 await page.screenshot({path:test.info().outputPath('market-inventory.png')});
 const shell=await page.locator('.ovf-workbench').elementHandle();
 await button('Mở Kho',info).click();
 await expect(page).toHaveURL(/app=openviet_erp&module=inventory/);
 const nav=page.locator('#workbench-nav .ovf-business-list');
 await expect(button('Kho',nav)).toHaveAttribute('aria-current','page');
 expect(await shell.evaluate(el=>el.isConnected)).toBe(true);
 await button('Mở trang chủ',page.locator('.wb-activity')).click();
 await page.getByRole('searchbox',{name:'Tìm ứng dụng',exact:true}).fill('nhan su');
 await button('Truy cập Nhân sự',grid).click();
 await expect(button('Nhân sự',nav)).toHaveAttribute('aria-current','page');
 await page.reload();
 await expect(button('Nhân sự',nav)).toHaveAttribute('aria-current','page');
 expect(errors).toEqual([]);
});

test('Members see disabled modules in the store without an activation action',async({page,request})=>{
 const tenant=crypto.randomUUID();
 const admin=isolatedQaUser('store-admin',tenant,'admin').token;
 const user=isolatedQaUser('store-member',tenant,'editor').token;
 const reply=await request.put('/api/erp/modules?company=OVF-VN',{
   headers:{Authorization:'Bearer '+admin},data:{enabled:['inventory'],version:0}});
 expect(reply.ok()).toBe(true);
 await page.addInitScript(t=>sessionStorage.setItem('ovf:session:token',t),user);
 await page.goto('/');
 const shelf=page.locator('.ovf-store:visible .ovf-ecosystem');
 await expect(shelf.getByRole('button',{name:'Truy cập Kho',exact:true})).toBeVisible();
 await shelf.getByRole('button',{name:'Chi tiết Nhân sự',exact:true}).click();
 const info=page.locator('.ovf-store-info');
 await expect(info).toContainText('Liên hệ quản trị viên');
 await expect(info.getByRole('button',{name:/^(Bật cho|Mở Nhân sự)/})).toHaveCount(0);
});

for(const [theme,palette] of [['light','rose'],['dark','iris'],['light','classic']]){
 test('Attendance dialog shares its surface across fields and actions · '+palette,async({page})=>{
  const {token}=isolatedQaAdmin('attendance-'+palette);
  await page.addInitScript(({token,theme,palette})=>{
    sessionStorage.setItem('ovf:session:token',token);
    localStorage.setItem('ovf:appearance:v1',theme);
    localStorage.setItem('ovf:palette:v1',palette);
  },{token,theme,palette});
  await page.goto('/erp/?app=attendance');
  await page.locator('#workbench-nav').getByText('Nhật ký chấm công',{exact:true}).first().click();
  await page.getByRole('button',{name:/Tạo mới/}).first().click();
  const dialog=page.locator('.doc-dialog[open]:has(.doc-create-form)');
  await expect(dialog.locator('input[name=employee]')).toBeVisible();
  await expect(dialog.locator('input[name=department]')).toBeVisible();
  await expect(page.locator('.ovf-workbench')).toHaveAttribute('data-theme',theme);
  await page.screenshot({path:test.info().outputPath('attendance-'+palette+'.png')});
  const info=await dialog.evaluate(d=>{
    const style=el=>getComputedStyle(el);
    const rect=selector=>d.querySelector(selector).getBoundingClientRect();
    const bare=el=>style(el).backgroundColor==='rgba(0, 0, 0, 0)' && style(el).backgroundImage==='none';
    const footer=rect('.form-actions'),body=rect('.doc-dialog-body');
    return {
      flat:[...d.querySelectorAll('.doc-create-form,.form-fieldset')].every(bare),
      sameInset:Math.abs(rect('header h2').left-rect('.form-grid').left)<1,
      footer:Math.abs(footer.left-body.left)<1 && Math.abs(footer.right-body.right)<1,
      gradient:style(d).backgroundImage.includes('gradient'),
      overflow:d.querySelector('.doc-dialog-body').scrollWidth-d.querySelector('.doc-dialog-body').clientWidth
    };
  });
  expect(info).toEqual({flat:true,sameInset:true,footer:true,gradient:palette!=='classic',overflow:0});
 });
}
