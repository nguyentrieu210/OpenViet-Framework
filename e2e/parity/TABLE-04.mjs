import test from 'node:test';
import assert from 'node:assert/strict';
import {condition,formatAttribute} from '../../packages/workbench/src/gis/attributeQuery.ts';

test('TABLE-04 · typed values and distinct missing, false, zero and empty values',()=>{
  assert.deepEqual([null,'',false,0,'2026-12-15T00:00:00Z'].map(formatAttribute),['NULL','""','Không','0','2026-12-15T00:00:00Z']);
  const field={id:'x',type:'text',nullable:true};
  assert.equal(condition(field,'eq','').value,'');
  assert.deepEqual(condition(field,'null',''),{field:'x',op:'is_null',value:true});
  assert.equal(condition({...field,type:'boolean'},'eq','false').value,false);
  assert.equal(condition({...field,type:'integer'},'gte','0').value,0);
  assert.equal(condition({...field,type:'decimal'},'lte','1,25').value,'1.25');
  assert.throws(()=>condition({...field,type:'timestamp'},'lt','2026-12-01'));
  assert.throws(()=>condition({...field,nullable:false},'null',''));
});
