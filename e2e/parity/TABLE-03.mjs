import test from 'node:test';
import assert from 'node:assert/strict';
import {rectangle,combineIds,collectIds,originals} from '../../packages/workbench/src/gis/attributeQuery.ts';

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
