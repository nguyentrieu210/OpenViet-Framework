import {test,expect} from '@playwright/test';
import {isolatedQaAdmin,isolatedQaUser,loginToWorkbench} from './helpers.mjs';

test('Studio previews and commits reviewed DocPerm rules with the schema',async({page,request})=>{
  test.setTimeout(60000);
  const admin=isolatedQaAdmin('importer');
  test.skip(!admin.token,'Needs a disposable development server');
  const maker=isolatedQaUser('maker',admin.tenant,'editor');
  const viewer=isolatedQaUser('reader',admin.tenant,'viewer');
  const denied=isolatedQaUser('other',admin.tenant,'approver');
  const headers=user=>({Authorization:'Bearer '+user.token});
  const source={
    doctype:'DocType',name:'Survey Review',
    openviet_role_map:{Inspector:'editor',Reader:'viewer'},
    permissions:[
      {role:'Inspector',permlevel:0,read:1,create:1,write:1,if_owner:1,print:1},
      {role:'Inspector',permlevel:1,read:1},
      {role:'Reader',read:1}
    ],
    fields:[
      {fieldname:'title',fieldtype:'Data',reqd:1},
      {fieldname:'private_note',fieldtype:'Data',permlevel:'1'}
    ]
  };
  const apply='/api/import/frappe?apply=true';
  const policy=async()=> (await request.get('/api/permissions',{headers:headers(admin)})).json();
  const original=await policy();
  for(const invalid of [
    {openviet_role_map:{Inspector:'editor'}},
    {openviet_role_map:{Inspector:'admin',Reader:'viewer'}},
    {permissions:[...source.permissions,{role:'Reader',read:1}]},
    {permissions:[...source.permissions,{role:'Reader',permlevel:1,read:1,share:1}]},
    {fields:[source.fields[0],{...source.fields[1],mask:1,default:'sensitive-default'}]},
  ]) {
    const failure=await request.post(apply,{headers:headers(admin),data:{...source,...invalid}});
    expect(failure.status()).toBe(422);
    expect(await failure.text()).not.toContain('sensitive-default');
  }
  expect((await request.post(apply,{headers:headers(maker),data:source})).status()).toBe(403);
  await loginToWorkbench(page,admin.token);
  await page.goto('/studio');
  await page.locator('#workbench-nav').getByRole('button',{name:/DocType Builder/}).click();
  const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'DocType Builder',exact:true})});
  await panel.getByText('Import Frappe JSON',{exact:true}).click();
  const input=panel.getByLabel('Frappe DocType JSON');
  const preview=panel.getByRole('button',{name:'Kiểm tra / Dry run'});
  const applyButton=panel.getByRole('button',{name:'Áp dụng schema'});
  await input.fill(JSON.stringify(source));
  await preview.click();
  const table=panel.getByRole('table',{name:'Quyền sau khi nhập'});
  await expect(table.getByRole('row').filter({hasText:'editor'})).toContainText('Chỉ bản mình tạo');
  await expect(table.getByRole('row').filter({hasText:'viewer'})).toContainText('private_note');
  await expect(table.getByRole('row').filter({hasText:'approver'})).toContainText('Từ chối');
  expect(await policy()).toEqual(original);
  expect(await (await request.get('/api/custom-doctypes',{headers:headers(admin)})).json()).toHaveLength(0);
  await input.fill(JSON.stringify(source,null,2));
  await expect(applyButton).toBeDisabled();
  await preview.click();
  await expect(applyButton).toBeEnabled();
  await applyButton.click();
  await expect(panel.getByText('Đã nhập schema SurveyReview',{exact:true})).toBeVisible();
  await expect(applyButton).toBeDisabled();
  const rules=(await policy()).filter(r=>r.doctype==='SurveyReview');
  expect(rules).toHaveLength(3);
  expect(rules.find(r=>r.role==='editor').readonly_fields).toEqual(['private_note']);
  const path='/api/docs/custom/SurveyReview';
  const created=await request.post(path,{headers:headers(admin),data:{data:{title:'Sample',private_note:'Restricted'}}});
  expect(created.status()).toBe(201);
  const doc=await created.json();
  const read=async(user,suffix='')=>request.get(path+suffix,{headers:headers(user)});
  const visible=await read(viewer,'/'+doc.id);
  expect(visible.status()).toBe(200);
  expect((await visible.json()).data).toEqual({title:'Sample'});
  expect((await read(maker)).status()).toBe(200);
  expect((await (await read(maker)).json()).total).toBe(0);
  expect((await read(denied)).status()).toBe(403);
  expect((await request.post(path+'/'+doc.id+'/print.pdf',{headers:headers(viewer),data:{expected_version:1}})).status()).toBe(403);
  expect((await request.post(path,{headers:headers(maker),data:{data:{title:'Bad',private_note:'forbidden'}}})).status()).toBe(403);
});
