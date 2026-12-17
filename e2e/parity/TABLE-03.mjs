import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {rectangle,combineIds,collectIds,originals,expression} from '../../packages/workbench/src/gis/attributeQuery.ts';
import {queryPolygon} from '../../packages/workbench/src/gis/mapSelection.ts';

test('TABLE-03 · set operations, spatial predicate, abort and duplicate page rejection',async()=>{
  const a=new Set(['a','b']),b=new Set(['b','c']);
  for(const [mode,result] of Object.entries({add:['a','b','c'],replace:['b','c'],remove:['a'],intersect:['b'],invert:['c']}))
    assert.deepEqual([...combineIds(a,b,mode)],result);
  assert.deepEqual([...combineIds(a,new Set(),'intersect')],[]);
  assert.deepEqual([...combineIds(a,new Set(),'remove')],['a','b']);
  assert.equal(rectangle('105 9 107 11','within').geometry.coordinates[0].length,5);
  assert.throws(()=>rectangle('107 9 104 12','within'));
  const first={rows:Array.from({length:100},(_,i)=>({id:String(i)})),offset:0,total:101,fingerprint:'1'};
  const ctrl=new AbortController(),last={...first,offset:100,rows:[{id:'100'}]};
  assert.equal((await collectIds(first,async()=>last,ctrl.signal)).size,101);
  for(const delta of [{fingerprint:'2'},{total:102},{rows:[{id:'99'}]}])
    await assert.rejects(collectIds(first,async()=>({...last,...delta}),ctrl.signal));
  await assert.rejects(collectIds(first,async()=>{ctrl.abort();return last},ctrl.signal));
  const client={features:async()=>({features:[{id:'z'}],next:null})};
  await assert.rejects(originals(client,{}, {},[],new Set(['a','b','c','d','e','f','z']),new AbortController().signal));
});

test('TABLE-03 · AND/OR/NOT rows and WGS 84 polygons build the typed server filter',()=>{
  const fields=[{id:'name',type:'text',nullable:true},{id:'n',type:'integer',nullable:false}];
  const row=(field,op,raw,negate=false)=>({field,op,raw,negate});
  assert.equal(expression(fields,[row('','eq','')],'and'),undefined);
  assert.deepEqual(expression(fields,[row('n','gte','2'),row('','eq','')],'or'),{field:'n',op:'gte',value:2});
  assert.deepEqual(expression(fields,[row('name','contains','Cừu',true),row('n','eq','0')],'or'),
    {op:'or',conditions:[{op:'not',condition:{field:'name',op:'contains',value:'Cừu'}},{field:'n',op:'eq',value:0}]});
  assert.throws(()=>expression(fields,[row('gone','eq','1')],'and'),/schema/);
  assert.throws(()=>expression(fields,Array(7).fill(row('n','eq','1')),'and'),/6/);
  const ring=[[105,9],[107,9],[106,11],[105,9]];
  assert.deepEqual(queryPolygon('105 9\n107 9\n106 11','within'),{predicate:'within',crs_code:4326,geometry:{type:'Polygon',coordinates:[ring]}});
  assert.deepEqual(queryPolygon('105,9; 107,9; 106,11; 105,9','within').geometry.coordinates,[ring]);
  for(const bad of ['','105 9\n107 9','105 9\n107 11\n107 9\n105 11','105 9\n107 9\n106 95','105 9\n107 x\n106 11','105 9 1\n107 9\n106 11'])
    assert.throws(()=>queryPolygon(bad,'within'),bad);
});

test('TABLE-03 · table conditions and polygon reach the query, then intersect, add and remove from the selection',async t=>{
  const {page,service,button}=await session(t);
  const {wire,items}=service.layers[0],s=wire.source,bodies=[];
  await page.route('**/layers/'+wire.id+'/query',route=>{
    const body=route.request().postDataJSON(),spatial=!!body.spatial_filter;bodies.push(body);
    return route.fulfill({json:{layer_id:wire.id,source_id:s.id,stored_crs:4326,content_revision:s.content_revision,
      schema_revision:s.schema_revision,attribute_only:!spatial,items:items.map(r=>({...r,geometry:spatial?r.geometry:null})),
      selection_feature_ids:items.map(r=>r.feature_id),query_fingerprint:'d'.repeat(64),total_count:items.length,offset:0,limit:100,has_more:false}});
  });
  await page.locator('.gis-layer button[title="Điểm khảo sát"]').click();
  await button('Bảng thuộc tính').click();await button('Truy vấn toàn lớp').click();
  const table=page.locator('.ovg-query'),label=name=>table.getByLabel(name,{exact:true});
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await label('Trường lọc').selectOption('name');await label('Giá trị lọc').fill('B');await label('Phủ định').check();
  await button('+ Điều kiện').click();await label('Kết hợp điều kiện').selectOption('or');
  await label('Trường lọc 2').selectOption('name');await label('Điều kiện 2').selectOption('eq');await label('Giá trị lọc 2').fill('Mốc B');
  await label('Lọc theo vị trí').selectOption('polygon');
  await label('Đa giác WGS 84').fill('108.43 11.93\n108.46 11.93\n108.46 11.95\n108.43 11.95');
  await button('Truy vấn').click();
  await expect(table.locator('tbody tr')).toHaveCount(2);
  const sent=bodies.at(-1);
  assert.deepEqual(sent.attribute_filter,{op:'or',conditions:[{op:'not',condition:{field:'name',op:'contains',value:'B'}},{field:'name',op:'eq',value:'Mốc B'}]});
  assert.deepEqual(sent.spatial_filter,{predicate:'intersects',crs_code:4326,geometry:{type:'Polygon',
    coordinates:[[[108.43,11.93],[108.46,11.93],[108.46,11.95],[108.43,11.95],[108.43,11.93]]]}});
  assert.equal(sent.attribute_only,false);
  const apply=async mode=>{await label('Phép chọn').selectOption(mode);await button('Áp dụng').click()};
  await apply('intersect');await expect(button('Bỏ chọn (0)')).toBeDisabled();
  await apply('add');await expect(button('Bỏ chọn (2)')).toBeEnabled();
  await expect(table.getByLabel('Chọn dòng b',{exact:true})).toBeChecked();
  await apply('remove');await expect(button('Bỏ chọn (0)')).toBeDisabled();
  await button('Xóa điều kiện 2').click();await label('Giá trị lọc').fill('');await button('Truy vấn').click();
  await expect(table.getByRole('alert')).toHaveText('Cần chuỗi để tìm.');
  assert.equal(bodies.length,2);
});
