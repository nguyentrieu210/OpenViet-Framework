// The pilot is a comparison on the same photos, not a ground accuracy certificate.
export function sampleIndices(images){
  const n=images.length, middle=Math.floor(n/2)
  const k=images[middle].meta
  const positioned=images.every(({meta:m})=>Number.isFinite(m.gpsLat)&&Number.isFinite(m.gpsLon))
  const distance=i=>positioned?Math.hypot(images[i].meta.gpsLat-k.gpsLat,
    (images[i].meta.gpsLon-k.gpsLon)*Math.cos(k.gpsLat*Math.PI/180)):Math.abs(i-middle)
  return images.map((_,i)=>i).sort((a,b)=>distance(a)-distance(b)).slice(0,6).sort((a,b)=>a-b)
}
export function metrics({rec,features,resources}){
  const errors=rec.points.map(p=>p.error).filter(Number.isFinite).sort((a,b)=>a-b)
  const occupied=features.reduce((sum,{keypoints:k,width,height})=>{
    const cells=new Set()
    for(let i=0;i<k.length;i+=6)cells.add(Math.floor(6*k[i]/width)+6*Math.floor(6*k[i+1]/height))
    return sum+cells.size
  },0)
  return {registered:rec.images.filter(c=>c.registered).length,points:errors.length,
    coverage:occupied/(features.length*36),p90:errors[Math.floor(errors.length*.9)],
    residual:resources[2].centreResidualProjectUnits,aiCalls:resources[1].lightGlueCalls,backend:resources[1].lightGlueBackend}
}
export function valid(m){
  return !!m && m.registered>=3 && m.points>=30 && m.coverage>=.25 && Number.isFinite(m.p90) && m.p90<=2
}
export function wins(a,b){
  if(!valid(b))return false
  if(!a)return b.p90<=1
  if(b.registered<a.registered || b.points<a.points*.8 || b.coverage+.03<a.coverage)return false
  if(a.residual!=null && (b.residual==null || b.residual>a.residual*1.05+.001))return false
  if(b.p90>a.p90*1.04+.002)return false
  return b.registered>a.registered || b.p90<a.p90*.9 ||
    (a.residual>.005 && b.residual<a.residual*.85 && b.p90<=a.p90) ||
    (b.coverage>a.coverage+.08 && b.p90<=a.p90)
}
export function needsAI(m,n,hardware){
  return hardware && (!valid(m)||m.registered<n||m.coverage<.65||m.p90>.8||m.points<40*n)
}
export async function choose(n,hardware,probe,signal){
  const trials=[]
  let selected='base',best
  for(const mode of ['base','rows','ai']){
    if(mode==='ai'&&!needsAI(best,n,hardware))break
    signal.throwIfAborted()
    try{
      const m=await probe(mode)
      signal.throwIfAborted()
      trials.push({mode,...m})
      if(mode==='ai' && (!m.aiCalls || m.backend!=='webgpu'))continue
      if(mode==='base' || (wins(best,m) && (best||m.registered===n))){selected=mode;best=m}
    }catch{signal.throwIfAborted();trials.push({mode,failed:true})}
  }
  return {selected,hardware,trials}
}

async function trial(mode,files,options){
  const {signal}=options
  const iframe=document.createElement('iframe')
  iframe.hidden=true
  const root='fly-pilot-'+crypto.randomUUID()
  try{
    await new Promise((resolve,reject)=>{
      const finish=err=>{
        clearTimeout(timer)
        signal.removeEventListener('abort',cancel)
        if(err)reject(err)
        else resolve()
      }
      const cancel=()=>finish(signal.reason)
      const timer=setTimeout(()=>finish(Error('pilot load')),15000)
      signal.addEventListener('abort',cancel,{once:true})
      iframe.onload=()=>finish()
      iframe.onerror=()=>finish(Error('pilot frame'))
      iframe.src=location.href
      document.body.append(iframe)
    })
    signal.throwIfAborted()
    const child=iframe.contentWindow
    child.flyStageRoot=root
    const result=await child.runFlight({...options,files,names:[],full:false,
      survey:{auto:false,rows:mode==='rows',ai:mode==='ai'?'sift':'off',pilot:true},
      notify:()=>{},stage:()=>{}})
    return metrics(result)
  }finally{
    iframe.remove()
    try{await (await navigator.storage.getDirectory()).removeEntry(root,{recursive:true})}catch{}
  }
}
export async function autoSurvey(images,files,options,notify){
  const {gpu,ram,threads,signal}=options
  const indices=sampleIndices(images)
  const subset=indices.map(i=>files[i])
  const start=performance.now()
  let hardware=false
  if(gpu && ram>=4 && threads>=4){
    try{
      const a=await navigator.gpu.requestAdapter({powerPreference:'high-performance'})
      hardware=!!a && !a.isFallbackAdapter && !a.info?.isFallbackAdapter &&
        !/swiftshader|llvmpipe|software/i.test(a.info?.description||'') &&
        a.limits.maxStorageBufferBindingSize>=134217728 && a.limits.maxBufferSize>=268435456
    }catch{}
  }
  const decision=await choose(indices.length,hardware,async mode=>{
    notify({label:'Đánh giá '+indices.length+' ảnh · '+({base:'SIFT',rows:'Lọc hàng cây',ai:'LightGlue'})[mode],percent:5})
    // One detector resolution across the pilot and the full job; do not upsample preview features.
    options.shared.start(mode,subset)
    return trial(mode,subset,{...options,threads:Math.min(4,threads)})
  },signal)
  return {...decision,indices,seconds:(performance.now()-start)/1000}
}
