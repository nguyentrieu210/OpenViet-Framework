import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {mapTools} from '../../packages/workbench/src/gis/assistant.ts';
import {safeTool} from '../../packages/workbench/src/assistantTools.ts';

test('COLLAB-04 · one use, pinned preview and no model writes',()=>{
  const ask=mapTools(),calls=[];
  const meta={id:'l',name:'Lớp',contentRevision:'a',fields:[{id:'name',name:'Tên'}],canAttributes:true,readable:true};
  const row={visible:true,meta,features:[]};
  const m={connected:true,prefs:new Map(),layer:row,layers:[row],feature:{id:'a',properties:{name:'Cũ'}},
    validateAttribute:()=> 'Mới',prepare:(...args)=>calls.push(args)};
  const tool={name:'propose_attribute',query:JSON.stringify(['Tên','Mới'])};
  assert.ok(!safeTool(tool)&&safeTool(tool,true));
  const open=()=>({name:'open_draft',query:ask(m,tool).hits[0].key});
  const first=open();assert.ok(!safeTool(first));
  meta.contentRevision='b';ask(m,first);assert.equal(calls.length,0);
  const second=open();meta.canAttributes=false;ask(m,second);meta.canAttributes=true;
  ask(m,second);assert.equal(calls.length,0);
  const third=open();ask(m,third);ask(m,third);
  assert.deepEqual(calls,[['save',m.feature,{name:'Mới'}]]);
});
test('COLLAB-04 · typed GIS change stops in standard form',async t=>{
  const {page,find,button,service}=await session(t);
  await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
  await page.keyboard.press('Enter');
  await expect(page.locator('.gis-inspect h3')).toHaveText('Mốc A');
  const leaks=[];
  page.on('request',r=>{if(r.postData()?.includes('Mốc Bắc'))leaks.push(r.url())});
  await button('OpenViet AI').click();
  const cmd=page.getByLabel('Nhập lệnh AI');
  await cmd.fill('Sửa thuộc tính Tên thành Mốc Bắc');await cmd.press('Enter');
  await expect(page.getByText(/Mốc A → Mốc Bắc/)).toBeVisible();
  // The preview names the layer, scope and pinned content revision before any draft opens.
  await expect(page.getByText(/Điểm khảo sát · 1 đối tượng · a · phiên bản 0{11}/)).toBeVisible();
  await button('Mở bản nháp').click();
  const dlg=page.getByRole('dialog',{name:'Sửa thuộc tính'});
  await expect(dlg.getByLabel(/^Tên/)).toHaveValue('Mốc Bắc');
  await dlg.getByRole('button',{name:'Hủy',exact:true}).click();
  await expect(dlg).toHaveCount(0);
  // F5: the proposal lives only in memory, so a reload neither replays it nor reopens the draft.
  await page.reload();
  await expect(page.locator('.gis-layer')).toHaveCount(2);
  await expect(page.getByText(/Mốc A → Mốc Bắc/)).toHaveCount(0);
  await expect(dlg).toHaveCount(0);
  assert.deepEqual(leaks,[]);assert.equal(service.layers[0].items[0].attributes.name,'Mốc A');
});
