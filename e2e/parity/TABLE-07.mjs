import test from 'node:test';
import assert from 'node:assert/strict';
import {columns,delimited} from '../../packages/workbench/src/gis/tablePlan.ts';

test('TABLE-07 · only visible allowed fields and spreadsheet-safe delimited values',()=>{
  const fields=[{id:'name',type:'text',name:'Tên'},{id:'n',type:'decimal',name:'Giá'},{id:'other',name:'Ẩn'}];
  const layout=columns(JSON.stringify([{id:'n',width:10000},{id:'secret'},{id:'n'},{id:'name',width:1},{id:'other',hidden:true}]),fields);
  assert.deepEqual(layout.map(c=>[c.id,c.width]),[['n',600],['name',70],['other',150]]);
  assert.equal(columns('invalid',fields).length,3);
  const rows=[{id:'a',properties:{n:'-5.25',name:' =cmd\nA',other:'hidden',secret:'hidden'}}];
  const layer={readable:true,canExport:true,fields};
  const tsv=delimited(layer,layout,rows,false);
  assert.equal(tsv,"FID\tGiá\tTên\r\na\t-5.25\t' =cmd A");
  assert.equal(delimited(layer,layout,rows,true).includes('hidden'),false);
  assert.throws(()=>delimited({...layer,canExport:false},layout,rows,true));
  assert.throws(()=>delimited(layer,layout,[{id:'a',properties:{}}],false));
});
