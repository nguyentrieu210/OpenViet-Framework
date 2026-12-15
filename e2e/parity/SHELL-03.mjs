import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('SHELL-03 · GIS aliases, loaded features and coordinates stay in the active project',async t=>{
  const {page,find,button,input}=await session(t);
  for(const term of ['DI','DIST','distance','đo khoảng cách','do khoang cach']){
    await expect((await find(term)).first()).toHaveAttribute('data-command','gis:map.measure_distance');
  }
  await page.keyboard.press('Enter');
  await expect(button('Đo khoảng cách')).toHaveAttribute('aria-pressed','true');
  await button('Đo khoảng cách').click();
  for(const [alias,id] of Object.entries({
    PLUGIN:'workspace.plugins',SURVEY:'workspace.survey',PLOT:'project.print',LA:'layer.manage',
    EDITHISTORY:'edit.history',TOOLBOX:'workspace.processing',MAPSELECT:'map.select',
    IDENTIFYALL:'map.identify',TEMPORAL:'map.temporal',SNAP:'edit.snap',POINT:'edit.add_point',
  }))await expect((await find(alias)).first()).toHaveAttribute('data-command','gis:'+id);
  await expect((await find('ZI')).first()).toHaveAttribute('data-command','gis:map.zoom_in');
  await expect((await find('lớp: ranh gioi')).first()).toContainText('Ranh giới');
  await page.keyboard.press('Enter');
  await expect(page.locator('.gis-layer[data-active=true] strong')).toHaveText('Ranh giới');
  await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
  await page.keyboard.press('Enter');
  await expect(page.locator('.gis-layer[data-active=true] strong')).toHaveText('Điểm khảo sát');
  await page.getByLabel('Hiển thị tọa độ').selectOption('center');
  await expect(await find('xy:181,89')).toHaveCount(0);
  await expect((await find('tọa độ:108.5;11.7')).first()).toHaveAttribute('data-command','gis:locator.xy');
  await page.waitForTimeout(480);
  await page.keyboard.press('Enter');
  await expect(input).toBeHidden();
  await expect(page.getByLabel('Giá trị tọa độ')).toHaveValue(/108\.50+.*11\.70+/);
  await page.locator('.gis-layer').filter({hasText:'Điểm khảo sát'}).locator('input[type=checkbox]').uncheck();
  await expect(await find('đối tượng: Mốc A')).toHaveCount(0);
});

test('SHELL-03 · find personal titles and original names without selecting a sibling',async t=>{
  const {page,find,service}=await session(t);
  const id=service.layers[1].wire.id;
  const target=page.locator('[data-tree-layer="'+id+'"]');
  await target.press('F2');
  const input=page.getByLabel('Tên hiển thị riêng',{exact:true});
  await input.fill('Rừng nguyên sinh');
  await input.press('Enter');
  await page.reload();
  await expect(target).toHaveText(/Rừng nguyên sinh/);
  for(const query of ['lớp: rung nguyen sinh','layer: ranh gioi']){
    const hit=(await find(query)).first();
    await expect(hit).toHaveAttribute('data-command','gis:locator.layer.'+id);
    await expect(hit).toContainText('Rừng nguyên sinh');
    await page.keyboard.press('Enter');
    await expect(page.locator('.gis-layer[data-active=true] strong')).toHaveText('Rừng nguyên sinh');
  }
});

test('SHELL-03 · server search is explicit, late results ignored, context and limits visible',async t=>{
  const {page,find,service}=await session(t);
  const layer=service.layers[0].wire;
  let calls=0;
  await page.route('**/navigation/locator?*',async route=>{
    ++calls;
    const term=new URL(route.request().url()).searchParams.get('q');
    if(term==='cũ')await new Promise(r=>setTimeout(r,250));
    await route.fulfill({json:{account_id:service.respond('/api/v1/me').json.id,organization_id:layer.organization_id,
      project_id:layer.project_id,truncated:true,items:[{kind:'feature',layer_id:layer.id,layer_name:layer.name,
        layer_revision:layer.layer_revision,source_id:layer.source_id,schema_revision:layer.source.schema_revision,
        content_revision:layer.source.content_revision,feature_id:'sample',label:'Kết quả '+term}]}}).catch(()=>{});
  });
  await (await find('LOCATOR')).first().click();
  const dialog=page.getByRole('dialog',{name:'Tìm trong dự án'});
  const input=dialog.getByLabel('Từ khóa dự án');
  await input.fill('cũ');
  expect(calls).toBe(0);
  await input.press('Enter');
  await expect.poll(()=>calls).toBe(1);
  await input.fill('mới');
  await input.press('Enter');
  await expect(dialog).toContainText('Kết quả mới');
  await expect(dialog).toContainText('thu hẹp');
  await page.waitForTimeout(300);
  await expect(dialog).not.toContainText('Kết quả cũ');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
