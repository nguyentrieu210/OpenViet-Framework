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

import { readFileSync } from 'node:fs'
import { resourcePlugin } from './resources.mjs'
test('transient JPEG import skips the second original and thumbnail only in the Flycam session',()=>{
  const src = 'if (persistImport) {\n        originalUrls.set(1,2)\n}\nthumbnails.requestThumbnail(item, { source: extra?.thumb ?? file })'
  const {code}=resourcePlugin().transform(src,'/src/stores/images/ingest.js')
  const run=new Function('globalThis','file','persistImport','originalUrls','thumbnails','item','extra',code)
  for(const [active,type,expected] of [[true,'image/jpeg',[]],[false,'image/jpeg',['save','thumb']],[true,'image/tiff',['save']]]){
    const seen=[]
    run({flyDetect:active},{type},true,{set:()=>seen.push('save')},{requestThumbnail:()=>seen.push('thumb')},{},null)
    assert.deepEqual(seen,expected)
  }
})
test('app and isolated runtime use the same revision and hashed engine entry',()=>{
  const read=f=>readFileSync(new URL(f,import.meta.url),'utf8')
  const app=read('../../apps/web/src/flycam/websfm.ts')
  const rev=read('./engine.js').match(/window.flycamRevision=(\d+)/)[1]
  assert.ok(app.includes('run-'+rev+'.html')&&app.includes('child.flycamRevision!=='+rev))
  assert.ok(read('./build.mjs').includes('run-'+rev+'.html'))
  assert.ok(read('./build.mjs').includes('engine-[hash].js'))
})

import { installUnitCache } from './resources.mjs'
test('without autosave, no storage or cache-key work is requested',async()=>{
  const worker={}
  Function('globalThis','('+installUnitCache.toString()+')()')(worker)
  let calls=0
  const read=()=>worker.flyMemo('bundle',()=>assert.fail('no hashing'),()=>++calls)
  assert.equal(await read(),1)
  assert.equal(await read(),2)
})

test('failed storage never substitutes a stale solve or skips computation',async()=>{
  const worker={flyScope:{step:'sparse',job:'test',token:'scope',revision:'new'}}
  const events=[]
  Function('globalThis','self','indexedDB','('+installUnitCache.toString()+')()')(
    worker,{postMessage:event=>events.push(event.flyPart.status)},{open(){throw Error('unavailable')}},
  )
  let calls=0
  const result=await worker.flyMemo('bundle',[1,2],()=>++calls)
  assert.equal(result,1)
  assert.deepEqual(events,['failed'])
})
