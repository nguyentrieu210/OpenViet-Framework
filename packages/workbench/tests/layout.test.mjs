import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutStorageKey,loadPersistedLayout,savePersistedLayout} from '../src/layout.ts';

const store=new Map();
let failing=false;
globalThis.window={localStorage:{
  getItem:key=>{if(failing)throw new Error('storage disabled');return store.get(key)??null},
  setItem:(key,value)=>store.set(key,value),
  removeItem:key=>store.delete(key),
}};
const known=new Set(['overview','doctype']);
const layout={grid:{root:{type:'branch',data:[]},width:800,height:600,orientation:'HORIZONTAL'},
  panels:{overview:{id:'overview',contentComponent:'overview',title:'Tổng quan'}}};

test('restores a valid layout only for the same tenant workspace and user',()=>{
  savePersistedLayout('tenant-a','alice',layout);
  assert.deepEqual(loadPersistedLayout('tenant-a','alice',known),layout);
  assert.equal(loadPersistedLayout('tenant-b','alice',known),null);
  assert.equal(loadPersistedLayout('tenant-a','bob',known),null);
});

test('missing, corrupt, stale, empty or unknown layouts fall back to the default',()=>{
  const key=layoutStorageKey('tenant-a','alice');
  for(const bad of ['{not json','null',{version:2,layout},{version:1},{version:1,layout:{grid:layout.grid}},
    {version:1,layout:{...layout,panels:{}}},
    {version:1,layout:{...layout,panels:{x:{id:'x'}}}},
    {version:1,layout:{...layout,panels:{x:{id:'x',contentComponent:'removed-panel'}}}}]){
    store.set(key,typeof bad==='string'?bad:JSON.stringify(bad));
    assert.equal(loadPersistedLayout('tenant-a','alice',known),null,JSON.stringify(bad));
  }
  store.clear();
  assert.equal(loadPersistedLayout('tenant-a','alice',known),null);
  savePersistedLayout('tenant-a','alice',layout);
  failing=true;
  assert.equal(loadPersistedLayout('tenant-a','alice',known),null);
  failing=false;
});
