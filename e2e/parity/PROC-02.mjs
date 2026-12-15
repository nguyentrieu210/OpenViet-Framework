import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(id,c,next){return next(id==='./processing'?id+'.ts':id,c)}});
const {alias,available,append,prepare,readLog,reserve,resolveLog,validate}=await import('../../packages/workbench/src/gis/processingQueue.ts');
hook.deregister();

const l={id:'a',sourceId:'s',geometryType:'Point',nativeCrs:4326,featureCount:10,fields:[],processable:true,readable:true};
const a={id:'buffer',pair:false,params:[{key:'distance_meters',min:1,max:200,type:'number'}]};
test('PROC-02 · snapshot, limits, input type, typed values and plan digest',async()=>{
  const p={algorithm:a,input:l,name:'A',parameters:{distance_meters:5},operation:'1'};
  validate(p);
  for(const bad of [NaN,Infinity,0,201,'5'])assert.throws(()=>validate({...p,parameters:{distance_meters:bad}}));
  for(const patch of [{name:''},{input:{...l,readable:false}},{input:{...l,nativeCrs:9205}},
    {input:{...l,featureCount:50001}},{algorithm:{...a,pair:true},overlay:{...l,id:'b',nativeCrs:3857}}])
    assert.throws(()=>validate({...p,...patch}));
  const r=await prepare(p);
  assert.equal(r.digest,(await prepare({...p,operation:'2'})).digest);
  assert.notEqual(r.digest,(await prepare({...p,input:{...l,contentRevision:'b'}})).digest);
});
