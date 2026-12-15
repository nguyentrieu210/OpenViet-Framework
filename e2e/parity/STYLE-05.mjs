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
