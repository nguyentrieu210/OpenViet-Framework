import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshot,readThemes,restoreTheme,exclusivePaths,enforceGroups,remapGroups,groupVisibility,
  inOrder,shift,followCamera} from '../src/gis/mapThemes.ts';

function layer(id,group='Cây/Lô'){
  const color='#aa3300';
  return {meta:{id,sourceId:'s'+id,schemaRevision:'v1',readable:true,editable:false},visible:true,color,
    features:[{id:'f',properties:{name:'private-value'}}],
    ref:{layer_id:id,group,visible:true,style:{color,radius:3,width:2,opacity:.72},display:{labelField:'name',future:'ignored'}}};
}
test('DOCK-08 · capture only readable presentation, apply by ID, source and schema, never grant capability',()=>{
  const a=layer('a'),b=layer('b');
  b.meta.readable=false;
  const t=snapshot('A',[a,b]);
  assert.equal(t.pins.length,1);
  assert.doesNotMatch(JSON.stringify(t),/private-value|ignored|editable/);
  const current=layer('a','Other');
  current.ref.display.future='preserved';
  current.color='#112233';
  const r=restoreTheme([current,b],t);
  assert.equal(r.rows[0].color,a.color);
  assert.equal(r.rows[0].ref.group,'Other');
  assert.equal(r.rows[0].ref.display.future,'preserved');
  assert.equal(r.rows[0].meta,current.meta);
  assert.equal(r.rows[0].features,current.features);
  assert.equal(r.rows[1],b);
  for(const change of [{schemaRevision:'v2'},{sourceId:'replaced'},{readable:false}]){
    const row={...current,meta:{...current.meta,...change}};
    const result=restoreTheme([row],t);
    assert.equal(result.skipped,1);assert.equal(result.rows[0],row);
  }
});
test('DOCK-08 · reject duplicate, excessive, corrupt or unpinned stored themes',()=>{
  const t=snapshot('Rừng',[layer('a')]);
  assert.deepEqual(readThemes([t,{...t,name:'RỪNG'}]),[t]);
  assert.deepEqual(readThemes(Array(21).fill(t)),[]);
  assert.throws(()=>snapshot('A',Array(101).fill(layer('a'))));
  for(const patch of [{name:'constructor'},{pins:[{}]},{pins:[null]},{pins:t.pins.concat(t.pins)},{pins:[{...t.pins[0],style:{...t.pins[0].style,color:'url(x)'}}]}]){
    assert.deepEqual(readThemes([{...t,...patch}]),[]);
  }
});
test('DOCK-08 · nested exclusivity follows renamed descendants, not unrelated siblings',()=>{
  const rows=[layer('a'),layer('b'),layer('c','Cây/Lô 2')];
  const path=new Set(['Cây/Lô']);
  const next=enforceGroups(rows,'b',path);
  assert.deepEqual(next.map(r=>r.visible),[false,true,true]);
  assert.deepEqual(exclusivePaths(next),path);
  assert.deepEqual(groupVisibility(next,new Set(['a','b','c']),'a'),new Set(['a','c']));
  assert.deepEqual(remapGroups(path,'Cây','A/B'),new Set(['A/B/Lô']));
  assert.deepEqual(remapGroups(path,'Cây'),new Set(['Lô']));
  assert.deepEqual(remapGroups(path,'Cây/Lô'),new Set());
  assert.deepEqual(rows.map(r=>r.visible),[true,true,true]);
});
test('DOCK-09 · draw order drops stale ids, deduplicates and appends new layers without mutating the tree',()=>{
  const rows=['a','b','c'];
  assert.deepEqual(inOrder(rows,['b','b','denied','a'],v=>v),['b','a','c']);
  assert.deepEqual(shift(rows,1,-1),['b','a','c']);
  assert.deepEqual(rows,['a','b','c']);
});
test('DOCK-09 · all 16 subsets of camera axes preserve unfollowed values',()=>{
  const own={center:[100,11],resolution:3,pitch:25,bearing:90};
  const main={center:[101,12],resolution:.7,pitch:15,bearing:10};
  for(let mask=0;mask<16;mask++){
    const keys=Object.keys(own),axes=keys.filter((k,i)=>mask&(1<<i));
    const result=followCamera(own,main,axes);
    for(const k of keys)assert.deepEqual(result[k],(axes.includes(k)?main:own)[k]);
  }
});
