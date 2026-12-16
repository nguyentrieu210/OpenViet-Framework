import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {CommandRegistry} from '../src/registries.ts';

const hooks=registerHooks({resolve(name,ctx,next){
  return next(['../registries','./layerPreferences'].includes(name)?name+'.ts':name,ctx);
}});
const {locate}=await import('../src/gis/locator.ts');
hooks.deregister();

test('workspace commands expire on replacement, stale cleanup, and unmount',()=>{
  const registry=new CommandRegistry();
  let count=0,signals=0;
  const unsubscribe=registry.subscribe(()=>signals++);
  const command={id:'gis:layer.manage',title:'Lớp mới',keywords:['newlayer'],run:()=>count++};
  const closeA=registry.mount('gis',()=>[command]);
  const old=registry.search('newlayer')[0];
  assert.deepEqual(registry.list(),[]);
  const closeB=registry.mount('gis',()=>[{...command,run:()=>count+=10}]);
  closeA();
  old.run();
  assert.equal(count,0);
  assert.equal(registry.execute(command.id),true);
  assert.equal(count,10);
  closeB();
  assert.equal(registry.execute(command.id),false);
  assert.deepEqual(registry.search('newlayer'),[]);
  assert.equal(signals,3);
  unsubscribe();
});

test('locator rejects foreign projects and organizations, denied or stale layers, and undeclared fields',()=>{
  const scope={organizationId:'org',projectId:'one'};
  const meta={...scope,id:'points',name:'Địa chính',readable:true,fields:[{id:'name'}]};
  const row={meta};
  const f={id:'abc',properties:{name:'Mốc B',hidden:'outside'}};
  const m={scope,prefs:new Map(),layers:[row],mapLayers:[{id:'points',name:meta.name,features:[f]}]};
  assert.equal(locate(m,'doi tuong: moc b')[0].title,'Mốc B');
  assert.equal(locate(m,'layer: DIA CHINH')[0].title,meta.name);
  assert.deepEqual(locate(m,'outside'),[]);
  for(const patch of [{projectId:'two'},{organizationId:'other'},{readable:false}]){
    const denied={...m,layers:[{meta:{...meta,...patch}}]};
    assert.deepEqual(locate(denied,'feature:'),[]);
    assert.deepEqual(locate(denied,'lop:'),[]);
  }
  for(const patch of [{pending:true},{error:'failed'}]){
    assert.deepEqual(locate({...m,layers:[{...row,...patch}]},'feature:'),[]);
  }
  assert.deepEqual(locate({...m,mapLayers:[]},'feature:'),[]);
});

test('xy requires longitude first and valid Web Mercator coverage',()=>{
  const m={scope:{projectId:'one'},locate:pair=>assert.deepEqual(pair,[-106.3,10.1])};
  for(const q of ['xy: 200,10','xy:0,-85.1','toa do: NaN,2','xy: 1,2,3','xy: 0x10,9']){
    assert.deepEqual(locate(m,q),[]);
  }
  locate(m,'tọa độ: -106.3; +10.1')[0].run();
  locate(m,'-106.3,10.1')[0].run();
});

test('locator disambiguates visible aliases by readable sibling position, never by hidden rows',()=>{
  const scope={organizationId:'org',projectId:'one'};
  const layer=(id,readable=true)=>({meta:{...scope,id,name:'Gốc '+id,readable,fields:[]}});
  const prefs=new Map(['a','b','c'].map(id=>[id,{alias:'Ranh rừng'}]));
  const m={scope,prefs,layers:[layer('a'),layer('b',false),layer('c')],
    mapLayers:[{id:'c',features:[{id:'moc3',properties:{}}]}]};
  assert.deepEqual(locate(m,'lớp: ranh rung').map(x=>x.title),['1/2 · Ranh rừng','2/2 · Ranh rừng']);
  assert.equal(locate(m,'lop: goc c')[0].title,'2/2 · Ranh rừng');
  assert.equal(locate(m,'feature: moc3')[0].subtitle,'2/2 · Ranh rừng');
  assert.deepEqual(locate(m,'layer: goc b'),[]);
});
