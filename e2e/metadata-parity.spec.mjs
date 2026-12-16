import { test, expect } from '@playwright/test';
import { isolatedQaAdmin, loginToWorkbench } from './helpers.mjs';

test('Studio starts from schema templates, infers views and publishes through the real API', async ({page}) => {
  test.setTimeout(90000);
  const {token}=isolatedQaAdmin('studio-starters');
  test.skip(!token,'Requires disposable HS256 test API');
  await loginToWorkbench(page,token);
  await page.goto('/studio');
  await page.locator('#workbench-nav').getByRole('button',{name:/DocType Builder/}).click();
  const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'DocType Builder',exact:true})});
  const button=name=>panel.getByRole('button',{name,exact:true});
  for(const [label,name,views] of [
    ['Kế hoạch công việc','WorkPlan',['Kanban','Lịch']],
    ['Phiếu khảo sát','FieldVisit',['Lịch','Thư viện ảnh']],
    ['Hồ sơ bản vẽ','DrawingRegister',['Kanban']],
  ]){
    await button(label).click();
    await expect(panel.getByLabel('Tên DocType',{exact:true})).toHaveValue(name);
    for(const view of views) await expect(panel.getByRole('group',{name:'Chế độ xem dự kiến'})).toContainText(view);
    await button('Đăng ký Custom DocType').click();
    await expect(panel.getByText('Đã lưu custom.'+name+' · v1',{exact:true})).toBeVisible();
    await button('DocType mới').click();
  }
  await panel.getByLabel('Nhãn DocType',{exact:true}).fill('Đơn đặt hàng');
  await panel.getByLabel('Nhãn trường 1').fill('Địa chỉ');
  await panel.getByLabel('Nhãn trường 1').press('Tab');
  await expect(panel.getByLabel('Tên DocType',{exact:true})).toHaveValue('DonDatHang');
  await expect(panel.getByLabel('Tên trường 1')).toHaveValue('dia_chi');
});

test('Studio publishes and evolves a computed DocType, then Workbench manages its records', async ({page, request}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  const {token} = isolatedQaAdmin('studio-parity');
  test.skip(!token, 'Requires disposable HS256 test API');
  const headers = {Authorization:'Bearer '+token};
  const api = '/api/docs/custom/Receipt';
  const post = async (url, data, key) => {
    const response = await request.post(url, {headers:{...headers,'Idempotency-Key':key},data});
    await expect(response).toBeOK();
    return response.json();
  };
  await post('/api/docs/demo/Category',{data:{category_code:'TOOLS',category_name:'Dụng cụ'}},'tools');
  await loginToWorkbench(page,token);
  await page.goto('/studio');
  await page.locator('#workbench-nav').getByRole('button',{name:/DocType Builder/}).click();
  const panel = page.locator('section.panel').filter({has:page.getByRole('heading',{name:'DocType Builder',exact:true})});
  const button = (root,name) => root.getByRole('button',{name,exact:true});
  async function identify(name,label) {
    await panel.getByLabel('Tên DocType',{exact:true}).fill(name);
    await panel.getByLabel('Nhãn DocType',{exact:true}).fill(label);
  }
  async function field(index,name,label,kind,flags=[],target) {
    if(index>1) await button(panel,'+ Thêm trường').click();
    const row = panel.locator('.wb-schema-field').nth(index-1);
    await row.getByLabel('Tên trường '+index).fill(name);
    await row.getByLabel('Nhãn trường '+index).fill(label);
    await row.getByLabel('Kiểu trường '+index).selectOption(kind);
    for(const flag of flags) await row.getByLabel(flag,{exact:true}).check();
    if(target) await row.getByLabel(kind==='table'?'Child DocType':'DocType liên kết').selectOption(target);
  }
  async function publish(name,version=1) {
    await button(panel,version===1?'Đăng ký Custom DocType':'Cập nhật cấu trúc').click();
    await expect(panel.getByText('Đã lưu custom.'+name+' · v'+version,{exact:true})).toBeVisible();
  }
  await identify('ReceiptLine','Dòng phiếu');
  await panel.getByLabel(/Bảng con \(nhúng/).check();
  await field(1,'item','Vật tư','text',['Bắt buộc']);
  await field(2,'units','Số chiếc','integer',['Bắt buộc']);
  await field(3,'rate','Giá chiếc','decimal',['Bắt buộc']);
  await button(panel,'Thêm quy tắc').click();
  const childRule=panel.getByRole('group',{name:'Quy tắc 1',exact:true});
  await button(childRule,'+ Điều kiện').click();
  await childRule.getByLabel('Trường điều kiện 1').selectOption('units');
  await childRule.getByLabel('Phép so sánh 1').selectOption('lte');
  await childRule.getByLabel('Giá trị điều kiện 1').fill('0');
  await childRule.getByLabel('Thông báo lỗi').fill('Số chiếc phải dương');
  await publish('ReceiptLine');
  await button(panel,'Hủy chỉnh sửa').click();
  await identify('Receipt','Phiếu công cụ');
  await field(1,'code','Mã phiếu','text',['Bắt buộc','Không trùng']);
  await field(2,'group_id','Nhóm hàng','link',['Bắt buộc'],'demo.Category');
  await field(3,'qty','Số lượng','integer',['Bắt buộc']);
  await field(4,'price','Đơn giá','decimal',['Bắt buộc']);
  await field(5,'amount','Thành tiền','decimal',['Chỉ đọc']);
  await field(6,'lines','Chi tiết','table',['Bắt buộc'],'custom.ReceiptLine');
  await button(panel,'Thêm công thức').click();
  for(const [label,value] of [['Kết quả','amount'],['Vế trái','qty'],['Vế phải','price']])
    await panel.getByLabel(label).selectOption(value);
  await field(7,'subtotal','Tổng chi tiết','decimal',['Chỉ đọc']);
  await field(8,'gross','Tổng cộng','decimal',['Chỉ đọc']);
  await button(panel,'Thêm công thức').click();
  await panel.getByLabel('Phép tính').last().selectOption('sum_product');
  await panel.getByLabel('Kết quả').last().selectOption('subtotal');
  await panel.getByLabel('Bảng nguồn').selectOption('lines');
  await panel.getByLabel('Cột cần cộng').selectOption('units');
  await panel.getByLabel('Cột nhân').selectOption('rate');
  await button(panel,'Thêm công thức').click();
  await panel.getByLabel('Phép tính').last().selectOption('add');
  for (const [label,value] of [['Kết quả','gross'],['Vế trái','amount'],['Vế phải','subtotal']])
    await panel.getByLabel(label).last().selectOption(value);
  await publish('Receipt');
  const row = i => ({code:'B'+String(i).padStart(2,'0'),group_id:'TOOLS',qty:i,price:'10.25',lines:[{item:'Bút',units:2,rate:'0.1'},{item:'Bìa',units:1,rate:'0.02'}]});
  await post('/api/document-batches',Array.from({length:11},(_,i)=>({app:'custom',doctype:'Receipt',data:row(i+1)})),'batch');
  await field(9,'note','Ghi chú phiếu','text');
  await publish('Receipt',2);
  // Enforce the published constraints even for clients bypassing the form.
  for (const [key,patch,status] of [
    ['duplicate',{code:'B01'},409],
    ['missing-link',{group_id:'NO-SUCH-GROUP'},422],
    ['missing-child-value',{lines:[{units:1,rate:'1'}]},422],
    ['negative-line',{lines:[{item:'Bút',units:-1,rate:'1'}]},422],
    ['missing-required',{code:''},422],
  ]) {
    const rejected=await request.post(api,{headers:{...headers,'Idempotency-Key':key},data:{data:{...row(12),...patch}}});
    expect(rejected.status(),key+' '+await rejected.text()).toBe(status);
  }
  const catalog = panel.locator('.wb-saved-view').filter({hasText:'custom.Receipt · v2'});
  await button(catalog,'Mở').click();
  const list = page.locator('div.panel').filter({has:page.getByLabel('Tìm tất cả bản ghi')}).last();
  await list.getByLabel('Số dòng mỗi trang').selectOption('10');
  await list.locator('.wb-sort-header').filter({hasText:'Mã phiếu'}).click();
  await expect(list.locator('tbody tr').first()).toContainText('B01');
  await button(list,'Sau').click();
  await expect(list.locator('tbody tr')).toHaveCount(1);
  await expect(list.locator('tbody tr')).toContainText('B11');
  const search = list.getByLabel('Tìm tất cả bản ghi');
  await search.fill('B09');
  await search.fill('B03');
  await search.press('Enter');
  await expect(list.getByRole('cell',{name:'B03',exact:true})).toBeVisible();
  await list.getByLabel('Trạng thái',{exact:true}).selectOption('submitted');
  await expect(list.locator('.doc-empty')).toContainText('Không có bản ghi phù hợp.');
  await expect(list.locator('.wb-pagination')).toHaveCount(0);
  await list.getByLabel('Trạng thái',{exact:true}).selectOption('draft');
  await expect(list.getByRole('cell',{name:'B03',exact:true})).toBeVisible();
  await button(list,'+ Tạo mới').last().click();
  const form = page.locator('form.metadata-form:visible').last();
  const input = key => form.locator('[id$="-field-'+key+'"]');
  await input('code').fill('A01');
  await input('group_id').fill('TOOLS');
  await form.locator('.ovf-lookup-menu [role=option]:visible').first().click();
  await input('qty').fill('3');
  await input('price').fill('12.25');
  await input('note').fill('Tổng hợp');
  await button(form,'+ Thêm dòng').click();
  await form.getByRole('textbox',{name:'Vật tư'}).fill('Kìm');
  await form.getByLabel('Số chiếc').fill('2');
  await form.getByLabel('Giá chiếc').fill('0.1');
  const created = page.waitForResponse(r=>r.url().endsWith(api) && r.request().method()==='POST');
  await button(form,'Lưu bản nháp').click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  const doc = await response.json();
  expect(doc.data).toMatchObject({amount:'36.75',subtotal:'0.2',gross:'36.95',lines:[{item:'Kìm'}]});
  expect(doc.doctype_version).toBe(2);
  await expect(input('amount')).toHaveValue('36.75');
  let hiddenListReads=0;
  const countReads=req=>{
    if(req.method()==='GET' && req.url().includes(api+'?')) hiddenListReads++;
  };
  page.on('request',countReads);
  await input('qty').fill('4');
  await button(form,'Cập nhật bản nháp').click();
  await expect(input('amount')).toHaveValue('49');
  await expect(input('gross')).toHaveValue('49.2');
  page.off('request',countReads);
  expect(hiddenListReads).toBe(0);
  page.once('dialog',d=>d.accept());
  const deleted = page.waitForResponse(r=>r.request().method()==='DELETE' && r.url().includes(doc.id));
  await button(page,'Xóa bản nháp').click();
  expect((await deleted).status()).toBe(204);
  await expect(list.getByRole('cell',{name:'B03',exact:true})).toBeVisible();
  expect((await request.get(api+'/'+doc.id,{headers})).status()).toBe(404);
  expect((await (await request.get(api,{headers})).json()).total).toBe(11);
  await page.getByRole('tab',{name:'Thùng rác'}).click();
  const trash=page.getByRole('region',{name:'Bản nháp đã xóa'});
  await expect(trash).toContainText(doc.id);
  const restored=page.waitForResponse(r=>r.url().endsWith(doc.id+'/restore'));
  await button(trash,'Khôi phục bản nháp').click();
  expect((await restored).status()).toBe(200);
  await expect(input('amount')).toHaveValue('49');
  expect((await (await request.get(api+'/'+doc.id,{headers})).json()).version).toBe(4);
  await page.getByRole('tab',{name:'Thùng rác'}).click();
  await expect(trash).toContainText('Không có bản nháp đã xóa.');
});
