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
test('STYLE-02 · Jenks, standard deviation and pretty breaks follow 0c49d376, Jenks matches QGIS 3.44',()=>{
  const edges=(values,mode,k)=>generate(fixture(values),mode,'n',k).edges;
  const groups=[1,2,3,4,5,20,21,22,23,50,51,52,53,54,100,101,102];
  // QgsClassificationJenks 3.44.3 on the same values: lower bound, then the upper bound of each class.
  assert.deepEqual(edges(groups,'jenks',4),[1,5,23,54,102]);
  assert.deepEqual(edges(groups,'jenks',5),[1,2,5,23,54,102]);
  assert.deepEqual(edges([0,10,10.01,20,null],'jenks',2),[0,0,20]);
  assert.deepEqual(edges([0,10,10.01,20],'jenks',4),[0,0,10,10.01,20]);
  // computeBreaks in OpenVietGis 0c49d376 symbology/graduated.ts.
  assert.deepEqual(edges(groups,'pretty',4),[0,50,100,150]);
  assert.deepEqual(edges([0,10,10.01,20],'pretty',4),[0,5,10,15,20]);
  assert.deepEqual(edges(groups,'stddev',2),[1,39.05882352941177,102]);
  assert.deepEqual(edges([0,10,10.01,20],'stddev',4),[0,2.9314308623094334,10.0025,17.073569137690566,20]);
  for(const mode of ['jenks','stddev','pretty'])assert.deepEqual(edges([5,5,5],mode),[5,5]);
  const row=fixture([0,10,10.01,20,null]),c=generate(row,'jenks','n',2);
  const next=patchStyle(row,{classes:c});
  assert.deepEqual(classesFor(next),c);
  assert.deepEqual(distribution(row,c).map(v=>[v.name,v.count]),[['[0 – 0]',1],['(0 – 20]',3],['Giá trị khác',1]]);
  assert.deepEqual([0,1e-9,20].map(n=>featureColor(c,{n})),[0,1,1].map(i=>c.colors[i]));
  for(const edges of [[0,0,0,20],[0,5,5,20]])assert.equal(classesFor(patchStyle(row,{classes:{...c,edges,colors:['#111111','#222222','#333333','#444444']}})),undefined);
  assert.equal(classesFor(patchStyle(row,{classes:{...c,mode:'natural'}})),undefined);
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
