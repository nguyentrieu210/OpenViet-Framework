import test from 'node:test'
import assert from 'node:assert/strict'
import {retryDetection,detectionReason,detectionError} from './detection.mjs'

const input=()=>{
  const abort=new AbortController()
  const rows=['done','error','done'].map((kpStatus,id)=>({id,name:String(id),kpCount:id?0:15,kpStatus}))
  const ctx={signal:abort.signal,errors:new Map([['1','out of memory']]),index:new Map(rows.map(r=>[r.name,r.id])),
    name:id=>'DJI_'+id+'.JPG',reopen:id=>'fresh'+id,progress:()=>{},reset:()=>{}}
  return {rows,ctx,abort}
}
test('only failed images are retried sequentially without changing original settings',async()=>{
  const {rows,ctx}=input(), seen=[]
  const original=Object.freeze({maxDim:3000,contrastThreshold:0.012})
  await retryDetection(rows,original,async (id,opt)=>{
    seen.push(id)
    if(id===1){assert.equal(opt.maxDim,1600);assert.equal(rows[id].url,'fresh1')}
    else assert.equal(opt.contrastThreshold,0.004)
    rows[id].kpStatus='done'
    rows[id].kpCount=1
  },()=>false,ctx)
  assert.deepEqual(seen,[1,2])
  assert.equal(detectionError(rows,ctx),'')
  assert.equal(rows[0].kpCount,15)
})
test('abort prevents further image attempts',async()=>{
  const {rows,ctx,abort}=input()
  let calls=0
  await assert.rejects(retryDetection(rows,{},async()=>{calls++;abort.abort()},()=>false,ctx),{name:'AbortError'})
  assert.equal(calls,1)
})
test('report count, original names and reason without object URLs',()=>{
  const {rows,ctx}=input()
  assert.match(detectionError(rows,ctx),/2\/3.*DJI_1.JPG.*DJI_2.JPG.*bộ nhớ/)
  assert.doesNotMatch(detectionReason(rows[1],'bad blob:https://example.test/id'),/blob|example/)
  assert.match(detectionReason(rows[2]),/không tìm thấy điểm/)
})
