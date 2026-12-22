// One cache per flight. Sample names are stable ordinal IDs, never paths or project-global keys.
const usable=data=>data?.keypoints?.data?.length>0 && data.descriptors?.byteLength>0
async function fingerprint(a){
  if(!ArrayBuffer.isView(a))throw Error('unsupported input')
  const bytes=await crypto.subtle.digest('SHA-256',a)
  return [a.constructor.name,a.byteLength,...new Uint32Array(bytes)]
}
async function pairKey(kind,args){
  if(kind==='ai'){
    const [{kpsA,kpsB,descA,descB,...opts}]=args
    return [opts,...await Promise.all([kpsA.data,kpsB.data,descA,descB].map(fingerprint))]
  }
  const [a,b,opts]=args
  return [opts,...await Promise.all([a,b].map(fingerprint))]
}

export function pilotCache(names,ram,checkpoint,signal){
  const ids=new Map(names.map((name,i)=>[name,i]))
  const samples=new Set(), records=new Map()
  const cap=Math.min(128,Math.max(8,Math.floor(ram*16)))*2**20
  const stats={bytes:0,limit:cap,phases:{}}
  let phase='main'
  function count(key){
    const counters=stats.phases[phase]??={}
    counters[key]=(counters[key]||0)+1
  }
  function keep(key,value,size){
    if(!value||!Number.isFinite(size)||size<1||stats.bytes+size>cap||records.has(key))return
    try{records.set(key,structuredClone(value));stats.bytes+=size}catch{}
  }
  function features(name,compute,clone=structuredClone){
    return async(source,opts,callbacks)=>{
      const i=ids.get(name)
      if(i==null||opts.mask)return compute(source,opts,callbacks)
      const sig=JSON.stringify(opts), key=JSON.stringify([name,sig])
      signal.throwIfAborted()
      if(records.has(key)){
        count('featureHits')
        return clone(records.get(key))
      }
      const saved=await checkpoint?.(i,sig)
      signal.throwIfAborted()
      let result=usable(saved)?clone(saved):saved
      if(usable(saved))count('diskHits')
      else{
        count('computed')
        result=await compute(source,opts,callbacks)
        signal.throwIfAborted()
        if(usable(result))await checkpoint?.(i,sig,result)
      }
      if(usable(result)&&phase!=='main'){
        const {data,rgb}=result.keypoints
        keep(key,result,data.byteLength+(rgb?.byteLength||0)+result.descriptors.byteLength+512)
      }
      return result
    }
  }
  function wrap(kind,srcA,srcB,compute,gpu,clone=structuredClone){
    const a=srcA.name,b=srcB.name
    if(!samples.has(a)||!samples.has(b))return compute
    return async(...args)=>{
      signal.throwIfAborted()
      let key
      try{
        key=JSON.stringify([kind,a,b,!!gpu,...await pairKey(kind,args)])
      }catch{return compute(...args)}
      signal.throwIfAborted()
      if(records.has(key)){
        count(kind+'Hits')
        return clone(records.get(key))
      }
      count(kind+'Computed')
      const value=await compute(...args)
      if(phase!=='main' && value){
        const size=kind==='verify' ? (value.inlierMask?.byteLength||0)+4096 : (value.matches?.length||0)*128+512
        keep(key,value,size+key.length*2)
      }
      return value
    }
  }
  return {features,wrap,stats,
    start(mode,files){phase=mode;for(const f of files)samples.add(f.name)},
    clear(){records.clear();samples.clear()}}
}
