import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,summarize} from '../../packages/workbench/src/gis/fieldMath.ts';
import {planEdit} from '../../packages/workbench/src/gis/tablePlan.ts';

test('TABLE-06 · virtual field mirrors arithmetic without overwriting the source',()=>{
  const rows=['0.1','0.2',null].map((v,i)=>({id:String(i),properties:{v}}));
  const calc=compile('[v] * 2 + 0.1');
  assert.deepEqual(rows.slice(0,2).map(r=>calc(r,8)),['0.3','0.5']);
  assert.throws(()=>calc(rows[2],8));
  assert.throws(()=>compile('globalThis.fetch(1)'));
  assert.equal(summarize(rows,'v','')[0].sum,'0.3');
  assert.equal(summarize(rows.slice(0,1),'v','')[0].sum,'0.1');
  assert.throws(()=>planEdit({readable:true,canAttributes:true,fields:[{id:'v'}]},rows,'other','10','value'));
  assert.deepEqual(rows.map(r=>r.properties.v),['0.1','0.2',null]);
});
