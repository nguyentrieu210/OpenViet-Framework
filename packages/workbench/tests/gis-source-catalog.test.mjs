import test from 'node:test';
import assert from 'node:assert/strict';
import {collectSources,sameSource} from '../src/gis/sourceCatalog.ts';

test('catalogue refuses stalled cursors, duplicate rows and oversize pages without partial updates',()=>{
  const add=collectSources(),one={id:'1',active:true},two={id:'2',active:true};
  assert.deepEqual(add({sources:[one,{id:'old',active:false}],next:'1'}),[one]);
  for(const sources of [[two,{id:'old'}],[two,two],[],new Array(101).fill(two)])
    assert.throws(()=>add({sources,next:'2'}));
  assert.throws(()=>add({sources:[two],next:'1'}));
  assert.deepEqual(add({sources:[two],next:null}),[two]);
});
test('source resolution is pinned to project, identity, version, CRS and actor access',()=>{
  const a={organizationId:'a',projectId:'b',id:'c',sourceId:'d',schemaRevision:'1',contentRevision:'2',nativeCrs:4326,readable:true,processable:true};
  assert.ok(sameSource(a,{...a}));
  for(const k in a)assert.equal(sameSource(a,{...a,[k]:false}),false);
});
