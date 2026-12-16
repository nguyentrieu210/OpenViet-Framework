import {test,expect} from '@playwright/test';
import {isolatedQaAdmin,isolatedQaUser,loginToWorkbench} from './helpers.mjs';

test('Frappe preview preserves the catalog and conflicts block application',async({request})=>{
  const {token,tenant}=isolatedQaAdmin('importer');
  test.skip(!token,'Needs a disposable development server');
  const headers={Authorization:'Bearer '+token};
  const catalog=async()=> (await request.get('/api/custom-doctypes',{headers})).json();
  const data={doctype:'DocType',name:'Sample Note',fields:[
    {fieldname:'title',fieldtype:'Data',reqd:1},
    {fieldname:'amount',fieldtype:'Currency',precision:4},
    {fieldname:'skipped',fieldtype:'Unsupported Type'}
  ],permissions:[{role:'Sample Reader'}]};
  const path='/api/import/frappe';
  const preview=await request.post(path,{headers,data});
  const report=await preview.json();
  expect(report.dry_run_valid).toBe(true);
  expect(report.doctype.name).toBe('SampleNote');
  expect(report.doctype.fields.find(f=>f.name==='amount').scale).toBe(4);
  expect(report.warnings.join(' ')).toMatch(/Unsupported Type/);
  expect(report.warnings.join(' ')).toMatch(/precision/);
  expect(report.warnings.join(' ')).toMatch(/permissions/);
  expect(await catalog()).toHaveLength(0);
  const viewer=isolatedQaUser('reader',tenant,'viewer');
  const apply=path+'?apply=true';
  expect((await request.post(apply,{headers:{Authorization:'Bearer '+viewer.token},data})).status()).toBe(403);
  for (const bad of [
    {fieldtype:'Data',permlevel:1}, {fieldtype:'Data',mask:1},
    {fieldtype:'Float',precision:19}, {fieldtype:'Password'}, {fieldtype:'Link',options:'Unknown Target'},
    {fieldtype:'Table',options:'Unknown Child'}, {fieldtype:'Unknown',reqd:1}
  ]) {
    const denied=await request.post(apply,{headers,data:{...data,fields:[...data.fields,{fieldname:'bad',...bad}]}});
    expect(denied.status()).toBe(422);
    expect((await denied.json()).conflicts.length).toBeGreaterThan(0);
  }
  expect(await catalog()).toHaveLength(0);
  expect((await request.post(apply,{headers,data})).status()).toBe(201);
  expect((await request.post(apply,{headers,data})).status()).toBe(422);
  expect(await catalog()).toHaveLength(1);
  const create = amount => request.post('/api/docs/custom/SampleNote',{headers,data:{data:{title:'Test',amount}}});
  expect((await create('1.2345')).status()).toBe(201);
  expect((await create('1.23456')).status()).toBe(422);
});

test('two workbenches send, return, resubmit, approve, cancel and amend the same request',async({page,browser,request,baseURL})=>{
  test.setTimeout(90000);
  const {token,tenant}=isolatedQaAdmin('admin');
  test.skip(!token,'Needs a disposable development server');
  const maker=isolatedQaUser('maker',tenant,'editor');
  const checker=isolatedQaUser('checker',tenant,'approver');
  const auth=t=>({Authorization:'Bearer '+t});
  const path='/api/docs/custom/IssueSlip';
  const name='Phiếu xuất thử';
  const meta={name:'IssueSlip',label:name,version:1,is_submittable:true,
    fields:[{name:'title',label:'Diễn giải',field_type:'text',required:true,in_list_view:true}],
    workflow:{version:1,states:[
      {name:'draft',label:'Nháp',doc_status:'draft',is_initial:true},
      {name:'review',label:'Chờ xử lý',doc_status:'draft'},
      {name:'accepted',label:'Đã duyệt',doc_status:'submitted'},
      {name:'void',label:'Đã hủy',doc_status:'cancelled',is_terminal:true}
    ],transitions:[
      ['send','Gửi phiếu','draft','review','editor'],
      ['reject','Trả phiếu','review','draft','approver'],
      ['approve','Duyệt phiếu','review','accepted','approver'],
      ['cancel','Hủy phiếu','accepted','void','approver']
    ].map(([action,label,from_state,to_state,role])=>({action,label,from_state,to_state,
      allowed_roles:[role],forbid_creator:role==='approver',require_comment:role==='approver',
      after_actions:['notify_creator']}))}};
  await expect(await request.post('/api/custom-doctypes',{headers:auth(token),data:meta})).toBeOK();
  const created=await request.post(path,{headers:auth(maker.token),data:{data:{title:'Mẫu A'}}});
  await expect(created).toBeOK();
  const {id}=await created.json();
  const item=path+'/'+id;
  const review=await browser.newPage({baseURL,viewport:{width:1360,height:860}});
  const button=(p,label)=>p.getByRole('button',{name:label,exact:true});
  async function open(p,t){
    p.setDefaultTimeout(10000);
    if (p.url()==='about:blank') {
      await loginToWorkbench(p,t);
      await p.keyboard.press('Control+k');
      const palette=p.locator('dialog.command-dialog:not(.session-dialog)');
      await palette.locator('input').fill(name);
      await palette.getByRole('option').filter({hasText:name}).first().click();
    } else {
      const refreshed=p.waitForResponse(r=>r.url().includes(path+'?') && r.request().method()==='GET');
      await button(p,'Đóng chi tiết').click();
      await button(p.locator('.wb-grid-toolbar'),'Làm mới').click();
      await refreshed;
    }
    await button(p.getByRole('row').filter({hasText:'Mẫu A'}),'Mở').click();
  }
  async function act(p,label,comment){
    const response=p.waitForResponse(r=>r.url().endsWith(item+'/workflow'));
    await button(p,label).click();
    if(comment){
      await p.locator('.workflow-comment-input').fill(comment);
      await button(p,'Xác nhận '+label).click();
    }
    expect((await response).status()).toBe(200);
  }
  try {
    await open(page,maker.token);
    await act(page,'Gửi phiếu');
    await expect(button(page,'Duyệt phiếu')).toHaveCount(0);
    await open(review,checker.token);
    await act(review,'Trả phiếu','Cần kiểm lại');
    await open(page,maker.token);
    await act(page,'Gửi phiếu');
    await open(review,checker.token);
    await act(review,'Duyệt phiếu','Đã kiểm');
    await act(review,'Hủy phiếu','Thay bản');
    await open(page,maker.token);
    await button(page,'Sửa đổi').click();
    await page.locator('form.metadata-form:visible [id$="-field-title"]').fill('Mẫu B');
    const saved=page.waitForResponse(r=>r.url().endsWith(item+'/amend'));
    await button(page,'Lưu bản nháp').click();
    const next=await saved;
    expect(next.status(),await next.text()).toBe(201);
    const revised=await next.json();
    expect(revised.data.title).toBe('Mẫu B');
    expect(revised.id).not.toBe(id);
    expect(revised.status).toBe('draft');
    const original=await (await request.get(item,{headers:auth(maker.token)})).json();
    expect(original.status).toBe('cancelled');
    expect(original.data.title).toBe('Mẫu A');
  } finally {await review.close()}
});

test('reviewed Frappe workflow requires a complete role map and enforces maker/checker separation',async({request})=>{
  const {token,tenant}=isolatedQaAdmin('workflow-import');
  test.skip(!token,'Requires a disposable dev API');
  const headers=t=>({Authorization:'Bearer '+t});
  const workflow={
    document_type:'Equipment Loan',initial_state:'Draft',
    role_map:{Requester:'editor',Manager:'approver'},
    states:[{state:'Draft',doc_status:'0'},{state:'In Review',doc_status:0},{state:'Approved',doc_status:1}],
    transitions:[
      {state:'Draft',action:'Send',next_state:'In Review',allowed:'Requester',allow_self_approval:1},
      {state:'In Review',action:'Approve',next_state:'Approved',allowed:'Manager',allow_self_approval:0}
    ]
  };
  const permissions=[
    {role:'Requester',read:1,create:1,write:1},
    {role:'Manager',read:1,submit:1}
  ];
  const convert=(mapping,apply=true,policy={})=>request.post('/api/import/frappe?apply='+apply,{
    headers:headers(token),data:{name:'Equipment Loan',is_submittable:1,
      fields:[{fieldtype:'Data',fieldname:'title',reqd:1}],openviet_workflow:mapping,...policy}
  });
  for(const invalid of [
    {...workflow,role_map:{Requester:'editor'}},
    {...workflow,states:[...workflow.states,{state:'Lost',doc_status:0}]},
    {...workflow,transitions:workflow.transitions.map(t=>({...t,condition:'doc.qty > 0'}))},
    {...workflow,states:workflow.states.map(s=>({...s,update_field:'amount'}))},
    {...workflow,initial_state:'Missing'}
  ]) expect((await convert(invalid)).status()).toBe(422);
  const dry=await (await convert(workflow,false)).json();
  expect(dry.dry_run_valid).toBe(true);
  expect(dry.doctype.workflow.transitions[1]).toMatchObject({forbid_creator:true,allowed_roles:['approver']});
  const reviewed={permissions,openviet_role_map:workflow.role_map};
  expect((await convert(workflow,true,{...reviewed,permissions:[permissions[0],{role:'Manager',read:1}]})).status()).toBe(422);
  expect((await convert({...workflow,role_map:{Requester:'editor',Manager:'editor'}},true,reviewed)).status()).toBe(422);
  expect((await convert(workflow,true,reviewed)).status()).toBe(201);
  const maker=isolatedQaUser('maker',tenant,'editor').token;
  const self=isolatedQaUser('maker',tenant,'approver').token;
  const manager=isolatedQaUser('manager',tenant,'approver').token;
  const path='/api/docs/custom/EquipmentLoan';
  const draft=await request.post(path,{headers:headers(maker),data:{data:{title:'QA'}}});
  expect(draft.status()).toBe(201);
  const id=(await draft.json()).id;
  const step=(who,action,expected_version)=>request.post(path+'/'+id+'/workflow',{
    headers:headers(who),data:{action,expected_version}
  });
  expect((await step(maker,'send',1)).status()).toBe(200);
  expect((await step(self,'approve',2)).status()).toBe(403);
  const doc=await (await step(manager,'approve',2)).json();
  expect(doc).toMatchObject({status:'submitted',workflow_state:'approved',version:3});
});
