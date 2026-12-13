import {test,expect} from '@playwright/test';
import {isolatedQaAdmin,isolatedQaUser,loginToWorkbench} from './helpers.mjs';
import {readFileSync} from 'node:fs';

test('named DocPerm profiles, masked suffixes, child protection and typed business rules',async({page,request})=>{
  test.setTimeout(60000);
  const admin=isolatedQaAdmin('installer');
  test.skip(!admin.token,'Requires a disposable development API');
  const user=id=>isolatedQaUser(id,admin.tenant,'editor');
  const clerk=user('clerk'), plain=user('plain');
  const reader=isolatedQaUser('reader',admin.tenant,'viewer');
  const headers=who=>({Authorization:'Bearer '+who.token});
  const post=(path,data,who=admin)=>request.post(path,{headers:headers(who),data});
  const get=(path,who)=>request.get(path,{headers:headers(who)});
  const apply=data=>post('/api/import/frappe?apply=true',data);
  const source=JSON.parse(readFileSync(new URL('../examples/toolroom/SupplyCheck.json',import.meta.url),'utf8'));
  const child={name:'SupplyDetail',istable:1,fields:[{fieldname:'label',fieldtype:'Data',reqd:1}]};
  await expect(await apply(child)).toBeOK();
  expect((await apply(source)).status()).toBe(422);
  const role={name:'warehouse_clerk',label:'Thủ kho',capability_roles:['editor'],enabled:true,expected_revision:null};
  await expect(await post('/api/admin/roles',role)).toBeOK();
  for (const bad of [
    {openviet_role_profiles:{warehouse_clerk:'approver'}},
    {openviet_role_profiles:{warehouse_clerk:'admin'}},
    {openviet_masks:{refcode:{roles:['plain'],suffix:4}}},
    {openviet_masks:{refcode:{roles:['warehouse_clerk'],suffix:9}}},
    {openviet_logic:{script:'arbitrary'}},
    {openviet_logic:{business_rules:[{when:[{field:'refcode',op:'is_set'}],action:'reject',value:'private'}]}},
  ]) expect((await apply({...source,...bad})).status()).toBe(422);
  const result=await apply(source);
  expect(result.status(),await result.text()).toBe(201);
  expect((await result.json()).permission_plan).toHaveLength(4);
  await expect(await request.put('/api/admin/users',{headers:headers(admin),data:{
    user_id:'clerk',display_name:'Thủ kho',roles:[role.name],status:'active',user_type:'system'
  }})).toBeOK();
  const path='/api/docs/custom/SupplyCheck';
  const data={title:'Mẫu kho',price:'12.25',qty:3};
  expect((await post(path,{data},plain)).status()).toBe(403);
  expect((await post(path,{data:{...data,qty:0}},clerk)).status()).toBe(422);
  expect((await post(path,{data:{...data,details:[{label:'hidden'}]}},clerk)).status()).toBe(403);
  const created=await post(path,{data},clerk);
  expect(created.status(),await created.text()).toBe(201);
  const doc=await created.json();
  expect(doc.data.total).toBe('36.75');
  const url=path+'/'+doc.id;
  const patch=(who,v,data)=>request.patch(url,{headers:headers(who),data:{expected_version:v,data}});
  await expect(await patch(admin,1,{details:[{label:'inside'}],refcode:'OVN-123456789'})).toBeOK();
  const own=await (await get(url,clerk)).json();
  expect(own.data).not.toHaveProperty('details');
  expect(own.data).not.toHaveProperty('refcode');
  expect((await get(path+'?sort_by=refcode',clerk)).status()).toBe(403);
  expect((await get(url+'/masked-values',plain)).status()).toBe(403);
  expect((await (await get(url+'/masked-values',clerk)).json()).values).toEqual({refcode:'••••789'});
  expect((await (await get(url+'/masked-values',reader)).json()).values).toEqual({});
  expect((await (await get(url,reader)).json()).data.details[0].label).toBe('inside');
  expect((await patch(clerk,2,{refcode:'changed'})).status()).toBe(403);
  const updated=await patch(clerk,2,{qty:4});
  expect(updated.status(),await updated.text()).toBe(200);
  expect((await updated.json()).data.total).toMatch(/^49(?:\.0+)?$/);
  const full=(await (await get(url,admin)).json()).data;
  expect(full.details[0].label).toBe('inside');
  expect(full.refcode).toBe('OVN-123456789');
  await loginToWorkbench(page,clerk.token);
  await page.keyboard.press('Control+k');
  const palette=page.locator('dialog.command-dialog:not(.session-dialog)');
  await palette.locator('input').fill(source.name);
  await palette.getByRole('option').filter({hasText:source.name}).first().click();
  await page.getByRole('row').filter({hasText:data.title}).getByRole('button',{name:'Mở',exact:true}).click();
  await expect(page.getByLabel('Mã đối chiếu đã che')).toHaveText('••••789');
  await expect(page.locator('body')).not.toContainText('OVN-123456789');
  await expect(await patch(admin,3,{refcode:'abc'})).toBeOK();
  expect((await (await get(url+'/masked-values',clerk)).json()).values).toEqual({refcode:'••••'});
});

test('Single DocType maps reviewed permissions and retains one record per tenant',async({request})=>{
  const admin=isolatedQaAdmin('single');
  test.skip(!admin.token,'Requires a disposable development API');
  const headers={Authorization:'Bearer '+admin.token};
  const reader={Authorization:'Bearer '+isolatedQaUser('reader',admin.tenant,'viewer').token};
  const path='/api/docs/custom/OfficeDefaults';
  const schema={
    name:'Office Defaults',issingle:1,fields:[{fieldname:'office',fieldtype:'Data',reqd:1}],
    permissions:[{role:'Reader',read:1}],openviet_role_map:{Reader:'viewer'}
  };
  const apply=await request.post('/api/import/frappe?apply=true',{headers,data:schema});
  expect(apply.status(),await apply.text()).toBe(201);
  expect((await apply.json()).doctype.is_single).toBe(true);
  const data={data:{office:'Đà Nẵng'}};
  expect((await request.post(path,{headers,data})).status()).toBe(201);
  expect((await request.post(path,{headers,data})).status()).toBe(409);
  const found=await request.get(path,{headers:reader});
  expect((await found.json()).total).toBe(1);
  expect((await request.post(path,{headers:reader,data})).status()).toBe(403);
});
