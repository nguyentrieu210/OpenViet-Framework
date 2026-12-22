import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pilotCache} from './reuse.mjs'
const files=[{name:'a'},{name:'b'}]
const names=files.map(f=>f.name)
const fresh=()=>pilotCache(names,2,null,new AbortController().signal)
const point=()=>({keypoints:{data:new Float32Array([1])},descriptors:new Uint8Array([7])})
test('feature reuse survives worker transfer but not new flight, mask or resolution',async()=>{
  let n=0
  const c=fresh(), detect=c.features('a',async()=>{n++;return point()})
  c.start('base',files)
  const original=await detect(null,{maxDim:2048})
  structuredClone(original,{transfer:[original.descriptors.buffer]})
  c.start('rows',files)
  const hit=await detect(null,{maxDim:2048})
  hit.descriptors[0]=0
  c.start('main',[])
  assert.equal((await detect(null,{maxDim:2048})).descriptors[0],7)
  assert.equal(n,1)
  await detect(null,{maxDim:1280})
  await detect(null,{maxDim:2048,mask:{}})
  assert.equal(n,3)
  assert.equal(fresh().stats.bytes,0)
})
test('pair reuse requires same direction, data, settings, operation and backend',async()=>{
  const c=fresh(),a=new Uint8Array([2]),b=new Uint8Array([4])
  let calls=0
  const run=(op='pair',opts={},gpu=false,src=files)=>c.wrap(op,...src,async()=>({matches:[++calls]}),gpu)(a,b,opts)
  c.start('base',files)
  await run()
  c.start('main',[])
  assert.deepEqual((await run()).matches,[1])
  await run('gate')
  await run('pair',{ratioThreshold:.7})
  await run('pair',{},true)
  await run('pair',{},false,[...files].reverse())
  a[0]=3
  await run()
  assert.equal(calls,6)
})
test('empty detections, oversized results and cancelled work are never reused',async()=>{
  const ctrl=new AbortController(),c=pilotCache(names,1,null,ctrl.signal)
  c.start('base',files)
  await c.features('a',async()=>({}))(null,{})
  await c.features('b',async()=>({...point(),descriptors:new Uint8Array(c.stats.limit)}))(null,{})
  assert.equal(c.stats.bytes,0)
  ctrl.abort()
  await assert.rejects(c.features('b',point)(null,{}),{name:'AbortError'})
})
test('AI matches require identical keypoint coordinates and options',async()=>{
  const c=fresh()
  c.start('ai',files)
  let n=0
  const run=c.wrap('ai',...files,async()=>({matches:[++n]}),true)
  const input={kpsA:{data:new Float32Array([1,2])},kpsB:{data:new Float32Array([3,4])},
    descA:new Uint8Array([1]),descB:new Uint8Array([2]),modelId:'sift'}
  await run(input)
  c.start('main',[])
  await run(structuredClone(input))
  assert.equal(n,1)
  await run({...input,modelId:'disk'})
  input.kpsA.data[1]=3
  await run(input)
  assert.equal(n,3)
})
test('original file index is used for durable pilot checkpoints, even out of order',async()=>{
  const calls=[]
  const cache=pilotCache(['x','a','y','b'],2,async(i,s,v)=>{calls.push([i,!!v])},new AbortController().signal)
  cache.start('base',files)
  await cache.features('b',point)(null,{})
  cache.start('main',[])
  await cache.features('b',point)(null,{})
  assert.deepEqual(calls,[[3,false],[3,true]])
})
