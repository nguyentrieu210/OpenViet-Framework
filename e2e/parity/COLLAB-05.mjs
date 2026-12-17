import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
test('COLLAB-05 · feature comments, task revision and whole changeset decision',async t=>{
  const {page,find,button,service}=await session(t);
  await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
  await page.keyboard.press('Enter');
  await expect(page.locator('.gis-inspect h3')).toHaveText('Mốc A');
  const {wire}=service.layers[0],id=()=>crypto.randomUUID(),me='00000000-0000-4000-8000-000000000003';
  const scope={source_id:wire.source_id,feature_id:'a'};
  const change={...wire,id:id(),operation_id:id(),actor_display_snapshot:'An',status:'committed',created_at:new Date().toISOString(),
    operation_count:2,operations:[],summary:'Hai mốc',base_content_revision:'e'.repeat(64),
    resulting_content_revision:wire.source.content_revision,reverted_from_changeset_id:null};
  const tasks=[],reviews=[],comments=[{...scope,feature_id:'b',body:'Hàng khác'}],calls=[];
  let revoked=false;
  await page.route('**/changesets?limit=200',r=>r.fulfill({json:{items:[change]}}));
  await page.route('**/changesets/'+change.id,r=>r.fulfill({json:{...change,operations:['a','b'].map((feature_id,ordinal)=>({
    feature_id,ordinal,op_type:'create',before_properties:null,after_properties:{},before_geometry:null,after_geometry:null}))}}));
  await page.route('**/collaboration/**',r=>{
    const q=r.request(),u=new URL(q.url()),kind=u.pathname.split('/collaboration/')[1].split('/')[0];
    if(revoked)return r.fulfill({status:403,json:{}});
    if(q.method()==='GET'){
      if(kind==='comments')assert.equal(u.searchParams.get('feature_id'),'a');
      return r.fulfill({json:{items:({members:[{id:me,display_name:'An'}],tasks,comments,reviews})[kind]}});
    }
    assert.ok(q.headers()['x-openvietgis-csrf']);
    const data=q.postDataJSON();calls.push(q.method()+' '+kind);
    if(kind==='comments')comments.push({...data,id:id(),author_name:'An',created_at:change.created_at});
    if(kind==='tasks'&&q.method()==='POST')tasks.push({...data,id:id(),assignee_name:'An',revision:7,status:'todo'});
    if(q.method()==='PATCH'){assert.equal(data.revision,7);tasks[0].status=data.status}
    if(kind==='reviews'&&!data.status)reviews.push({...data,source_id:scope.source_id,content_revision:wire.source.content_revision,id:id(),status:'pending'});
    if(kind==='reviews'&&data.status)reviews[0].status=data.status;
    return r.fulfill({json:{ok:true}});
  });
  page.on('dialog',d=>d.accept());
  const box=page.locator('.ovg-team');
  await box.locator('summary').first().click();
  await expect(box).toContainText('2 thao tác');await expect(box).not.toContainText('Hàng khác');
  await box.locator('textarea').fill('Kiểm tra tọa độ');await button('Gửi bình luận').click();
  await expect(box.locator('p')).toContainText('Kiểm tra tọa độ');
  await box.getByLabel('Thành viên dự án').selectOption(me);
  await box.locator('textarea').fill('Rà soát');await button('Giao việc').click();
  await box.getByLabel('Tiến độ Rà soát').selectOption('done');
  await expect(box.getByLabel('Tiến độ Rà soát')).toHaveValue('done');
  await button('Gửi duyệt cả đợt').click();await button('Duyệt cả đợt').click();
  await expect(box).toContainText('Đã duyệt');
  assert.deepEqual(calls,['POST comments','POST tasks','PATCH tasks','POST reviews','POST reviews']);
  // A second session comments while this one types: refresh keeps the draft and shows every message once.
  const refresh=box.getByRole('button',{name:'Làm mới',exact:true});
  await box.locator('textarea').fill('Nháp đang gõ');
  comments.push({...scope,id:id(),body:'Từ phiên khác',author_name:'Bình',created_at:change.created_at});
  await refresh.click();
  await expect(box.getByText('Từ phiên khác')).toHaveCount(1);
  await expect(box.getByText('Kiểm tra tọa độ')).toHaveCount(1);
  await expect(box.locator('textarea')).toHaveValue('Nháp đang gõ');
  // Access removed: the next refresh shows the refusal and no longer lists the thread.
  revoked=true;
  await refresh.click();
  await expect(box.getByRole('alert')).toBeVisible();
  await expect(box).not.toContainText('Từ phiên khác');
  await expect(box.locator('textarea')).toHaveCount(0);
  assert.equal(calls.length,5);
});
