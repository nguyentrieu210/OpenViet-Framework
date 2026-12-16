import {test,expect,entry,hosted} from './erp-fixture.mjs';
import {isolatedQaUser} from './helpers.mjs';

test('Module list stays anchored and payroll previews the full formula chain',async({page,request})=>{
 const tenant=crypto.randomUUID(),token=isolatedQaUser('payroll-tester',tenant,'admin').token;
 await page.setViewportSize({width:1330,height:740});
 await page.addInitScript(t=>{sessionStorage.setItem('ovf:session:token',t);localStorage.setItem('ovf:appearance:v1','light')},token);
 const problems=[];page.on('pageerror',e=>problems.push(e.message));
 const res=await request.post('/api/docs/erp_core/Employee',{headers:{Authorization:'Bearer '+token,'Idempotency-Key':crypto.randomUUID()},
   data:{data:{employee_code:'E01',full_name:'Nhân viên A',employment_type:'full_time',active:true}}});
 expect(res.status()).toBe(201);
 await page.goto(entry+'people');
 const nav=page.locator('#workbench-nav');
 const modules=nav.locator('.ovf-business-list');
 await expect(modules).toBeVisible();
 await expect(nav.getByText('Nhân viên',{exact:true}).first()).toBeVisible();
 await page.waitForTimeout(450);
 for(const title of ['Tài sản cố định','Chấm công và nghỉ phép','Kho','Tiền lương']){
   const button=modules.getByRole('button',{name:title,exact:true});
   await button.evaluate(n=>n.scrollIntoView({block:'nearest',behavior:'instant'}));
   await page.waitForTimeout(100);
   const before=await button.boundingBox();
   const scroll=await modules.evaluate(n=>n.scrollTop);
   await button.click();
   await expect(button).toHaveAttribute('aria-current','page');
   await page.waitForTimeout(350);
   expect(Math.abs((await button.boundingBox()).y-before.y)).toBeLessThan(1);
   expect(await modules.evaluate(n=>n.scrollTop)).toBe(scroll);
 }
 await page.screenshot({path:test.info().outputPath('stable-nav.png')});
 await nav.getByText('Phiếu lương',{exact:true}).click();
 await page.getByRole('button',{name:/Tạo mới/}).first().click();
 const form=page.locator('.doc-create-form:visible'),field=name=>form.locator('[name="'+name+'"]');
 await expect(form).toBeVisible();
 await page.waitForTimeout(400);
 await page.screenshot({path:test.info().outputPath('salary-open.png')});
 await expect(field('employee')).toHaveAttribute('aria-expanded','false');
 await expect(form.getByText('Có thể dùng giá trị vừa nhập')).toHaveCount(0);
 await field('employee').fill('E01');
 await form.getByRole('option',{name:/Nhân viên A/}).first().click();
 await field('period').fill('2026-12-01');
 await field('basis').selectOption('Ngày');
 await field('units').fill('22.5');
 for(const [id,amount] of [['rate','300000'],['allowance','500000'],['deduction','200000']]){
   await field(id).fill(amount);await field(id).blur();
 }
 await page.screenshot({path:test.info().outputPath('salary.png')});
 await expect(field('net')).toHaveValue('7.050.000');
 await expect(field('gross')).toHaveValue('7.250.000');
 await expect(field('base')).toHaveValue('6.750.000');
 expect(problems).toEqual([]);
});

test('Journal filters keep source identifiers out of the visible memo',async({page})=>{
 const tenant=crypto.randomUUID(),token=isolatedQaUser('ledger-user',tenant,'admin').token;
 await page.addInitScript(t=>{sessionStorage.setItem('ovf:session:token',t);localStorage.setItem('ovf:appearance:v1','light')},token);
 const rows=['Nhà cung cấp','Khách hàng'].map((name,i)=>({
   tenant_id:tenant,company_code:'OVF-VN',id:crypto.randomUUID(),currency:'VND',entry_no:'JE-'+i,
   memo:'[Kho:'+crypto.randomUUID()+'] STK-00'+i+' · '+(i?'SO-123':'PO-840')+' · '+name,
   posting_date:'2026-12-15',status:'posted',version:2,lines:(i?['131','511','632','156']:['156','331'])
     .map((account_code,n)=>({line_no:n+1,account_code,debit:n%2?'0':'1500',credit:n%2?'1500':'0'}))
 }));
 await page.route('**/api/accounting/journals?*',route=>route.fulfill({json:rows}));
 await page.goto(entry+'accounting');
 await page.locator('#workbench-nav').getByRole('button',{name:'Bút toán nhật ký',exact:true}).click();
 const list=page.getByRole('table',{name:/Danh sách bút toán nhật ký/});
 await expect(list).toContainText('PO-840');
 await expect(list).not.toContainText('[Kho:');
 await page.getByLabel('Nguồn bút toán').selectOption('receivable');
 await expect(list).toContainText('SO-123');
 await expect(list).not.toContainText('PO-840');
 await page.getByLabel('Nguồn bút toán').selectOption('payable');
 await expect(list).not.toContainText('SO-123');
 await page.getByLabel('Tìm bút toán').fill('nha cung cap');
 await expect(list).toContainText('PO-840');
 await page.getByLabel('Tìm bút toán').fill('511');
 await expect(list).toContainText('Không có bút toán phù hợp');
});

test('Period stock and ledger reconcile decimal balances in the selected company',async({page})=>{
 const tenant=crypto.randomUUID();
 const token=isolatedQaUser('period-user',tenant,'admin').token;
 await page.addInitScript(t=>{sessionStorage.setItem('ovf:session:token',t);localStorage.setItem('ovf:appearance:v1','light')},token);
 const scopes=[];
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/erp/inventory/period?*',async route=>{
   scopes.push(route.request().headers()['x-ovf-company']);
   const params=new URL(route.request().url()).searchParams;
   const to=params.get('to'),from=params.get('from');
   const row={warehouse:'HN',item:'VT1',lot_no:'LOT-01',expiry_date:'2020-01-01',shortage:false,mixed_expiry:false,
     opening:'1',received:'2',issued:'1',quantity:'2',opening_value:'10',receipts:'20',cost:'10',value:'20'};
   await route.fulfill({json:{from,to,movements:2,value:'20',rows:[row]}});
 });
 await page.route('**/api/accounting/reports/trial-balance?*',async route=>{
   const params=new URL(route.request().url()).searchParams;
   const a={account_code:'152',account_name:'Vật liệu',net_balance:'17.25',account_type:'asset',currency:'VND'};
   await route.fulfill({json:{tenant_id:tenant,currency_totals:[],grand_debit:null,grand_credit:null,balanced:true,company_code:params.get('company'),as_of:params.get('as_of'),
     rows:[a,{...a,account_code:'156',net_balance:'2.75'},{...a,account_code:'USD1',currency:'USD'}]}});
 });
 await page.goto(entry+'inventory');
 await page.getByText('Nhập xuất tồn',{exact:true}).first().click();
 const period=page.locator('.erp-stock-period:visible');
 await expect(period).toContainText('LOT-01');
 await period.getByLabel('Cảnh báo lô').selectOption('expired');
 await expect(period).toContainText('Quá hạn');
 await period.getByRole('button',{name:'Giá trị (₫)'}).click();
 await expect(period).toContainText('Giá vốn xuất');
 await period.getByLabel('Cảnh báo lô').selectOption('soon');
 await expect(period).toContainText('Không có lô phù hợp');
 await page.goto(entry+'accounting');
 await page.locator('#workbench-nav').getByRole('button',{name:'Đối chiếu kho và sổ cái',exact:true}).click();
 await expect(period.getByRole('checkbox')).toHaveCount(2);
 await period.getByLabel(/152 ·/).check();
 await expect(period).toContainText('Kho − sổ 2,75');
 await period.getByLabel(/156 ·/).check();
 await expect(period).toContainText('Kho − sổ 0');
 await period.getByLabel('Tìm kho, mã hàng, số lô').fill('ZZZ');
 await expect(period).toContainText('Không có lô phù hợp');
 await expect(period).toContainText('Kho − sổ 0');
 await period.getByLabel('Tìm kho, mã hàng, số lô').fill('');
 await page.screenshot({path:test.info().outputPath('reconcile.png')});
 expect(scopes.length).toBeGreaterThanOrEqual(2);
 expect(scopes.every(s=>s==='OVF-VN')).toBe(true);
 expect(errors).toEqual([]);
});

test('Orders, approved stock, accounting templates, amounts and inventory units',async({page,request})=>{
 const shot=name=>page.screenshot({path:test.info().outputPath(name)});
 const tenant='11111111-1111-4111-8111-111111111111';
 const user=who=>isolatedQaUser(who,tenant,'admin').token;
 const author=user('author'),reviewer=user('reviewer');
 const post=async(name,data,token=author,status=201)=>{
   const res=await request.post('/api/docs/'+(name.startsWith('/')?name.slice(1):'inventory/'+name),{headers:{Authorization:'Bearer '+token,'Idempotency-Key':crypto.randomUUID()},data});
   expect(res.status(),name).toBe(status);
   return res.json();
 };
 const info=await (await request.get('/api/health')).json();expect(info.storage_backend).toBe('memory');
 for(const code of ['ĐN01','HN02'])await post('Warehouse',{data:{code,name_vi:'Kho '+code,location:'Miền Trung'}});
 for(const code of ['VT1','VT2','VT3'])await post('Item',{data:{code,description_vi:'Hạt giống '+code,uom:'kg',kind:'Nguyên liệu'}});
 await post('/purchasing/Supplier',{data:{code:'NCC',supplier_name:'Nhà cung cấp',contact:'A'}});
 await post('/crm/Customer',{data:{code:'KH',customer_name:'Khách hàng A'}});
 const po=await post('/purchasing/PurchaseOrder',{data:{supplier:'NCC',item:'VT1',warehouse:'ĐN01',quantity:'10.35',unit_price:'1250000',delivery_date:'2026-12-15'}});
 const approve=async(doc)=>{
   const path='/'+doc.app+'/'+doc.doctype+'/'+doc.id+'/workflow';
   await post(path,{expected_version:1,action:'request_approval'},author,200);
   await post(path,{expected_version:2,action:'approve'},author,403);
   await post(path,{expected_version:2,action:'approve'},reviewer,200);
 };
 await approve(po);
 const errors=[];page.on('pageerror',err=>errors.push(err.message));
 await page.addInitScript(token=>{sessionStorage.setItem('ovf:session:token',token);localStorage.setItem('ovf:appearance:v1','light')},author);
 const panel=page.locator('.document-panel[data-detail]:visible'),form=page.locator('.doc-create-form:visible');
 const btn=(name,scope=panel)=>scope.getByRole('button',{name,exact:true});
 const field=name=>form.locator('[name="'+name+'"]');
 const openOrder=async(app,title,number)=>{
   await page.goto(entry+app);
   await page.getByText(title,{exact:true}).first().click({timeout:5000});
   await page.getByText(number,{exact:true}).first().click();
   await expect(panel).toHaveCount(1);
 };
 const save=async(path)=>{
   const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/docs/'+path),{timeout:5000});
   await btn('Lưu bản nháp',form).click();
   const res=await result;
   expect(res.status()).toBe(201);
   const doc=await res.json();
   expect(doc.status).toBe('draft');
   await expect(form).toHaveCount(0);
   await expect(panel).toContainText(doc.doc_no);
   return doc;
 };
 const report=async()=>await (await request.get('/api/erp/inventory/balances',{headers:{Authorization:'Bearer '+author}})).json();
 try{
 await openOrder('purchasing','Đơn mua hàng',po.doc_no);
 await btn('Tạo phiếu nhập').click();
 await expect(field('quantity')).toHaveValue('10.35');
 await expect(field('unit_price')).toHaveValue('1.250.000');
 await field('quantity').fill('10.36');
 await btn('Lưu bản nháp',form).click();
 await expect(form).toContainText('vượt phần còn lại');
 await field('quantity').fill('4.15');
 const first=await save('inventory/StockMovement');
 expect(first.data.reference).toBe(po.doc_no);
 expect(first.data.direction).toBe('Nhập');
 expect((await report()).movements).toBe(0);
 await panel.getByRole('button',{name:/Đơn mua ·/}).click();
 await expect(btn('Mở phiếu chờ')).toBeVisible();
 await expect(btn('Tạo phiếu nhập')).toHaveCount(0);
 await approve(first);
 await btn('Cập nhật tiến độ kho').click();
 await expect(panel).toContainText('6,2');
 await panel.locator('.erp-order-stock summary').click();
 await shot('orders.png');
 await btn('Tạo phiếu nhập').click();
 await expect(field('quantity')).toHaveValue('6.2');
 await expect(field('amount')).toHaveValue('7.750.000');
 await shot('inbound.png');
 const last=await save('inventory/StockMovement');
 expect(last.data.amount).toBe('7750000');
 await approve(last);
 expect((await report()).rows[0].quantity).toBe('10.35');
 await openOrder('purchasing','Đơn mua hàng',po.doc_no);
 await expect(panel).toContainText('Đã nhận đủ');
 await panel.locator('.erp-order-stock summary').click();
 await panel.getByRole('button',{name:new RegExp(last.doc_no)}).click();
 const journalUi=async(mov,inbound)=>{
   const url='/api/accounting/stock-journals/'+mov.id;
   const get=await request.get('/api/docs/inventory/StockMovement/'+mov.id,{headers:{Authorization:'Bearer '+author}});
   const doc=await get.json();
   const source={movement:mov.id,version:doc.version,number:mov.doc_no,order:crypto.randomUUID(),reference:mov.data.reference,
     date:mov.data.posting_date,inbound,party:inbound?'NCC':'KH',item:'VT1',warehouse:'ĐN01',quantity:'6.2',
     amount:inbound?'7750000':'9300000',cost:inbound?null:'7750000'};
   const accounts=[['156','Hàng hóa','asset'],['331','Phải trả người bán','liability'],['131','Phải thu khách hàng','asset'],
     ['511','Doanh thu bán hàng','income'],['632','Giá vốn hàng bán','expense']].map(([code,name,account_type])=>
       ({tenant_id:tenant,company_code:'OVF-VN',code,name,account_type,currency:'VND',is_active:true}));
   const entry={id:crypto.randomUUID(),company_code:'OVF-VN',tenant_id:tenant,status:'draft',version:1,
     memo:'[Kho:'+mov.id+'] '+mov.doc_no+' · '+source.reference+' · '+source.party,
     lines:(inbound?['156','331']:['131','511','632','156']).map((account_code,i)=>({account_code,line_no:i+1,
       debit:i%2===0?(i<2?source.amount:source.cost):'0',credit:i%2===1?(i<2?source.amount:source.cost):'0'}))};
   let drafts=0,posted=0;
   await page.route('**'+url+'*',async route=>{
     if(route.request().method()==='GET')return route.fulfill({json:drafts?{journal:entry}:{source,accounts}});
     const payload=route.request().postDataJSON();
     expect(payload.company).toBe('OVF-VN');
     expect(payload.source).toEqual(source);
     expect(payload.accounts.settlement).toBe(inbound?'331':'131');
     drafts++;await route.fulfill({json:entry});
   });
   await page.route('**/api/accounting/journals/'+entry.id+'/post',async route=>{
     expect(route.request().postDataJSON()).toEqual({company_code:'OVF-VN',expected_version:1});
     posted++;await route.fulfill({json:{...entry,status:'posted',entry_no:'JE-TEST'}});
   });
   await btn('Hạch toán').click();
   const box=panel.locator('.erp-stock-journal');
   await expect(box).toContainText(inbound?'Nhà cung cấp':'Khách hàng');
   await expect(box).toContainText('7.750.000');
   if(!inbound){
     await box.getByLabel('Phải thu',{exact:true}).selectOption('156');
     await expect(btn('Tạo bút toán nháp')).toBeDisabled();
     await box.getByLabel('Phải thu',{exact:true}).selectOption('131');
     await expect(box).toContainText('9.300.000');
   }
   await shot(inbound?'payable.png':'receivable.png');
   await btn('Tạo bút toán nháp').click();
   await expect(box).toContainText('Bản nháp');
   await btn('Làm mới bút toán').click();
   await expect(btn('Tạo bút toán nháp')).toHaveCount(0);
   await btn('Ghi sổ',box).click();
   await btn('Hủy',box).click();
   expect(posted).toBe(0);
   await btn('Ghi sổ',box).click();
   await btn('Xác nhận ghi sổ',box).click();
   await expect(box).toContainText('JE-TEST');
   expect([drafts,posted]).toEqual([1,1]);
 };
 await journalUi(last,true);
 await btn('Tạo đơn bán').click();
 await expect(field('quantity')).toHaveValue('6.2');
 await expect(field('unit_price')).toHaveValue('');
 await field('customer').fill('KH');
 await form.getByRole('option',{name:/KH/}).first().click();
 await field('delivery_date').fill('2026-12-16');
 await field('unit_price').fill('1500000');
 const sale=await save('sales/SalesOrder');
 await approve(sale);
 await openOrder('sales','Đơn bán hàng',sale.doc_no);
 await expect(panel).toContainText('Tồn 10,35');
 await shot('outbound.png');
 await btn('Tạo phiếu xuất').click();
 const out=await save('inventory/StockMovement');
 expect(out.data.reference).toBe(sale.doc_no);
 expect(out.data.direction).toBe('Xuất');
 await approve(out);
 expect((await report()).rows[0].quantity).toBe('4.15');
 await openOrder('sales','Đơn bán hàng',sale.doc_no);
 await expect(panel).toContainText('Đã giao đủ');
 await expect(btn('Tạo phiếu xuất')).toHaveCount(0);
 await panel.locator('.erp-order-stock summary').click();
 await panel.getByRole('button',{name:new RegExp(out.doc_no)}).click();
 await journalUi(out,false);
 await page.goto(entry+'accounting');
 await expect(page.locator('.brand-meta')).toHaveText(hosted?'ERP':'Quản trị doanh nghiệp');
 await expect(page.locator('#workbench-nav .wb-sidebar-heading')).toContainText('Quản trị doanh nghiệp');
 await expect(page.locator('.ovf-surface:visible .dv-tab:visible')).toHaveCount(0);
 const company=page.getByRole('combobox',{name:'Công ty',exact:true});
 await expect(company).toHaveCount(0);
 await btn('Chọn chế độ kế toán',page).click();
 const dialog=page.getByRole('dialog',{name:'Chọn chế độ kế toán'});
 const tt=dialog.getByRole('combobox',{name:'Thông tư'});
 await tt.selectOption('58/2026/TT-BTC');
 await expect(dialog).toContainText('chưa hỗ trợ lập bộ sổ');
 await tt.selectOption('133/2016/TT-BTC');
 await expect(dialog).toContainText('Thành phẩm');
 await tt.selectOption('99/2025/TT-BTC');
 await expect(dialog).toContainText('Tài sản sinh học');
 await expect(dialog.getByLabel('Chọn 911')).toBeEnabled();
 await dialog.getByLabel('Tiền tệ của mẫu').fill('do la my');
 await dialog.getByRole('option',{name:/USD/}).click();
 for(const code of ['111','642','511','911','4212'])await dialog.getByLabel('Chọn '+code).check();
 await dialog.getByRole('searchbox').fill('11');
 await shot('accounts.png');
 await btn('Xem trước (5)',dialog).click();
 await expect(dialog).toContainText('5 tài khoản · USD');
 await btn('Xác nhận thêm',dialog).click();
 await expect(dialog).toContainText('Đã thêm 5 tài khoản');
 await expect(dialog.getByLabel('Chọn 111')).toBeDisabled();
 await btn('Đóng',dialog).click();
 const right=page.locator('.erp-entry-detail:visible');
 const accountsList=page.locator('.erp-entry').filter({hasText:'111'}).first();
 await accountsList.press('Enter');
 await expect(right).toContainText('111');
 await page.locator('.erp-entry').filter({hasText:'911'}).first().click();
 await expect(right).toHaveCount(1);
 await expect(right).toContainText('911');
 await shot('account-detail.png');
 await page.reload();
 await expect(accountsList).toBeVisible();
 await expect(right).toHaveCount(0);
 await expect(page.locator('.dv-tab:visible')).toHaveCount(0);
 await btn('+ Tạo mới',page).click();
 const createAccount=page.getByRole('dialog',{name:'Tạo tài khoản kế toán'});
 await expect(createAccount.getByLabel('Mã tài khoản')).toBeVisible();
 await createAccount.press('Escape');
 await expect(createAccount).toBeHidden();
 await page.getByText('Bút toán nhật ký',{exact:true}).first().click();
 await expect(right).toHaveCount(0);
 await btn('+ Tạo mới',page).click();
 await page.getByLabel('Tiền tệ bút toán').fill('USD');
 await page.getByRole('option',{name:/USD/}).click();
 for(const [n,code] of [[1,'642'],[2,'111']]){
    await page.getByLabel('Tài khoản dòng '+n).fill(code);
    await page.getByRole('option',{name:new RegExp(code)}).first().click();
 }
 await page.getByPlaceholder(/Diễn giải bút toán/).fill('Bút toán thử');
 const debit=page.getByLabel('Nợ dòng 1'),credit=page.getByLabel('Có dòng 2');
 await debit.fill('');
 await debit.pressSequentially('1250000.5');
 await debit.blur();
 await expect(debit).toHaveValue('1.250.000,50');
 await credit.fill('1.250.000,50');
 await credit.blur();
 await credit.fill('');
 await expect(credit).toHaveValue('');
 await credit.fill('1.250.000,50');await credit.blur();
 await expect(credit).toHaveValue('1.250.000,50');
 await shot('money.png');
 const posting=page.waitForResponse(r=>r.url().endsWith('/api/accounting/journals')&&r.request().method()==='POST',{timeout:5000});
 await btn('Lưu bút toán nháp',page).click();
 const journal=await posting;
 const data=journal.request().postDataJSON();
 expect(data.currency).toBe('USD');
 expect(data.lines[0].debit).toBe('1250000.5');
 expect(data.lines[1].credit).toBe('1250000.50');
 expect(journal.status()).toBe(201);
 const writeJournal=async(path,payload,status)=>{
   const res=await request.post('/api/accounting/journals'+path,{headers:{Authorization:'Bearer '+author},data:payload});
   expect(res.status()).toBe(status);
   return res.json();
 };
 const commit=id=>writeJournal('/'+id+'/post',{company_code:data.company_code,expected_version:1},200);
 await commit((await journal.json()).id);
 const revenue=await writeJournal('',{...data,memo:'Doanh thu',lines:[
   {account_code:'111',debit:'1750000.75',credit:'0'},
   {account_code:'511',credit:'1750000.75',debit:'0'},
 ]},201);
 await commit(revenue.id);
 const openReport=()=>page.locator('#workbench-nav').getByRole('button',{name:'Báo cáo tài chính',exact:true}).click();
 await openReport();
 const reportView=page.locator('.erp-financial:visible');
 const profit=reportView.getByRole('row').filter({hasText:'Lợi nhuận sau thuế'});
 await expect(profit).toContainText('500.000,25');
 await reportView.getByLabel('Mẫu đối chiếu').selectOption('133');
 await expect(reportView).toContainText('Chi phí quản lý kinh doanh');
 await reportView.getByLabel('Mẫu đối chiếu').selectOption('99');
 await shot('financial.png');
 const download=page.waitForEvent('download');
 await btn('CSV',reportView).click();
 expect((await download).suggestedFilename()).toContain('USD');
 await btn('Kết chuyển 911',reportView).click();
 const closing=page.getByRole('dialog',{name:'Kết chuyển kết quả kinh doanh'});
 await expect(closing).toContainText('4212');
 await shot('closing.png');
 await btn('Tạo nháp kết chuyển',closing).click();
 const transfer=page.getByRole('row').filter({hasText:'Kết chuyển kết quả kinh doanh đến'}).first();
 await expect(transfer).toBeVisible();
 await transfer.click();
 await expect(right).toContainText('500.000,25');
 await expect.poll(async()=> (await right.boundingBox())?.x > (await transfer.boundingBox())?.x).toBe(true);
 await expect(page.locator('.dv-tab:visible')).toHaveCount(0);
 await shot('journal-detail.png');
 await btn('Ghi sổ',right).click();
 await expect(transfer).toContainText('Đã ghi sổ');
 await openReport();
 await expect(profit).toContainText('500.000,25');
 await expect(btn('Kết chuyển 911',reportView)).toHaveCount(0);
 await btn('Tình hình tài chính',reportView).click();
 await expect(reportView.getByRole('row').filter({hasText:'Vốn chủ sở hữu'})).toContainText('500.000,25');
 await shot('position.png');
 await btn('Đối chiếu tài khoản',reportView).click();
 await expect(reportView.getByRole('row').filter({hasText:'911'}).getByRole('cell').last()).toHaveText('0,00');
 const scope=page.getByLabel('Phạm vi báo cáo');
 await expect(scope).toHaveCount(0);
 await btn('Quản lý công ty',page).click();
 const editor=page.getByRole('dialog',{name:'Quản lý công ty'});
 await btn('+ Thêm công ty',editor).click();
 await editor.getByLabel('Mã công ty').fill('SUB');
 await editor.getByLabel('Tên công ty').fill('Công ty con');
 await editor.getByLabel('Công ty mẹ').selectOption('OVF-VN');
 await shot('company-tree.png');
 await btn('Lưu công ty',editor).click();
 await expect(company).toHaveValue('OVF-VN');
 for(const [code,account_type] of [['111','asset'],['511','income']]){
   const result=await request.post('/api/accounting/accounts',{headers:{Authorization:'Bearer '+author},
     data:{company_code:'SUB',code,account_type,name:code,currency:'USD'}});
   expect(result.status()).toBe(201);
 }
 const child=await writeJournal('',{...data,company_code:'SUB',memo:'Bán nội bộ',lines:[
    {account_code:'111',debit:'100',credit:'0'},{account_code:'511',debit:'0',credit:'100'}]},201);
 await writeJournal('/'+child.id+'/post',{company_code:'SUB',expected_version:1},200);
 await company.selectOption('SUB');
 await openReport();
 await expect(profit).toContainText('100,00');
 await page.reload();
 await expect(company).toHaveValue('SUB');
 await openReport();
 await expect(profit).toContainText('100,00');
 await expect(scope).toHaveCount(0);
 await company.selectOption('OVF-VN');
 await openReport();
 await expect(profit).toContainText('500.000,25');
 await scope.selectOption('group');
 await expect(reportView).toContainText('Hợp nhất nội bộ · 2 công ty');
 await expect(profit).toContainText('500.100,25');
 await expect(btn('Kết chuyển 911',reportView)).toHaveCount(0);
 await btn('Điều chỉnh và loại trừ (0)',reportView).click();
 const adjust=page.getByRole('dialog',{name:'Điều chỉnh và loại trừ'});
 await btn('+ Thêm điều chỉnh',adjust).click();
 await adjust.getByRole('combobox').first().selectOption('511');
 await adjust.getByRole('combobox').last().selectOption('642');
 await adjust.getByLabel('Số tiền').fill('100');
 await adjust.getByLabel('Lý do').fill('Loại trừ dịch vụ nội bộ');
 await shot('group-sheet.png');
 await btn('Lưu điều chỉnh',adjust).click();
 await expect(reportView).toContainText('Điều chỉnh và loại trừ (1)');
 await expect(reportView.getByRole('row').filter({hasText:'Doanh thu bán hàng'})).toContainText('1.750.000,75');
 await shot('group-report.png');
 await page.reload();
 await openReport();
 await expect(scope).toHaveValue('single');
 await scope.selectOption('group');
 await expect(reportView).toContainText('Điều chỉnh và loại trừ (1)');
 // Create a member only on the disposable memory server and restrict them to the child.
 const auth=(token,code)=>({Authorization:'Bearer '+token,...(code?{'X-OVF-Company':code}:{})});
 const member=isolatedQaUser('tester-branch',tenant,'editor').token;
 const signup=await request.put('/api/admin/users',{headers:auth(author),
   data:{user_id:'tester-branch',display_name:'Kế toán chi nhánh',roles:['editor'],status:'active'}});
 expect(signup.ok()).toBeTruthy();
 const check=async(path,token,code,status)=>{const response=await request.get(path,{headers:auth(token,code)});expect(response.status(),path).toBe(status);return response.json();};
 const documents='/api/docs/inventory/Warehouse';
 await check(documents,member,'OVF-VN',403);
 await check(documents,author,undefined,403);
 await btn('Quản lý công ty',page).click();
 await btn('Phân quyền',editor).click();
 await editor.getByLabel('Thành viên').selectOption('tester-branch');
 await editor.getByLabel('Quyền tại SUB').selectOption('accountant');
 await shot('company-access.png');
 await btn('Lưu quyền',editor).click();
 await expect(editor).not.toBeVisible();
 expect((await check('/api/accounting/companies',member,null,200)).map(row=>row.code)).toEqual(['SUB']);
 await check('/api/accounting/accounts?company=OVF-VN',member,'SUB',403);
 await check('/api/accounting/accounts?company=SUB',member,null,200);
 await check(documents,member,'OVF-VN',403);
 await check('/api/erp/company-rights?user=tester-branch',member,null,403);
 const subList=await check(documents,member,'SUB',200);
 expect(JSON.stringify(subList)).not.toContain('ĐN01');
 const seed=async(path,data,token=author)=>{
   const res=await request.post('/api/docs/'+path,{headers:{...auth(token,'SUB'),'Idempotency-Key':crypto.randomUUID()},data:{data}});
   expect(res.status(),path).toBe(201);
 };
 await seed('inventory/Warehouse',{code:'ĐN01',name_vi:'Kho công ty con',location:'Chi nhánh'},member);
 await seed('erp_core/Branch',{branch_code:'CN1',branch_name:'Chi nhánh miền Trung'});
 await seed('erp_core/JobTitle',{job_title_code:'KTT',job_title_name:'Kế toán trưởng'});
 expect(JSON.stringify(await check(documents,member,null,200))).toContain('Kho công ty con');
 expect(JSON.stringify(await check(documents,author,'OVF-VN',200))).not.toContain('Kho công ty con');
 await page.goto(entry+'people');
 await expect(company).toHaveValue('OVF-VN');
 await company.selectOption('SUB');
 await expect(company).toHaveValue('SUB');
 await page.getByText('Chi nhánh',{exact:true}).first().click();
 await expect(page.getByText('Chi nhánh miền Trung',{exact:true}).first()).toBeVisible();
 await shot('company-branch.png');
 await company.selectOption('OVF-VN');
 await expect(page.getByText('Chi nhánh miền Trung',{exact:true})).toHaveCount(0);
 const revoke=await request.put('/api/erp/company-rights?user=tester-branch',{headers:auth(author),data:{version:1,companies:{}}});
 expect(revoke.ok()).toBeTruthy();
 await check(documents,member,'SUB',403);
 await page.goto(entry+'inventory');
 await page.getByText('Hàng hóa và vật tư',{exact:true}).first().click();
 await page.getByRole('button',{name:/Tạo mới/}).first().click();
 await field('uom').fill('ky');
 await form.getByRole('option',{name:/^kg/}).first().click();
 await expect(field('uom')).toHaveValue('kg');
 await field('uom').fill('m3');
 await expect(form.getByRole('option',{name:/Mét khối/}).first()).toBeVisible();
 await shot('units.png');
 await field('uom').fill('sọt nhựa xanh');await field('uom').blur();
 await expect(field('uom')).toHaveValue('sọt nhựa xanh');
 expect(errors).toEqual([]);
 }catch(e){await shot('failed.png');throw e}
});

test('Unit grants and sequential approvals use the authenticated company',async({page,request})=>{
 test.setTimeout(120000);
 const tenant=crypto.randomUUID();
 const token=(id,role)=>isolatedQaUser(id,tenant,role).token;
 const admin=token('owner','admin'), editor=token('clerk','editor');
 const first=token('first','approver'),final=token('final','approver');
 const api=async(path,user=admin,method='GET',data,status=200)=>{
   const res=await request.fetch('/api/'+path,{method,data,headers:{Authorization:'Bearer '+user,'Idempotency-Key':crypto.randomUUID()}});
   const body=await res.json().catch(()=>null);
   expect(res.status(),method+' '+path+' '+(body?.message??'')).toBe(status);
   return body;
 };
 const create=(path,data,user=admin,status=201)=>api('docs/'+path,user,'POST',{data},status);
 for(const [id,name,role] of [['clerk','Kế toán','editor'],['first','Quản lý vùng','approver'],['final','Giám đốc','approver']]){
   const result=await request.put('/api/admin/users',{headers:{Authorization:'Bearer '+admin},data:{user_id:id,display_name:name,roles:[role],status:'active'}});
   expect(result.ok()).toBeTruthy();
 }
 const branch=await create('erp_core/Branch',{branch_code:'CN1',branch_name:'Miền Trung'});
 await create('erp_core/Branch',{branch_code:'CN2',branch_name:'Miền Bắc'});
 for(const code of ['DA','DB','DC'])await create('erp_core/Department',{department_code:code,department_name:'Phòng '+code,branch:code==='DC'?'CN2':'CN1'});
 const units=await api('erp/units?company=OVF-VN');
 expect(units.departments).toHaveLength(3);
 const wh=code=>({code,name_vi:'Kho '+code,location:'Việt Nam',department:code});
 for(const code of ['DA','DB','DC'])await create('inventory/Warehouse',wh(code));
 await page.addInitScript(t=>{sessionStorage.setItem('ovf:session:token',t);localStorage.setItem('ovf:appearance:v1','light')},admin);
 await page.goto(entry+'people');
 const button=name=>page.getByRole('button',{name,exact:true});
 const dialog=page.getByRole('dialog',{name:'Quản lý công ty'});
 await button('Quản lý công ty').click();
 await button('Phân quyền').click();
 await dialog.getByLabel('Thành viên').selectOption('clerk');
 await dialog.getByLabel('Quyền tại OVF-VN').selectOption('accountant');
 await button('Phạm vi OVF-VN').click();
 await dialog.getByRole('checkbox',{name:/Miền Trung/}).check();
 await page.screenshot({path:test.info().outputPath('units.png')});
 await button('Lưu quyền').click();
 await expect(dialog).toHaveCount(0);
 const grant='erp/company-rights?user=clerk';
 const saved=await api(grant);
 expect(saved.units['OVF-VN'].branches).toEqual([branch.id]);
 const list=async()=> (await api('docs/inventory/Warehouse',editor)).items.map(item=>item.data.code).sort();
 expect(await list()).toEqual(['DA','DB']);
 const hidden=(await api('docs/inventory/Warehouse')).items.find(x=>x.data.code==='DC');
 await api('docs/inventory/Warehouse/'+hidden.id,editor,'GET',undefined,403);
 await create('inventory/Warehouse',{...wh('DC'),code:'BAD'},editor,403);
 await api('accounting/accounts?company=OVF-VN',editor,'GET',undefined,403);
 saved.units['OVF-VN']={branches:[],departments:[units.departments.find(d=>d.code==='DB').id]};
 await api(grant,admin,'PUT',saved);
 expect(await list()).toEqual(['DB']);
 await create('inventory/Warehouse',{...wh('DB'),code:'OK'},editor);
 await api(grant,admin,'PUT',saved,409);
 await button('Cấu hình duyệt').click();
 const settings=page.getByRole('dialog',{name:'Cấu hình duyệt'});
 await settings.getByLabel('Loại chứng từ').selectOption('hrm.LeaveRequest');
 await expect(settings.getByLabel('Không cần duyệt')).toBeChecked();
 await expect(settings.getByLabel('Duyệt theo giá trị')).toHaveCount(0);
 await settings.getByLabel('Duyệt theo vai trò').check();
 await settings.getByLabel('Loại chứng từ').selectOption('purchasing.PurchaseOrder');
 await settings.getByLabel('Duyệt theo giá trị').check();
 await settings.getByLabel('Người duyệt cấp 1').selectOption('first');
 await button('+ Thêm cấp duyệt').click();
 await settings.getByLabel('Từ số tiền (VND)').last().fill('10000000');
 await settings.getByLabel('Người duyệt cấp 2').selectOption('final');
 await page.screenshot({path:test.info().outputPath('approval-levels.png')});
 await button('Lưu quy trình').click();
 await expect(settings).toHaveCount(0);
 const endpoint='erp/approval-policy?company=OVF-VN';
 const {policy}=await api(endpoint);
 expect(policy.version).toBe(1);
 expect(policy.rules['hrm.LeaveRequest']).toEqual([]);
 await button('Cấu hình duyệt').click();
 await settings.getByLabel('Loại chứng từ').selectOption('hrm.LeaveRequest');
 await expect(settings.getByLabel('Duyệt theo vai trò')).toBeChecked();
 await settings.getByLabel('Không cần duyệt').check();
 await button('Lưu quy trình').click();
 await expect(settings).toHaveCount(0);
 expect((await api(endpoint)).policy.rules['hrm.LeaveRequest']).toBeUndefined();
 await api(endpoint,editor,'PUT',policy,403);
 await create('inventory/Item',{code:'VT',description_vi:'Cây giống',uom:'kg',kind:'Nguyên liệu',department:'DB'});
 await create('purchasing/Supplier',{code:'NCC',supplier_name:'Nhà cung cấp',contact:'A',department:'DB'});
 const order=(price,warehouse='DB',status=201)=>create('purchasing/PurchaseOrder',{department:'DB',supplier:'NCC',item:'VT',warehouse,quantity:'2',unit_price:price,delivery_date:'2026-12-15'},editor,status);
 await order('5000000','DC',403);
 const step=(doc,user,action,status=200)=>api('docs/purchasing/PurchaseOrder/'+doc.id+'/workflow',user,'POST',{action,expected_version:doc.version,comment:'QA'},status);
 const low=await step(await order('4999999'),editor,'request_approval');
 expect(low.approval_chain.reviewers).toEqual(['first']);
 expect((await step(low,first,'approve')).status).toBe('submitted');
 const high=await step(await order('5000000'),editor,'request_approval');
 expect(high.approval_chain.reviewers).toEqual(['first','final']);
 const draft=await order('5000000');
 await step(draft,editor,'confirm_direct',409);
 await api(endpoint,admin,'PUT',{version:1,rules:{}},409);
 await api(endpoint,admin,'PUT',{version:2,rules:{}});
 const actions=await api('docs/purchasing/PurchaseOrder/'+draft.id+'/actions',editor);
 expect(actions.map(x=>x.action)).toEqual(['confirm_direct']);
 const direct=await step(draft,editor,'confirm_direct');
 expect(direct.status).toBe('submitted');
 expect(direct.workflow_state).toBe('confirmed');
 expect(direct.approval_chain??null).toBeNull();
 await step(draft,editor,'confirm_direct',409);
 await step(high,final,'approve',403);
 await step(high,admin,'approve',403);
 const mid=await step(high,first,'approve');
 expect(mid.status).toBe('draft');expect(mid.approval_chain.completed).toBe(1);
 await step(mid,first,'approve',403);
 const posted=await step(mid,final,'approve');
 expect(posted.status).toBe('submitted');expect(posted.approval_chain.completed).toBe(2);
});

test('ERP linked drafts use approved sources and preserve the source fields',async({page,request})=>{
 const tenant=crypto.randomUUID(),user=name=>isolatedQaUser(name,tenant,'admin').token;
 const author=user('operator'),reviewer=user('manager');
 const post=async(path,data,token=author,status=201)=>{
  const r=await request.post('/api/docs/'+path,{headers:{Authorization:'Bearer '+token,'Idempotency-Key':crypto.randomUUID()},data});
  expect(r.status(),path).toBe(status);return r.json();
 };
 const create=(name,data)=>post(name,{data});
 async function approved(name,data){
  const doc=await create(name,data);
  const path=name+'/'+doc.id+'/workflow';
  await post(path,{action:'request_approval',expected_version:1},author,200);
  return post(path,{action:'approve',expected_version:2},reviewer,200);
 }
 await create('inventory/Warehouse',{code:'WH',name_vi:'Kho',location:'A'});
 await create('inventory/Item',{code:'TP',description_vi:'Hàng',uom:'kg',kind:'Thành phẩm'});
 await create('crm/Customer',{code:'CUS5',customer_name:'Khách thử'});
 await create('purchasing/Supplier',{code:'VEN5',supplier_name:'Nhà cung cấp thử',contact:'A'});
 await create('assets/FixedAsset',{code:'TS5',asset_name:'Tài sản thử',acquired_on:'2026-01-01',cost:'1000',depreciated:'0',status_asset:'Đang dùng'});
 await create('erp_core/Employee',{employee_code:'EMP5',full_name:'Người thử',employment_type:'full_time',active:true});
 const q=await approved('sales/Quotation',{item:'TP',customer:'CUS5',quantity:'2',unit_price:'50000',valid_until:'2027-01-01'});
 const w=await approved('manufacturing/WorkOrder',{item:'TP',warehouse:'WH',due_date:'2027-01-01',planned:'5'});
 await page.addInitScript(t=>sessionStorage.setItem('ovf:session:token',t),author);
 const form=page.locator('.doc-create-form:visible'),panel=page.locator('.document-panel[data-detail]:visible');
 const field=name=>form.locator('[name="'+name+'"]');
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 async function draft(app,kind,code,action,key){
  await page.goto(entry+app);
  await page.locator('#workbench-nav').getByText(kind,{exact:true}).first().click();
  await page.getByText(code,{exact:true}).first().click();
  await panel.getByRole('button',{name:action,exact:true}).click();
  await expect(form).toBeVisible();
  await expect(field(key)).toHaveValue(code);
  await expect(field(key)).not.toBeEditable();
 }
 await draft('sales','Báo giá',q.doc_no,'Lập đơn từ báo giá','quotation');
 await expect(field('unit_price')).toHaveValue('50.000');
 await expect(field('quantity')).toHaveValue('2');
 await draft('manufacturing','Lệnh sản xuất',w.doc_no,'Ghi sản lượng','work_order');
 await field('output_qty').fill('4');
 const saved=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/docs/manufacturing/ProductionReceipt'));
 await form.getByRole('button',{name:'Lưu bản nháp'}).click();
 const res=await saved;expect(res.status()).toBe(201);expect((await res.json()).data.work_order).toBe(w.doc_no);
 await draft('assets','Thẻ tài sản','TS5','Lập bàn giao','asset');
 await draft('crm','Khách hàng','CUS5','Tạo cơ hội','customer');
 await draft('crm','Khách hàng','CUS5','Ghi liên hệ','customer');
 await draft('purchasing','Nhà cung cấp','VEN5','Lập đơn mua','supplier');
 await draft('people','Nhân viên','EMP5','Chấm công','employee');
 await draft('people','Nhân viên','EMP5','Lập đơn nghỉ','employee');
 expect(errors).toEqual([]);
});

test('ERP interrupted receipt retries the same operation after the server commits',async({page,request})=>{
 const tenant=crypto.randomUUID();
 const author=isolatedQaUser('receipt',tenant,'admin').token;
 const reviewer=isolatedQaUser('reviewer',tenant,'admin').token;
 const create=async(path,data)=>{
   const r=await request.post('/api/docs/'+path,{headers:{Authorization:'Bearer '+author,'Idempotency-Key':crypto.randomUUID()},data:{data}});
   expect(r.status()).toBe(201);
   return r.json();
 };
 await create('inventory/Warehouse',{code:'K1',name_vi:'Kho chính',location:'Huế'});
 await create('inventory/Item',{code:'VT1',description_vi:'Vật tư',uom:'kg',kind:'Nguyên liệu'});
 await create('purchasing/Supplier',{code:'NCC',supplier_name:'Nhà cung cấp',contact:'A'});
 const po=await create('purchasing/PurchaseOrder',{supplier:'NCC',item:'VT1',warehouse:'K1',quantity:'10',unit_price:'120000',delivery_date:'2026-12-15'});
 for(const [action,token,expected_version] of [['request_approval',author,1],['approve',reviewer,2]]){
   const response=await request.post('/api/docs/purchasing/PurchaseOrder/'+po.id+'/workflow',{
     headers:{Authorization:'Bearer '+token},data:{expected_version,action}});
   expect(response.status()).toBe(200);
 }
 await page.addInitScript(token=>sessionStorage.setItem('ovf:session:token',token),author);
 await page.goto(entry+'purchasing');
 await page.getByText('Đơn mua hàng',{exact:true}).first().click();
 await page.getByText(po.doc_no,{exact:true}).first().click();
 const panel=page.locator('.document-panel[data-detail]:visible');
 await panel.getByRole('button',{name:'Tạo phiếu nhập'}).click();
 const form=page.locator('.doc-create-form:visible');
 const qty=form.locator('[name="quantity"]');
 const save=form.getByRole('button',{name:'Lưu bản nháp'});
 const path='/api/docs/inventory/StockMovement';
 const attempts=[],answers=[];
 await page.route('**'+path,async route=>{
   const req=route.request();
   if(req.method()!=='POST')return route.continue();
   attempts.push([req.headers()['idempotency-key'],req.postData()]);
   const result=await route.fetch({maxRetries:0});
   expect(result.status()).toBe(201);
   answers.push(await result.json());
   if(answers.length===1)return route.abort('connectionreset');
   return route.fulfill({response:result});
 });
 await qty.fill('11');
 await save.click();
 await expect(form).toContainText('vượt phần còn lại');
 expect(attempts).toHaveLength(0);
 await qty.fill('4.15');
 await save.click();
 await expect.poll(()=>answers.length).toBe(1);
 await expect(form).toContainText(/Chưa xác nhận|Không thể lưu/);
 await save.click();
 await expect(form,'RECEIPT_REPLAY').toHaveCount(0);
 await expect(panel).toContainText(answers[0].doc_no);
 expect(attempts).toHaveLength(2);
 expect(attempts[0][0]).toBeTruthy();
 expect(attempts[0]).toEqual(attempts[1]);
 expect(answers[0].id).toBe(answers[1].id);
 const rows=await (await request.get(path,{headers:{Authorization:'Bearer '+author}})).json();
 expect(rows.total).toBe(1);
 expect(rows.items[0]).toMatchObject({id:answers[0].id,status:'draft',version:1,data:{quantity:'4.15',reference:po.doc_no}});
});

test('ERP interrupted update reconciles without overwriting the other tab',async({page,request,context})=>{
 const tenant=crypto.randomUUID();
 const token=isolatedQaUser('employee',tenant,'admin').token;
 const headers={Authorization:'Bearer '+token};
 const path='/api/docs/erp_core/Employee';
 const r=await request.post(path,{headers:{...headers,'Idempotency-Key':crypto.randomUUID()},
   data:{data:{employee_code:'E01',full_name:'Người thử',employment_type:'full_time',active:true}}});
 expect(r.status()).toBe(201);
 const user=await r.json();
 const url=path+'/'+user.id;
 const read=async()=>await (await request.get(url,{headers})).json();
 const open=async tab=>{
   await tab.addInitScript(token=>sessionStorage.setItem('ovf:session:token',token),token);
   await tab.goto(entry+'people');
   await tab.locator('#workbench-nav').getByText('Nhân viên',{exact:true}).first().click();
   await tab.getByText('Người thử',{exact:true}).first().click();
   const panel=tab.locator('.document-panel[data-detail]:visible');
   const field=panel.locator('input[name="full_name"]');
   await expect(field).toHaveValue('Người thử');
   return {panel,field,save:panel.getByRole('button',{name:'Lưu',exact:true}),compare:panel.getByRole('button',{name:'Đối chiếu',exact:true})};
 };
 const a=await open(page),other=await context.newPage(),b=await open(other);
 await b.field.fill('Nội dung thẻ hai');
 const writes=[];
 let deny=false,release;
 const wait=new Promise(resolve=>{release=resolve});
 await page.route('**'+url,async route=>{
   if(route.request().method()==='GET' && deny)return route.fulfill({status:403,json:{message:'Cấm đọc'}});
   if(route.request().method()!=='PATCH')return route.continue();
   writes.push(route.request().postData());
   if(writes.length===1){
     const response=await route.fetch({maxRetries:0});
     expect(response.status()).toBe(200);
     await wait;
   }
   return route.abort('connectionreset');
 });
 await a.field.fill('Cập nhật từ thẻ một');
 await a.save.click();
 await expect.poll(async()=>(await read()).version).toBe(2);
 try{await expect(a.field,'UPDATE_FROZEN').not.toBeEditable();}finally{release();}
 await expect(a.compare).toBeVisible();
 deny=true;
 await a.compare.click();
 await expect(a.panel).toContainText('HTTP 403');
 await expect(a.field).toHaveValue('Cập nhật từ thẻ một');
 deny=false;
 page.once('dialog',d=>d.accept());
 await a.compare.click();
 await expect(a.panel).toContainText('Đã nạp phiên bản 2');
 await b.save.click();
 await expect(b.compare).toBeVisible();
 other.once('dialog',d=>d.dismiss());
 await b.compare.click();
 await expect(b.panel).toContainText('Vẫn giữ nội dung đang nhập');
 await expect(b.field).toHaveValue('Nội dung thẻ hai');
 other.once('dialog',d=>d.accept());
 await b.compare.click();
 await expect(b.field).toHaveValue('Cập nhật từ thẻ một');
 await a.field.fill('Mất kết nối trước khi gửi');
 await a.save.click();
 await a.compare.click();
 await expect(a.panel).toContainText('Máy chủ vẫn ở phiên bản 2');
 await expect(a.field).toBeEditable();
 await expect(a.field).toHaveValue('Mất kết nối trước khi gửi');
 expect(writes).toHaveLength(2);
 expect(await read()).toMatchObject({version:2,data:{full_name:'Cập nhật từ thẻ một'}});
});

test('Manual journal retry returns one draft and a fresh action gets a new ID',async({page,request})=>{
 const token=isolatedQaUser('manual',crypto.randomUUID(),'admin').token;
 const headers={Authorization:'Bearer '+token};
 const company_code='OVF-VN',path='/api/accounting/journals';
 for(const [code,account_type] of [['111','asset'],['642','expense']]){
   const r=await request.post('/api/accounting/accounts',{headers,data:{company_code,code,account_type,currency:'VND',name:code}});
   expect(r.status()).toBe(201);
 }
 await page.addInitScript(token=>sessionStorage.setItem('ovf:session:token',token),token);
 await page.goto(entry+'accounting');
 await page.locator('#workbench-nav').getByRole('button',{name:'Bút toán nhật ký',exact:true}).click();
 const button=name=>page.getByRole('button',{name,exact:true});
 const memo=page.getByPlaceholder(/Diễn giải bút toán/);
 const save=button('Lưu bút toán nháp');
 const fill=async()=>{
   await button('+ Tạo mới').click();
   await memo.fill('Thử lưu sau gián đoạn');
   for(const [n,code] of [[1,'642'],[2,'111']]){
     await page.getByLabel('Tài khoản dòng '+n).fill(code);
     await page.getByRole('option',{name:new RegExp(code)}).first().click();
   }
   await page.getByLabel('Nợ dòng 1').fill('1500000');
   await page.getByLabel('Có dòng 2').fill('1500000');
 };
 const attempts=[];
 const rows=async()=>await (await request.get(path+'?company='+company_code,{headers})).json();
 await page.route('**'+path,async route=>{
   const req=route.request();
   if(req.method()!=='POST')return route.continue();
   const res=await route.fetch({maxRetries:0});
   expect(res.status()).toBe(201);
   const {id}=await res.json();
   attempts.push({key:req.headers()['idempotency-key'],body:req.postData(),id});
   if(attempts.length===1)return route.abort('connectionreset');
   return route.fulfill({response:res});
 });
 await fill();
 await save.click();
 await expect.poll(()=>attempts.length).toBe(1);
 await expect(page.getByRole('dialog')).toContainText(/Chưa xác nhận|Failed to fetch/);
 await save.click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 const list=await rows();
 expect(list.length,'JOURNAL_DUPLICATED').toBe(1);
 expect(attempts).toHaveLength(2);
 expect(attempts[0].key).toBeTruthy();
 expect(attempts[1]).toEqual(attempts[0]);
 expect(list[0]).toMatchObject({id:attempts[0].id,status:'draft',version:1});
 await fill();
 await save.click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(attempts).toHaveLength(3);
 expect(attempts[2].body).toBe(attempts[0].body);
 expect(attempts[2].key).not.toBe(attempts[0].key);
 expect(attempts[2].id).not.toBe(attempts[0].id);
 expect(await rows()).toHaveLength(2);
});

test('Manual journal retry survives modal close, preserves exact amounts and rejected input remains editable',async({page,request})=>{
 const token=isolatedQaUser('manual-reopen',crypto.randomUUID(),'admin').token;
 const headers={Authorization:'Bearer '+token},path='/api/accounting/journals';
 for(const [code,account_type] of [['111','asset'],['642','expense']]){
   const res=await request.post('/api/accounting/accounts',{headers,data:{company_code:'OVF-VN',code,account_type,name:code,currency:'VND'}});
   expect(res.status()).toBe(201);
 }
 await page.addInitScript(t=>sessionStorage.setItem('ovf:session:token',t),token);
 await page.goto(entry+'accounting');
 await page.locator('#workbench-nav').getByRole('button',{name:'Bút toán nhật ký',exact:true}).click();
 const button=name=>page.getByRole('button',{name,exact:true});
 await button('+ Tạo mới').click();
 const memo=page.getByPlaceholder(/Diễn giải bút toán/);
 await memo.fill('Nháp kiểm tra 039');
 for(const [n,code] of [[1,'642'],[2,'111']]){
   await page.getByLabel('Tài khoản dòng '+n).fill(code);
   await page.getByRole('option',{name:new RegExp(code)}).first().click();
 }
 const credit=page.getByLabel('Có dòng 2');
 await page.getByLabel('Nợ dòng 1').fill('3000');
 await credit.fill('1500');
 const save=button('Lưu bút toán nháp');
 const rejected=page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST');
 await save.click();
 expect((await rejected).status()).toBe(422);
 await expect(credit).toBeEditable();
 await credit.fill('3000');
 const tries=[];
 await page.route('**'+path,async route=>{
   const req=route.request();
   if(req.method()!=='POST')return route.continue();
   tries.push([req.headers()['idempotency-key'],req.postData()]);
   if(tries.length===1)return route.abort('connectionreset');
   return route.continue();
 });
 await save.click();
 await expect(page.getByRole('dialog')).toContainText('Chưa xác nhận lưu nháp');
 await expect(credit).not.toBeEditable();
 await page.keyboard.press('Escape');
 await button('Mở nháp chờ xác nhận').click();
 await expect(memo).toHaveValue('Nháp kiểm tra 039');
 await expect(memo).not.toBeEditable();
 await save.click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(tries).toHaveLength(2);
 expect(tries[0]).toEqual(tries[1]);
 const list=await (await request.get(path+'?company=OVF-VN',{headers})).json();
 expect(list).toHaveLength(1);
 expect(list[0].lines[1].credit).toBe('3000');
});
