// Vite adapter for the pinned WebSfM revision. Fail on changed injection points.
export function resourcePlugin() {
  return {
    name: 'flycam-resources', enforce: 'pre',
    transform(code, id) {
      const before=code
      const edit = (from, to) => {
        if (!code.includes(from)) throw Error('WebSfM source changed: ' + id + ' / ' + from)
        code = code.replaceAll(from, to)
      }
      if (id.endsWith('/stores/reconstruction/productRuns.js')) {
        edit('pageBytes, photoGsd: orthoPhotoGsd(surface)', 'pageBytes, flyPhotoScale: globalThis.flyPhotoScale, photoGsd: orthoPhotoGsd(surface)')
      } else if (id.endsWith('/core/products/rasterSize.js')) {
        edit('orthoAutoPhotoPx * settings.photoGsd','(settings.flyPhotoScale ?? globalThis.flyPhotoScale ?? orthoAutoPhotoPx) * settings.photoGsd')
      } else if (id.endsWith('/core/sfm/reconstruction.js')) {
        for(const [kind,call,args] of [
          ['pose','recover_pose','flatA, flatB, E, 1, 1, 0, 0'],
          ['triangulate','triangulate_dlt','flatA, flatB, PA, PB'],
          ['pnp','run','flat3, flat2, K.fx, K.fy, K.cx, K.cy, ransacThreshPx, maxIters, seed >>> 0'],
        ]){
          const invoke=call+'('+args+')'
          edit('const raw = '+invoke, "const raw = await globalThis.flyMemo('"+kind+"',hash=>hash(["+args+"]),()=>"+invoke+")")
        }
        edit('const raw = adjust(', 'const flyArgs = [')
        edit('  )\n  const ms = performance.now() - tCall',
          "  ]\n  const raw = await globalThis.flyMemo('bundle',hash=>hash(flyArgs),()=>adjust(...flyArgs))\n  const ms = performance.now() - tCall")
      } else if (id.endsWith('/core/dense/fusion.js')) {
        edit('      const { idx: elig, wp } = streamedEligible(m, { step, maxCost, slab, box, rows })',
          `      const comparison = await globalThis.flyMemo('fusion',[slabIndex,slabCount,mi,band,bands,step,maxCost,minViews,minTriAngleDeg,consistencyPx,depthTolRel,meanPosition,box,rows,cand],async()=>{
      const { idx: elig, wp } = streamedEligible(m, { step, maxCost, slab, box, rows })`)
        edit('next = iterator.next({ agree, angle, dsum: meanPosition ? dsum : null, nsum: meanPosition ? nsum : null, seen })',
          `return {agree, angle, dsum:meanPosition?dsum:null, nsum:meanPosition?nsum:null,seen}
      },()=>cache.skip(cand.length))
      next = iterator.next(comparison)`)
      } else if (id.endsWith('/workers/ops/dem.js')) {
        edit('const grid = rasterizeDem(framed, { ...settings, bounds, memBudgetBytes: budget })',
          "const grid = await globalThis.flyMemo('grid',[bounds,full?.width,full?.height],()=>rasterizeDem(framed, { ...settings, bounds, memBudgetBytes: budget }))")
        edit('rasterizeDemBlock(pos, plan, geom, k, opts)',"await globalThis.flyMemo('block',[geom.width,geom.height,plan.nbx,plan.nby,k],()=>rasterizeDemBlock(pos, plan, geom, k, opts))")
      } else if (id.endsWith('/core/products/ortho.js')) {
        edit('    } = await mosaicSurvey(surface, geom, metas, loadMap, hooks.loadStatsImage ?? loadImage, toSfm, gp, opts, tick, {',
          "    } = await globalThis.flyMemo('survey',[W,H,B,graphcut,opts.colourBalance],()=>mosaicSurvey(surface, geom, metas, loadMap, hooks.loadStatsImage ?? loadImage, toSfm, gp, opts, tick, {")
        edit('      cut: graphcut,\n    }))', '      cut: graphcut,\n    })))')
        edit('    // The group\'s blocks with a surface, each in its own window buffers.',
          `    const tile = await globalThis.flyMemo('ortho',[W,H,B,halo,gi,group,passes],async()=>{
    const localStats = createOrthoStats(W,H,labelled)
    let sampled=0,covered=0
    const completed=[]
    `)
        edit('        stats.add({','        localStats.add({')
        edit('      if (onBlock) await onBlock({ col0, row0, width: bw, height: bh, rgba: coreRgba, labels: coreLabels })\n    }',
          `      completed.push({col0,row0,width:bw,height:bh,rgba:coreRgba,labels:coreLabels})
    }
    return {completed,sampled,covered,stats:localStats.state()}
    },()=>visits.skip(groupMaps[k].length * passes))
    stats.merge(tile.stats)
    sampled+=tile.sampled
    covered+=tile.covered
    if(onBlock)for(const block of tile.completed)await onBlock(block)`)
      } else if (id.endsWith('/core/products/mesh.js')) {
        edit('export function generateMesh(dense,', 'export async function generateMesh(dense,')
        edit('const ctx = prepareMesh(dense, settings, onLog)', "const ctx = await globalThis.flyMemo('mesh-input',[dense.count,settings.oneSolveBytes],()=>prepareMesh(dense, settings, onLog))")
        edit('const solved = ctx.tiling ? solveTiled(ctx, poissonFn, onLog) : solveWhole(ctx, poissonFn)',
          `let solved
          if(ctx.tiling){
            const share=tileShare(ctx,onLog),results=[]
            for(const [i] of share.tiling.tiles.entries()){
              results.push(await globalThis.flyMemo('mesh-tile',[i,share.grid,share.tiling.tiles.length],()=>solveMeshTile(share,i,poissonFn)))
            }
            solved=stitchMeshTiles(share,results,onLog)
          }else solved=await globalThis.flyMemo('poisson',[dense.count,settings.oneSolveBytes],()=>solveWhole(ctx,poissonFn))`)
      } else if (id.endsWith('/workers/ops/mesh.js')) {
        edit('const mesh = generateMesh(dense,','const mesh = await generateMesh(dense,')
        edit('const ctx = prepareMesh(dense, { ...settings, oneSolveBytes }, log)',
          "const ctx = await globalThis.flyMemo('mesh-input',[dense.count,oneSolveBytes],()=>prepareMesh(dense, { ...settings, oneSolveBytes }, log))")
        edit('completeMesh(dense, ctx, poissonOnce(emit, wasm64, ctx),',
          "completeMesh(dense, ctx, await globalThis.flyMemo('poisson',[dense.count,oneSolveBytes],()=>poissonOnce(emit, wasm64, ctx)),")
        edit('const r = solveTileTask(task, poissonFor(emit, wasm64))',
          "const r = await globalThis.flyMemo('mesh-tile',[task.index,task.grid,task.tiling.tiles.length],()=>solveTileTask(task, poissonFor(emit, wasm64)))")
      }

      if (id.endsWith('/utils/opfs/base.js')) {
        edit("root.getDirectoryHandle('websfm',", "root.getDirectoryHandle(globalThis.flyStageRoot ?? 'websfm',")
      } else if (id.endsWith('/stores/useImagesStore.js')) {
        // The host verified and re-linked the originals before opening the checkpoint.
        edit('await opfs.loadImageBlob(projectId, record.uuid, dirs)',
          'globalThis.flyDetect?.originals?.get(record.name) ?? await opfs.loadImageBlob(projectId, record.uuid, dirs)')
      } else if (id.endsWith('/stores/matching/pairMatch.js')) {
        for(const [call,kind,binding] of [['bruteForce','pair','res'],['bruteForce','gate','gate'],['matchLightGlue','ai','res'],['verifyPointPairs','verify','verified']]){
          edit('const '+binding+' = await '+call+'(', 'const '+binding+' = await (globalThis.flyPair?.("'+kind+'",srcA,srcB,'+call+',gpuRun) ?? '+call+')(')
        }
      } else if (id.endsWith('/stores/matching/matchAll.js')) {
        edit('const tRun = performance.now()', 'resume ??= globalThis.flyDetect?.journals?.match; const tRun = performance.now()')
        edit('const finished = [...kept]', 'const finished = [...kept]; if (kept.size) globalThis.flyDetect?.units?.(kept.size,pairs.length,true)')
        edit('if (isDone(i)) finished.push(i)', 'if (isDone(i)) { finished.push(i); globalThis.flyDetect?.units?.(finished.length,pairs.length,false) }')
        edit('await checkpointing\n      await save()', `await checkpointing
      await save()
      if (journal?.phase === 'pairs' && (cancelled || shouldCancel?.())) {
        journal.done = [...finished]
        await saveJournal({...journal,updatedAt:new Date().toISOString()})
      }`)
      } else if (id.endsWith('/stores/reconstruction/depthRun.js')) {
        const begin = 'async function computeDepthMaps(settings = {}, onProgress, { resume = null, continued = false } = {}) {'
        edit(begin, begin + ' resume ??= globalThis.flyDetect?.journals?.depth;')
        edit('const refs1 = remaining(saved1)', 'const refs1 = remaining(saved1); if (saved1.size) globalThis.flyDetect?.units?.(saved1.size,inputImages.length,true)')
        edit('writer.touch(journal)', 'writer.touch(journal); globalThis.flyDetect?.units?.(journal.done.length,inputImages.length,false)')
        const cancel = "if (!writeFailure && cancelled(err, 'Depth maps', 'Dense')) return"
        edit(cancel, `if (!writeFailure && cancelled(err, 'Depth maps', 'Dense')) {
          if (live) {
            await live.run.settled()
            await live.writer.flush(live.journal)
          }
          return
        }`)
      } else if (id.endsWith('/stores/images/ingest.js')) {
        // A restored project gets original JPEGs from the host again.
        // Keep OPFS for feature sidecars and dense products, never duplicate JPEGs.
        edit('if (persistImport) {\n        originalUrls.set',
          'if (persistImport && !(globalThis.flyDetect && file.type === "image/jpeg")) {\n        originalUrls.set')
        edit('thumbnails.requestThumbnail(item, { source: extra?.thumb ?? file })',
          'if (!globalThis.flyDetect) thumbnails.requestThumbnail(item, { source: extra?.thumb ?? file })')
      } else if (id.endsWith('/stores/images/detection.js')) {
        // Rehydrate worker output through the same keypoint/descriptor path.
        edit('const res = await detectKeypoints(',
          'const detect = globalThis.flyDetect?.wrap?.(img.name, detectKeypoints) ?? detectKeypoints; const res = await detect(')
        edit('maxDim: res0.maxDim,', 'maxDim: globalThis.flyDetect?.limit ? Math.min(res0.maxDim || Infinity, globalThis.flyDetect.limit) : res0.maxDim,')
        // Pass a File handle to the worker. Fetching each object URL into a
        // second Blob can exhaust the browser blob store on long flights.
        edit('computeSourceOf(img),',
          'globalThis.flyDetect && !img.computePyramid && !img.computeUrl && img.file?.type === "image/jpeg" && !globalThis.flyDetect.errors.has(img.name) ? img.file : computeSourceOf(img),')
        edit('const concurrency = detectionConcurrency(pending, settings, POOL_SIZE, navigator.deviceMemory)',
          'const concurrency = detectionConcurrency(pending, settings, globalThis.flyDetect ? Math.min(POOL_SIZE, globalThis.flyDetect.slots(pending)) : POOL_SIZE, navigator.deviceMemory)')
        edit("if (found) found.kpStatus = 'error'", "globalThis.flyDetect?.errors.set(img.name, String(err?.message ?? err)); if (found) found.kpStatus = 'error'")
        const drained = 'await Promise.all(Array.from({ length: concurrency }, drain))'
        edit(drained, drained + '\n    if (!stop()) await globalThis.flyDetect?.retry(pending, settings, detectOne, stop)')
      } else if (id.endsWith('/workers/computeClient.js')) {
        edit('Math.min(8, (navigator.hardwareConcurrency || 4) - 1)', 'Math.min(32, navigator.hardwareConcurrency || 4)')
        edit('worker.postMessage({ id, op, args }', 'worker.postMessage({ id, op, args, limit: POOL_SIZE, flyScope: globalThis.flyDetect?.scope }')
        edit('pending.set(id, entry)', 'pending.set(id, entry); observePool()')
        edit('function handleMessage(e) {', `function handleMessage(e) {
          if(e.data.flyPart){globalThis.flyDetect?.part(e.data.flyPart);return}
          if(e.data.meter){ const m=e.data.meter
            submits+=Math.max(0,m.submits-(meters.get(e.target)?.submits||0))
            if(m.adapter)adapter=m.adapter
            meters.set(e.target,m); observePool(); return }`)
        code += `
const meters = new WeakMap()
let submits=0,adapter=''
let peak = 0, peakRayon = 0, peakBytes = 0
function observePool(){
  const m=readPool()
  peak=Math.max(peak,m.busy)
  peakRayon=Math.max(peakRayon,m.rayon)
  peakBytes=Math.max(peakBytes,m.bytes)
}
export function readPool(reset=false) {
  const busy=new Set(Array.from(pending.values(), p=>p.worker))
  let bytes=0, rayon=0
  for(const w of workers||[]){
    const m=meters.get(w)
    if(!m)continue
    bytes+=m.bytes
    if(busy.has(w))rayon+=m.rayon
  }
  const result={busy:busy.size,limit:POOL_SIZE,peak,peakRayon,peakBytes,bytes,rayon,submits,adapter}
  if(reset){peak=busy.size;peakBytes=bytes;peakRayon=0}
  return result
}
`
      } else if (id.endsWith('/workers/compute.worker.js')) {
        edit('  let resp\n  try {\n    resp = await fetch(url)', '  let blob\n  if (url instanceof Blob) blob=url\n  else {\n  let resp\n  try {\n    resp = await fetch(url)')
        edit('const blob = await resp.blob()', 'blob = await resp.blob()\n  }')
        edit('const { id, op, args } = e.data', `
          const { id, op, args } = e.data
          globalThis.flyScope=e.data.flyScope
          globalThis.flyLimit=e.data.limit || 1`)
        edit('self.postMessage({ id, ok: true', 'globalThis.flyMeter(); self.postMessage({ id, ok: true')
        code += `
;(${installUnitCache.toString()})();
const memories=new Set()
globalThis.flyRegister = mem => { if(mem) memories.add(mem) }
let previous=''
globalThis.flyMeter=()=>{
  let bytes=0
  for(const m of memories) bytes+=m.buffer.byteLength
  const meter={bytes,rayon:globalThis.flyRayon||0,submits:globalThis.flySubmits||0,adapter:globalThis.flyAdapter}
  const key=JSON.stringify(meter)
  if(key!==previous){self.postMessage({meter});previous=key}
}
setInterval(globalThis.flyMeter,500)
`
      } else if (/\/src\/wasm\/[^/]+\/[^/]+\.js$/.test(id) && code.includes('wasm = instance.exports;')) {
        edit('wasm = instance.exports;', 'wasm = instance.exports; globalThis.flyRegister?.(wasm.memory);')
      } else if (id.endsWith('/core/sfm/reconstruction.js')) {
        edit('Math.min(cap, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1)', 'Math.min(cap, globalThis.flyLimit || 1, globalThis.navigator?.hardwareConcurrency || 1)')
        edit('threadedThreads = threads', 'globalThis.flyRayon=threads; globalThis.flyMeter?.(); threadedThreads = threads')
      } else if (id.endsWith('/workers/ops/dense.js')) {
        edit('(globalThis.navigator?.hardwareConcurrency ?? 2) - 1','globalThis.flyLimit || 1')
      } else if (id.endsWith('/workers/gpu/device.js')) {
        edit('state.info = info', `globalThis.flyAdapter=adapter.isFallbackAdapter || info.isFallbackAdapter || /swiftshader|llvmpipe/i.test(info.description||'') ? 'software' : 'available'
          globalThis.flyMeter?.()
          device.lost.then(()=>{globalThis.flyAdapter='lost';globalThis.flyMeter?.()})
          state.info = info`)
      } else if (/\/workers\/gpu\/(depthMapGpu|matchGpu|textureDepthGpu)\.js$/.test(id)) {
        edit('device.queue.submit([enc.finish()])', 'device.queue.submit([enc.finish()]); globalThis.flySubmits=(globalThis.flySubmits||0)+1')
      } else if(code===before)return null
      return {code,map:null}
    },
  }
}

// Runs inside each compute worker. The scope comes from the preceding
// committed stage. No credentials, file handles or source images are cached.
export function installUnitCache() {
  let dbPromise
  const open = () => dbPromise ??= new Promise((resolve,reject)=>{
    const r=indexedDB.open('openviet-flycam-resume-v1',1)
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>reject(r.error)
  })
  async function access(scope,key,data,write){
    const db=await open()
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['jobs','parts'],write?'readwrite':'readonly')
      const jobs=tx.objectStore('jobs')
      const parts=tx.objectStore('parts')
      const job=jobs.get(scope.job)
      let read
      tx.oncomplete=()=>resolve(read?.result)
      tx.onabort=()=>reject(tx.error || Error('Mốc đã thay đổi'))
      job.onsuccess=()=>{
        if(job.result?.revision!==scope.revision || job.result?.complete){tx.abort();return}
        try {
          if(write)parts.put(data,[scope.job,key])
          else read=parts.get([scope.job,key])
        } catch { tx.abort() }
      }
    })
  }
  // Repeated bundle solves may have the same dimensions, but different
  // poses, control points, or observations. Match every numeric input.
  async function signature(args){
    const out=[]
    for(const a of args){
      if(!ArrayBuffer.isView(a)){out.push(a);continue}
      const bytes=new Uint8Array(a.buffer,a.byteOffset,a.byteLength)
      const hash=await crypto.subtle.digest('SHA-256',bytes)
      out.push([a.constructor.name,a.length,...new Uint32Array(hash)])
    }
    return JSON.stringify(out)
  }
  globalThis.flyMemo=async (kind,key,compute,onHit)=>{
    const scope=globalThis.flyScope
    if(!scope)return compute()
    const post=status=>self.postMessage({flyPart:{step:scope.step,kind,status}})
    let part,old
    try{
      part='unit:'+scope.step+':'+scope.token+':'+kind+':'+(typeof key==='function'?await key(signature):JSON.stringify(key))
      old=await access(scope,part,null,false)
    }catch{post('failed');return compute()}
    if(old!==undefined){onHit?.();post('hit');return old}
    const value=await compute()
    if(value!=null){
      try{await access(scope,part,value,true);post('saved')}
      catch{post('failed')}
    }
    return value
  }
}
