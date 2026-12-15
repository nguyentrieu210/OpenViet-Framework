import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,plan,summarize} from '../src/gis/fieldMath.ts';
const rows=['0.1','0.2',null,'-0.25'].map((amount,i)=>({id:String(i+1),properties:{amount,group:i<3?'A':'B','Số lượng':i+1}}));
test('decimal expressions round only final output and preserve local attributes',()=>{
  const op=compile('(-[Số lượng] + 2) * 3 / 7 + [amount]');
  assert.equal(op(rows[0],4),'0.5286');
  assert.equal(compile('1/3*3')(rows[0],18),'1');
  assert.equal(compile('-1 / 8')(rows[0],2),'-0.13');
  assert.equal(compile('0.1+0.2')(rows[0],18),'0.3');
  assert.equal(compile('2--3*4')(rows[0],2),'14');
  assert.equal(compile('-.25')(rows[0],1),'-0.3');
});
test('invalid data and formulas never mutate any source row',()=>{
  const copy=structuredClone(rows);
  for(const f of ['','(',')','[amount]x','[missing]','1 / 0','1+','1 2','Math.random()','[toString]','-'.repeat(101)+'2']){
    assert.throws(()=>compile(f)(rows[0],6),Error,f);
  }
  assert.throws(()=>plan(rows,'total',row=>compile('[amount] * 2')(row,4)),/#3/);
  assert.throws(()=>plan(rows,'bad',()=>Infinity));
  assert.deepEqual(rows,copy);
  assert.deepEqual([...plan(rows,'group',()=> 'A')],[['4','A']]);
});
test('group statistics retain null counts, distinct keys and exact decimals',()=>{
  const summary=summarize(rows,'amount','group');
  assert.deepEqual(summary[0],{name:'A',count:3,missing:1,sum:'0.3',min:'0.1',max:'0.2',mean:'0.15'});
  assert.equal(summary[1].sum,'-0.25');
  assert.equal(summarize(rows,'amount','')[0].sum,'0.05');
  assert.equal(summarize(rows,'','group')[0].count,3);
  assert.equal(summarize([1,'1',null,'',undefined].map(g=>({properties:{g}})),'','g').length,5);
});
