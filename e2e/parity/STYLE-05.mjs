import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {formula} from '../../packages/workbench/src/gis/expressions.ts';

test('STYLE-05 · contract with GIS engine',()=>{
  const data=execFileSync('git',['-C',process.env.OVF_LEGACY_GIS||'../legacy-gis','show',
    '277af6fb062c72a25c0ddd7d5a3c72eefc68d053:contracts/expressions/cases.json'],{encoding:'utf8'});
  const cases=JSON.parse(data).cases,errors=[];
  for(const c of cases){
    try{
      const parse=()=>formula(c.expr,c.fields);
      if(c.parse_error)assert.throws(parse);
      else{
        const run=parse(),go=()=>run(c.attrs??{},{geometry:c.geometry,now:c.now});
        if(c.error)assert.throws(go);else assert.deepEqual(go(),c.result);
      }
    }catch(e){errors.push(c.expr+' '+e.message)}
  }
  assert.deepEqual(errors,[]);
  console.log('GIS expression cases',cases.length);
});
test('STYLE-05 · malformed inputs and bounded output',()=>{
  for(const s of ['alert(1)','constructor.constructor("x")','"secret"','('.repeat(40)+'1'+')'.repeat(40),'1+'.repeat(260)+'1','$area']){
    assert.throws(()=>formula(s,['name'],false),s);
  }
  const run=formula('format("name", "v")');
  assert.throws(()=>run({name:'%1'.repeat(2048),v:'x'.repeat(4096)}));
  assert.equal(formula('"constructor"')({}),null);
});

import {bands,atScale,bind,adjustments,planLabels,displayBytes} from '../../packages/workbench/src/gis/labelPlan.ts';
const firstBand={min:0,max:12,field:'name',expression:'',size:12,color:'#112233'};
const secondBand={...firstBand,min:12,max:24,field:'',expression:'upper("name")'};
const sourceRow=()=>({meta:{id:'L',sourceId:'S',schemaRevision:'R',contentRevision:'V',readable:true,
  fields:[{id:'name'}]},ref:{display:{labelRules:[secondBand,firstBand]}}});
test('STYLE-05 · T165 dải liên tiếp, khoảng trống, biểu thức và dữ liệu sai',()=>{
  const list=bands([secondBand,firstBand],['name'],formula);
  assert.deepEqual(atScale(list,12),secondBand);
  assert.deepEqual(atScale(list,24),secondBand);
  assert.equal(atScale(list,24.1),undefined);
  assert.equal(atScale([list[1]],11),undefined);
  assert.equal(bands(Array.from({length:8},(_,i)=>({...firstBand,min:i,max:i+1}))).length,8);
  assert.throws(()=>bands(Array(9).fill(firstBand)),/8/);
  assert.throws(()=>bands([firstBand,{...secondBand,min:11}]),/chồng lấn/);
  for(const patch of [{min:-1},{max:25},{max:NaN},{size:9.5},{color:'url(bad)'},{field:'other'},
    {field:'',expression:'"missing"'},{expression:'value'},{field:'',expression:' '}])
    assert.throws(()=>bands([{...firstBand,...patch}],['name'],formula));
  const row=sourceRow(),compute=planLabels(row,formula);
  for(const name of [0,false,null,'',{},'Tiếng Việt']){
    const result=compute('a',{name},'cũ');
    assert.equal(result(4)?.text,name===null||name===''||typeof name==='object'?undefined:String(name));
  }
  const dyn=compute('a',{name:'Đồng'},'cũ');
  assert.equal(dyn(12).text,'ĐỒNG');assert.equal(dyn(2).text,'Đồng');assert.equal(dyn(23).text,'ĐỒNG');
  row.ref.display.labelRules=false;
  assert.equal(planLabels(row,formula)('a',{name:'ẩn'},'base')(12),undefined);
});
test('STYLE-05 · T165 phiên bản, quyền đọc, độ dài UTF-8 JSONB và nhãn ẩn',()=>{
  const row=sourceRow(),d=row.ref.display;
  d.labelOverrides=bind(row,[{id:'a',text:'Mốc',rotation:-25,position:[105,12],callout:true},{id:'b',hidden:true}]);
  const plan=planLabels(row,formula),p={name:'Đồng'};
  assert.equal(plan('a',p,'')(12).text,'Mốc');
  assert.equal(plan('b',p,'')(12),undefined);
  for(const key of ['id','sourceId','schemaRevision','contentRevision']){
    const other={...row,meta:{...row.meta,[key]:'khác'}};
    assert.equal(adjustments(other),undefined);
    assert.equal(planLabels(other,formula)('a',p,'')(12).text,'ĐỒNG');
  }
  for(const item of [{position:[181,0]},{rotation:Infinity},{hidden:3},{id:'b'},{callout:'x'},{text:'x'.repeat(151)}]){
    const bad={...row,ref:{display:{labelOverrides:bind(row,[{id:'a',...item},{id:'b'}])}}};
    assert.equal(adjustments(bad),undefined);
  }
  d.labelHidden=true;assert.equal(planLabels(row,formula),undefined);
  d.labelHidden=false;row.meta.readable=false;assert.equal(planLabels(row,formula),undefined);
  const sample={a:['Đ,ấ:t"',0],b:false};
  assert.equal(displayBytes(sample),Buffer.byteLength(JSON.stringify(sample))+4);
  assert.ok(displayBytes({a:'ệ'.repeat(6000)})>16000);
});
