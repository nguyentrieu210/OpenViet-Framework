import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sampleIndices,choose,wins,needsAI} from './auto.mjs'
const baseline={registered:6,points:800,coverage:.8,p90:.55,residual:.05}
const weak={...baseline,p90:1.2}
const goodAI={...baseline,aiCalls:8,backend:'webgpu'}
const signal=new AbortController().signal
test('neighbours use location and retain camera order even across flight strips',()=>{
  const images=Array.from({length:165},(_,i)=>({meta:{gpsLat:i===0?82.1:i,gpsLon:1}}))
  const ids=sampleIndices(images)
  assert.ok(ids.includes(0)&&ids.includes(82))
  assert.equal(ids.length,6)
  assert.deepEqual(ids,[...ids].sort((a,b)=>a-b))
})
test('reject apparent gains from dropped cameras, reduced coverage or degraded constraints',()=>{
  for(const patch of [{registered:5},{points:300},{coverage:.64},{residual:.09},{residual:null},{p90:NaN}])
    assert.equal(wins(baseline,{...baseline,p90:.3,...patch}),false)
  assert.ok(!wins(baseline,baseline))
})
test('do not run AI on CPU or good alignment',async()=>{
  assert.equal(needsAI(weak,6,false),false)
  const d=await choose(6,true,async mode=>mode==='rows'?{...baseline,p90:.35}:baseline,signal)
  assert.equal(d.selected,'rows')
  assert.equal(d.trials.length,2)
})
test('only use AI after real GPU calls and a measurable gain',async()=>{
  for(const ai of [goodAI,{...goodAI,backend:'wasm'},{...goodAI,aiCalls:0},null]){
    const d=await choose(6,true,async mode=>{
      if(mode!=='ai')return weak
      if(!ai)throw Error('download')
      return ai
    },signal)
    assert.equal(d.selected,ai===goodAI?'ai':'base')
  }
})
test('aborting the pilot never starts another candidate',async()=>{
  const c=new AbortController()
  await assert.rejects(choose(6,true,async()=>{c.abort();return baseline},c.signal),{name:'AbortError'})
})
