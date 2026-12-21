// Run with node e2e/flycam.detect.mjs <built site or https origin> [batch size].
import {chromium} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const site=process.argv[2], size=Number(process.argv[3]||165)
const live=site.startsWith('https://'), origin=live?site:'https://fixture.invalid'
const browser=await chromium.launch({args:['--disable-gpu']})
try {
  for(const blank of [false,true]){
    const page=await browser.newPage({serviceWorkers:'block'})
    if(!live)await page.route('**/*',async route=>{
      const path=new URL(route.request().url()).pathname
      const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'credentialless'}
      if(path==='/')return route.fulfill({body:'<!doctype html><title>Detect</title>',contentType:'text/html',headers})
      if(!/^\/assets\/websfm-192\/(assets\/)?[\w.-]+$/.test(path))return route.abort()
      await route.fulfill({body:await readFile(site+path),contentType:path.endsWith('.html')?'text/html':path.endsWith('.wasm')?'application/wasm':'text/javascript',headers})
    })
    await page.goto(origin+(live?'/app?app=openviet_flycam':'/'))
    const out=await page.evaluate(async ({size,blank})=>{
      const frame=document.createElement('iframe')
      frame.src='/assets/websfm-192/run.html'
      await new Promise(r=>{frame.onload=r;document.body.append(frame)})
      const w=frame.contentWindow, post=w.Worker.prototype.postMessage
      let calls=0, injected=false
      w.Worker.prototype.postMessage=function(data,...rest){
        if(data?.op==='detect'){
          calls++
          if(!blank && !injected){
            injected=true
            data={...data,args:['blob:'+location.origin+'/missing',...data.args.slice(1)]}
          }
        }
        return post.call(this,data,...rest)
      }
      const jpeg=async(width,height,empty=false)=>{
        const c=document.createElement('canvas')
        c.width=width;c.height=height
        const ctx=c.getContext('2d')
        if(!empty){
          const img=ctx.createImageData(width,height)
          let seed=199
          for(let i=0;i<img.data.length;i+=4){
            seed=(Math.imul(1664525,seed)+1013904223)>>>0
            img.data[i]=seed&255;img.data[i+1]=seed>>>8&255
            img.data[i+2]=seed>>>16&255;img.data[i+3]=255
          }
          ctx.putImageData(img,0,0)
        }
        return new Promise(r=>c.toBlob(r,'image/jpeg',.94))
      }
      const large=await jpeg(5472,3648),small=await jpeg(640,480),white=await jpeg(640,480,true)
      const files=Array.from({length:size},(_,i)=>new File([i===1?large:blank&&i===size-1?white:small],String(i).padStart(8,'0')+'.jpg',{type:'image/jpeg'}))
      const names=files.map((_,i)=>'DJI_'+(i+1)+'.JPG')
      const ctl=new AbortController(), retries=new Set()
      let passed=false,message=''
      try{
        await w.runFlight({files,names,epsg:32648,ram:8,threads:8,gpu:false,signal:ctl.signal,
          notify:p=>{if(p.label.startsWith('Thử lại'))retries.add(p.label)},
          stage:s=>{if(s==='detect'){passed=true;ctl.abort()}}})
      }catch(e){message=e.message}
      return {blank,passed,message,calls,retries:[...retries],bytes:large.size}
    },{size,blank})
    console.log(out)
    assert.equal(out.passed,!blank)
    assert.equal(out.calls,size+1)
    assert.equal(out.retries.length,1)
    if(blank){
      assert.ok(out.message.includes('DJI_'+size+'.JPG')&&out.message.includes('không tìm thấy điểm'))
      assert.ok(!out.message.includes('blob:'))
    }
    await page.close()
  }
}finally{await browser.close()}
