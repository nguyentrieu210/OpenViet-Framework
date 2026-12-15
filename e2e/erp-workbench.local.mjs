import {test,expect} from './erp-fixture.mjs';
import {isolatedQaAdmin} from './helpers.mjs';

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
