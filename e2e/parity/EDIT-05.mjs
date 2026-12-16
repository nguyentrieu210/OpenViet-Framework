import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {GisClient} from '../../packages/workbench/src/gis/api.ts';
import {session} from './session.mjs';

test('EDIT-05 · an overlap trims only the second polygon and stale proposals cannot be applied',async()=>{
  const layer={organizationId:crypto.randomUUID(),projectId:crypto.randomUUID(),sourceId:crypto.randomUUID(),
    geometryType:'Polygon',readable:true,contentRevision:'a'.repeat(64)};
  const shape={type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]};
  const fix={geometry:shape,feature_id:'b'};
  const rule={id:'rule',kind:'must_not_overlap',count:1,truncated:false};
  const wire={source_id:layer.sourceId,content_revision:layer.contentRevision,rules:[rule],items:[
    {rule:rule.id,kind:rule.kind,feature_id:'a',other:'b',geometry:shape,fix}]};
  const api=new GisClient(async(path,req)=>{
    assert.equal(req.method,'GET');assert.ok(path.endsWith('/sources/'+layer.sourceId+'/topology-errors'));
    return Response.json(wire);
  });
  assert.equal((await api.topologyErrors(layer)).issues[0].fixId,'b');
  fix.feature_id='a';await assert.rejects(api.topologyErrors(layer),e=>e.status===502);
  fix.feature_id='b';rule.count=3;await assert.rejects(api.topologyErrors(layer),e=>e.status===502);
  wire.content_revision='b'.repeat(64);await assert.rejects(api.topologyErrors(layer),e=>e.status===409);
  await assert.rejects(api.topologyErrors({...layer,readable:false}),e=>e.status===403);
});

test('EDIT-05 · no rules, a clean check and a real violation have distinct states',async t=>{
  const {page,button,service}=await session(t);
  const {wire}=service.layers[0];
  const result={source_id:wire.source.id,content_revision:wire.source.content_revision,rules:[],items:[]};
  await page.route('**/sources/*/topology-errors',route=>route.fulfill({json:result}));
  await page.locator('.gis-layer button[title="Điểm khảo sát"]').click();
  const dialog=page.locator('.ovg-geometry');
  const show=async text=>{
    await button('Kiểm tra cấu trúc hình học').click();
    await expect(dialog).toContainText(text);
    await expect(dialog.getByRole('button',{name:'Ghi giao dịch'})).toHaveCount(0);
    await page.keyboard.press('Escape');
  };
  await show('chưa có quy tắc');
  const rule={id:'cover',kind:'must_be_covered_by',count:0,truncated:false};
  result.rules.push(rule);await show('Không phát hiện lỗi');
  rule.count=1;result.items.push({rule:rule.id,kind:rule.kind,feature_id:'a',other:null,geometry:service.layers[0].items[0].geometry,fix:null});
  await show('Ngoài vùng phủ');
});
