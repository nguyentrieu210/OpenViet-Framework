import test from 'node:test';
import assert from 'node:assert/strict';
import {combo,problem,owner,initial,parseSettings,bindingId,titles} from '../src/gis/shortcuts.ts';

test('one binding per GIS action, exact modifiers and contextual shortcuts',()=>{
  const {keys}=initial();
  for(const [id,key] of Object.entries(keys)){
    assert.equal(problem(keys,id,key),'');
    assert.equal(owner(keys,key),id);
  }
  assert.equal(combo({key:'s',metaKey:true}),'Ctrl+S');
  assert.equal(combo({key:'b',altKey:true,shiftKey:true}),'Alt+Shift+B');
  assert.equal(owner(keys,'Shift+F6'),undefined);
  assert.match(problem(keys,'view.attributes','F8'),/Chỉ bản đồ/);
  assert.equal(problem(keys,'view.attributes',''),'');
  assert.equal(problem(keys,'view.attributes','Alt+B'),'');
  for(const v of ['Ctrl+K','Ctrl+Shift+K','Ctrl+Z','Ctrl+Y','Ctrl+C','Ctrl+Alt+K','Alt+F4','Tab','F2','Enter','Escape','Space','[','N','Shift+F10','S','Ctrl+F4']){
    assert.ok(problem(keys,'map.grid',v),v);
  }
  for(const shape of ['point','line','polygon'])assert.equal(bindingId('edit.add_'+shape),'edit.add');
});

test('round trip a profile, reject corrupted overrides and ignore arbitrary actions',()=>{
  const raw=(keys,color='#0102a3')=>JSON.stringify({version:1,keys,color});
  const one=parseSettings(raw({'map.navigation':'','map.grid':'A','foreign.command':'B'}));
  assert.equal(one.keys['map.navigation'],'');
  assert.equal(owner(one.keys,'A'),'map.grid');
  assert.equal(one.color,'#0102a3');
  assert.equal(one.keys['foreign.command'],undefined);
  assert.equal(problem(one.keys,'map.navigation','A').includes(titles['map.grid']),true);
  assert.deepEqual(parseSettings(raw({'map.grid':'F6'},'url(x)')),initial());
  assert.deepEqual(parseSettings(raw({'map.grid':'Ctrl+K'},'red')),initial());
  for(const invalid of [null,'{','null','[]','{"version":2}','x'.repeat(9000)])assert.deepEqual(parseSettings(invalid),initial());
});
