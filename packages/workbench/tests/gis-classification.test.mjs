import test from 'node:test';
import assert from 'node:assert/strict';
import {generate,classesFor,distribution,featureColor} from '../src/gis/classification.ts';
import {patchStyle} from '../src/gis/mapLabels.ts';

function fixture(values){
  return {features:values.map(v=>({properties:{n:v}})),meta:{readable:true,fields:[{id:'n',type:'float'}],id:'1',geometryType:'Point'},
    color:'#123456',visible:true};
}
test('STYLE-02 · QGIS 3.44.16 first upper bound is inclusive, no source attribute rewrites',()=>{
  const row=fixture([0,10,10.01,20,null]);
  const c=generate(row,'equal','n',2);
  assert.deepEqual(c.edges,[0,10,20]);
  c.colors=['#123456','#abcdef','#999999'];
  const next=patchStyle(row,{classes:c});
  assert.equal(next.features,row.features);
  assert.deepEqual(classesFor(next),c);
  assert.deepEqual(distribution(row,c).map(v=>v.count),[2,2,1]);
  assert.deepEqual([0,10,'10,01',20,null,21,-1].map(n=>featureColor(c,{n})),
    [0,0,1,1,2,2,2].map(i=>c.colors[i]));
  assert.equal(classesFor(patchStyle(next,{classes:null})),undefined);
  assert.deepEqual(generate(fixture([5,5,5]),'equal','n').edges,[5,5]);
  assert.deepEqual(generate(fixture([0,0,0,1,2,2]),'quantile','n',5).edges,[0,1,2]);
});
test('STYLE-02 · null, empty strings and typed categories are distinct, changes after save use fallback',()=>{
  const row=fixture(['Khu phố','',false,0,'0',null,undefined]);
  const c=generate(row,'category','n');
  assert.ok(!JSON.stringify(c).includes('Khu phố'));
  assert.equal(c.keys.length,6);
  assert.equal(featureColor(c,{}),featureColor(c,{n:null}));
  assert.equal(featureColor(c,{n:'new'}),c.colors.at(-1));
  assert.equal(new Set(row.features.map(f=>featureColor(c,f.properties))).size,6);
  assert.equal(generate(fixture(Array.from({length:33},(_,i)=>i)),'category','n'),undefined);
});
test('STYLE-02 · inaccessible fields, invalid colors, unexpected keys and inverted bounds are ignored',()=>{
  const row=fixture([0,2]);
  const c=generate(row,'equal','n',2);
  for(const change of [{field:'other'},{edges:[0,2,1]},{mode:'eval'},{colors:['#123456','url(e)','red']},{keys:['null']}]){
    assert.equal(classesFor(patchStyle(row,{classes:{...c,...change}})),undefined);
  }
  const next=patchStyle(row,{classes:c});
  next.meta.readable=false;
  assert.equal(classesFor(next),undefined);
  assert.equal(generate(next,'category','n'),undefined);
});
