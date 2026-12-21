// Vite adapter for the pinned WebSfM revision. Fail on changed injection points.
export function resourcePlugin() {
  return {
    name: 'flycam-resources', enforce: 'pre',
    transform(code, id) {
      const edit = (from, to) => {
        if (!code.includes(from)) throw Error('WebSfM source changed: ' + id + ' / ' + from)
        code = code.replaceAll(from, to)
      }
      if (id.endsWith('/stores/images/ingest.js')) {
        // The private, disposable project lives only as long as the iframe.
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
        edit('worker.postMessage({ id, op, args }', 'worker.postMessage({ id, op, args, limit: POOL_SIZE }')
        edit('pending.set(id, entry)', 'pending.set(id, entry); observePool()')
        edit('function handleMessage(e) {', `function handleMessage(e) {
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
          globalThis.flyLimit=e.data.limit || 1`)
        edit('self.postMessage({ id, ok: true', 'globalThis.flyMeter(); self.postMessage({ id, ok: true')
        code += `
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
      } else return null
      return {code,map:null}
    },
  }
}
