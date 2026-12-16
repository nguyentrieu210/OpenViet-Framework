import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupPlan,pickLayers,moveLayers,treeRows,invalidPath} from '../src/gis/layerTree.ts';
const layer=(id,group,readable=true)=>({meta:{id,readable},ref:{group}});
const rows=[layer('a','A/B'),layer('b','C'),layer('c','A/B/D'),layer('d','A'),layer('e','A/B'),layer('z','A/B',false)];
const names=rows=>rows.map(r=>r.meta.id);
test('Tree consolidates interleaved nested groups without changing server paint order',()=>{
  assert.deepEqual(names(treeRows(rows)),['a','c','e','d','b','z']);
  assert.deepEqual(names(rows),['a','b','c','d','e','z']);
});
test('Ctrl toggles, shift ranges use only visible rows and allow reverse selection',()=>{
  const visible=['a','c','b'];
  assert.deepEqual([...pickLayers(visible,new Set(['d','a']),'b','c',true,true)],['a','c','b']);
  assert.deepEqual([...pickLayers(visible,new Set(['c','b']),'c','c',false,true)],['b']);
  assert.deepEqual([...pickLayers(visible,new Set(),'d','a',true,false)],['a']);
});
test('Editing a parent preserves descendants and removes only the requested level',()=>{
  const edit={kind:'rename',from:'A/B',ids:['a','c','e']};
  const plan=groupPlan(rows,edit,' Mới / Mốc ');
  assert.deepEqual([...plan],[['a','Mới/Mốc'],['c','Mới/Mốc/D'],['e','Mới/Mốc']]);
  const dissolve=groupPlan(rows,{...edit,kind:'dissolve'},'');
  assert.equal(dissolve.get('c'),'A/D');
  assert.equal(dissolve.get('e'),'A');
  assert.equal(rows[0].ref.group,'A/B');
});
test('Reject cycles, collisions, invalid paths, unreadable and missing ids before any writes',()=>{
  const edit={kind:'rename',from:'A/B',ids:['a','c','e']};
  for(const path of ['A/B/D/X','C','X/Y/Z/T','X//Y','x'.repeat(201),' '])assert.throws(()=>groupPlan(rows,edit,path));
  for(const id of ['z','unknown'])assert.throws(()=>groupPlan(rows,{kind:'assign',ids:['a',id]},'Test'));
  assert.equal(invalidPath('🌱'.repeat(200)),false);
  assert.equal(rows[0].ref.group,'A/B');
});
test('Reordering a batch retains mutual order and rejects stale or inaccessible drag sources',()=>{
  assert.deepEqual(names(moveLayers(rows,new Set(['c','a']),'d',true)),['b','d','a','c','e','z']);
  for(const ids of [['a','b'],['z'],['missing']])assert.equal(moveLayers(rows,new Set(ids),'b',true),rows);
});
