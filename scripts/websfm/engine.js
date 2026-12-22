import {pilotCache} from './reuse.mjs'
import {autoSurvey} from './auto.mjs'
import {surveyPlan} from './survey.mjs'
import {exifPoseFromMetadata} from './src/core/io/exifPose.js'
import {useModelsStore} from './src/stores/useModelsStore.js'
import {watch} from 'vue'
import {retryDetection,detectionError} from './detection.mjs'
import { readPool, depthBackend, releaseIdleWorkers } from './src/workers/computeClient.js'
// Adapter to Felix Dahle's WebSfM 1.1.1 (MIT). Runs in a fresh same-origin frame per job.
import {createPinia,setActivePinia} from 'pinia'
import {restoreProjectStores} from './src/stores/projectStores.js'
import {loadRunJournals} from './src/utils/opfs.js'
import {useMatchesStore} from './src/stores/useMatchesStore.js'
import {useProjectsStore} from './src/stores/useProjectsStore.js'
import {useImagesStore} from './src/stores/useImagesStore.js'
import {useSensorsStore} from './src/stores/useSensorsStore.js'
import {useReconstructionStore} from './src/stores/useReconstructionStore.js'
import {usePosesStore} from './src/stores/usePosesStore.js'
import {useGcpsStore} from './src/stores/useGcpsStore.js'
import {useComputeSettings} from './src/composables/useComputeSettings.js'
import {usePipelineHost} from './src/composables/usePipelineHost.js'
import {bindConsole} from './src/composables/useCommands.js'
import {installScriptApi} from './src/composables/useOperations.js'
import {flushPersistence} from './src/utils/persistence.js'
import {useLog} from './src/composables/useLog.js'
import {frameFromSpec} from './src/core/products/frameSpec.js'
import {cloudToPlyParts,meshToObjParts,demToGeoTiff} from './src/core/products/exporters.js'

import {projectPoint,cameraCenter} from './src/core/sfm/geometry.js'
import {fromBlob} from 'geotiff'

function sparseModel(sparse,images){
  const index=new Map(images.map((im,i)=>[im.uuid,i]))
  const first=images.find(im=>sparse.cameras.has(im.uuid))
  if(!first||sparse.cameras.size<3||sparse.points.length<10)throw Error('Chưa đủ điểm chung giữa các ảnh.')
  const {width,height}=first.meta
  const k=sparse.cameras.get(first.uuid).K
  const camera={model:'SIMPLE_PINHOLE',width,height,cx:k.cx,cy:k.cy,focal:(k.fx+k.fy)/2}
  const keys=images.map(()=>[])
  const poses=images.map(im=>{
    const c=sparse.cameras.get(im.uuid)
    return {name:im.name,registered:!!c,R:c?new Float64Array(c.R.flat()):null,t:c?Array.from(c.t):null}
  })
  const a=sparse.points,points=[]
  for(let i=0;i<a.length;i++){
    const xyz=a.xyz(i),track=[]
    let error=0
    a.forEachPixel(i,(uuid,x,y)=>{
      const j=index.get(uuid),c=sparse.cameras.get(uuid)
      if(!c||j==null)return
      const p=projectPoint(c,...xyz)
      if(!p)return
      error+=Math.hypot(x-p.u,y-p.v)
      track.push([j,keys[j].length/6])
      keys[j].push(x,y,0,0,0,0)
    })
    if(track.length>1)points.push({xyz,track,color:a.colorAt(i)||[128,128,128],error:error/track.length})
  }
  if(points.length<10)throw Error('Không đủ quan sát bình sai.')
  return {rec:{camera,images:poses,points},features:keys.map(v=>({width,height,count:v.length/6,keypoints:new Float32Array(v)}))}
}

import {Zlib} from 'fflate'
// Write PNG scanlines in strips. A single large canvas can exceed the
// browser's dimension limit even when the COG itself fits on disk.
async function raster(o,signal){
  const im=await (await fromBlob(o.cog)).getImage()
  if(im.getWidth()!==o.width||im.getHeight()!==o.height)throw Error('Sai kích thước Ortho')
  const parts=[Uint8Array.of(137,80,78,71,13,10,26,10)]
  const crc=Uint32Array.from({length:256},(_,i)=>{
    for(let j=0;j<8;j++)i=(i>>>1)^((i&1)?0xedb88320:0)
    return i
  })
  function chunk(name,bytes){
    const b=new Uint8Array(12+bytes.length),view=new DataView(b.buffer)
    view.setUint32(0,bytes.length)
    b.set(new TextEncoder().encode(name),4)
    b.set(bytes,8)
    let sum=-1
    for(let i=4;i<b.length-4;i++)sum=crc[(sum^b[i])&255]^(sum>>>8)
    view.setUint32(b.length-4,~sum)
    parts.push(new Blob([b]))
  }
  const hdr=new Uint8Array(13),v=new DataView(hdr.buffer)
  v.setUint32(0,o.width);v.setUint32(4,o.height)
  hdr.set([8,6],8)
  chunk('IHDR',hdr)
  const compress=new Zlib({level:1},b=>chunk('IDAT',b))
  const stride=o.width*4,strip=Math.max(1,Math.min(256,Math.floor(8388608/stride)))
  for(let y=0;y<o.height;y+=strip){
    signal.throwIfAborted()
    const end=Math.min(o.height,y+strip)
    const pixels=await im.readRasters({window:[0,y,o.width,end],interleave:true})
    if(pixels.length!==stride*(end-y))throw Error('Thiếu kênh alpha Ortho')
    const rows=new Uint8Array((stride+1)*(end-y))
    for(let i=0;i<end-y;i++)rows.set(pixels.subarray(i*stride,(i+1)*stride),i*(stride+1)+1)
    compress.push(rows,end===o.height)
    await new Promise(r=>setTimeout(r,0))
  }
  chunk('IEND',new Uint8Array())
  return new Blob(parts,{type:'image/png'})
}
function grid(a){return {width:a.width,height:a.height,left:a.originX,top:a.originY,gsd:a.gsd}}
async function products(recon,images,epsg,signal,ram,storage,token,notify){
  const pack=(name,build)=>storage?storage.pack(token,name,build,notify):build()
  const resolved=await recon.effectiveFrameSpec({crs:'project'})
  const o=recon.ortho,d=recon.dem,c=recon.mainDenseCloud
  if(resolved.source!=='georef'||o.crs!=='EPSG:'+epsg||d.crs!==o.crs||!o.cog?.size||!c?.count||!o.sampled)throw Error('Chưa xác nhận được tọa độ sản phẩm.')
  if(d.fullWidth&&d.fullWidth!==d.width)throw Error('DSM dạng khối vượt giới hạn xuất. Hãy chia nhỏ chuyến bay.')
  const frame=frameFromSpec(resolved.frameSpec)
  function project(a){
    const pos=new Float64Array(a.pos.length)
    for(let i=0;i<pos.length;i+=3)pos.set(frame.fromSfm([a.pos[i],a.pos[i+1],a.pos[i+2]]),i)
    return {pos,col:a.col,idx:a.idx,count:a.count,nVerts:a.nVerts}
  }
  const files={}
  const dense=project(c)
  const sample=[]
  for(let i=0;i<c.count;i+=Math.ceil(c.count/7000))sample.push([...dense.pos.subarray(3*i,3*i+3),...(c.col?c.col.subarray(3*i,3*i+3):[128,128,128])])
  files['cloud.ply']=await pack('cloud.ply',async()=>new Blob([...cloudToPlyParts(dense,{normals:false,attributes:false})]))
  const mesh=recon.clouds.find(a=>a.kind==='mesh')
  if(mesh)files['model.obj']=await pack('model.obj',async()=>new Blob([...meshToObjParts(project(mesh))]))
  files['dsm.tif']=await pack('dsm.tif',async()=>new Blob([await demToGeoTiff(d,{crs:{code:epsg}})],{type:'image/tiff'}))
  files['dsm.png']=await pack('dsm.png',async()=>new Blob([d.previewBlob],{type:'image/png'}))
  files['ortho.tif']=await pack('ortho.tif',async()=>o.cog instanceof Blob?o.cog.slice(0,o.cog.size,'image/tiff'):await new Response(o.cog.stream(),{headers:{'Content-Type':'image/tiff'}}).blob())
  files['ortho.png']=await pack('ortho.png',async()=>await raster(o,signal))
  const cameras=images.flatMap((im,index)=>{
    const cam=recon.mainSparseCloud.cameras.get(im.uuid)
    return cam?[{index,center:Array.from(frame.fromSfm(cameraCenter(cam)))}]:[]
  })
  return {files,report:{cameras,points:sample,grid:grid(d),orthoGrid:grid(o),dense:c.count,faces:mesh?.count,dsmRange:[d.zMin,d.zMax],coverage:d.count/(d.width*d.height),observed:d.count}}
}
window.flycamRevision=209
window.runFlight=async ({files,shared,survey={},names=[],checkpoint,storage,limit,epsg,ram,threads=0,gpu,signal,notify,full=false,stage=()=>{}})=>{
  if(storage)globalThis.flyStageRoot=storage.root
  setActivePinia(createPinia())
  const projects=useProjectsStore(), images=useImagesStore()
  const sensors=useSensorsStore(), matches=useMatchesStore()
  const recon=useReconstructionStore()
  const poses=usePosesStore()
  useGcpsStore()
  const host=usePipelineHost()
  bindConsole({env:host.consoleEnv})
  const api=installScriptApi({})
  const settings=useComputeSettings()
  const {onLog,takePending}=useLog()
  let usedGpu=false
  // Only persist numeric diagnostics, never user filenames or the raw engine log.
  const diagnostics={lightGlueCalls:0}
  const unsubscribe=onLog(()=>{
    for(const {message} of takePending()){
      const ai=/LightGlue: .* kpts → .* on (webgpu|wasm)/i.exec(message)
      if(ai){
        diagnostics.lightGlueCalls++
        diagnostics.backend=ai[1]
      }
      const ba=/Camera-prior bundle adjustment centre residual → ([0-9.]+)/.exec(message)
      if(ba && Number.isFinite(Number(ba[1])))diagnostics.centreResidual=Number(ba[1])
    }
  })
  const stop=()=>host.pipeline.cancelRun()
  signal.addEventListener('abort',stop)
  let id, timer, current
  const resources = []
  const urls=[]
  let reused=0
  globalThis.flyMemo ??= (_,key,compute)=>compute()
  const titles={pose:'Tư thế máy ảnh',triangulate:'Giao hội',pnp:'Định vị máy ảnh',bundle:'Lượt bình sai',fusion:'Đối chiếu độ sâu',grid:'Lưới cao độ',block:'Khối DSM',survey:'Cân màu',ortho:'Vùng trực ảnh','mesh-input':'Chuẩn bị lưới',poisson:'Giải bề mặt','mesh-tile':'Khối lưới'}
  const detection={
    part:({step,kind,status})=>{
      if(!current || current.step!==step || signal.aborted)return
      const n=current.units[kind]??={hit:0,saved:0,failed:0}
      n[status]++
      const label=titles[kind]||kind
      current.label=(status==='failed'?'Không lưu được · ':status==='saved'?'Đã lưu · ':'Dùng lại · ')+label+' '+n[status]
      if(n[status]===1)sample()
    },
    limit,
    wrap:(name,compute)=>async (source,options,callbacks)=>{
      const i=detection.index.get(name)
      if(shared && i!=null && !detection.errors.has(name))return shared.features(name,compute,v=>structuredClone(v))(source,options,callbacks)
      if(!checkpoint || i==null || detection.errors.has(name)) return compute(source,options,callbacks)
      const signature=JSON.stringify(options)
      const saved=await checkpoint(i,signature)
      signal.throwIfAborted()
      if(saved?.keypoints?.data?.length && saved.descriptors?.byteLength){
        reused++
        return structuredClone(saved)
      }
      const result=await compute(source,options,callbacks)
      if(result?.keypoints?.data?.length && result.descriptors?.byteLength)
        await checkpoint(i,signature,result)
      return result
    },
    signal,errors:new Map(),index:new Map(files.map((f,i)=>[f.name,i])),
    name:i=>names[i]||files[i]?.name||'Ảnh không rõ tên',
    reopen:i=>{const url=URL.createObjectURL(files[i]);urls.push(url);return url},
    reset:()=>releaseIdleWorkers(),
    slots:pending=>{
      // Reserve room for a full-resolution browser decode, RGBA copies,
      // worker heap and transient buffers in addition to the SIFT pyramid.
      const pixels=pending.reduce((n,im)=>Math.max(n,(im.meta?.width||0)*(im.meta?.height||0)),0)
      if(pixels<12000000)return Infinity
      return Math.max(1,Math.floor(settings.memBudgetGb.value*0.65*2**30/(pixels*16+512*2**20)))
    },
    units:(count,total,restored)=>{
      if(!current || signal.aborted)return
      const unit=current.step==='match'?'cặp ảnh':'bản đồ độ sâu'
      const action=restored?'Đã dùng lại':current.step==='match'?'Ghép điểm':'Tính độ sâu'
      current.label=action+' · '+count+'/'+total+' '+unit
      if(restored || count===1 || count===total)sample()
    },
    progress:label=>{current.label=label;sample()},
    retry:(...args)=>retryDetection(...args,detection),
  }
  globalThis.flyDetect=detection
  const sample = () => {
    if (!current || signal.aborted) return
    if(current.step==='detect' && current.label.startsWith('WebSfM')){
      const done=images.images.filter(im=>im.kpStatus==='done'||im.kpStatus==='error').length
      current.label='WebSfM · Tìm điểm '+done+'/'+files.length
      current.percent=6+Math.floor(15*done/files.length)
    }
    const m = readPool()
    current.workers = Math.max(current.workers, m.peak)
    current.rayon = Math.max(current.rayon, m.peakRayon)
    current.wasm = Math.max(current.wasm, m.peakBytes)
    current.submits = m.submits - current.before
    current.adapter = m.adapter
    notify({label: current.label, percent: current.percent, meter: {
      ...m, budget:settings.memBudgetGb.value, isolated: globalThis.crossOriginIsolated === true,
      submits: current.submits, gpu,
    }})
  }
  try{
    settings.setMemBudgetGb(ram)
    settings.setUseGpu(gpu)
    // Reserve at least 256 MiB per concurrent heavy worker. Dense and feature
    // stages also apply their own image-size and buffer limits.
    settings.setWorkerCount(Math.max(1, Math.min(threads||navigator.hardwareConcurrency||4, Math.floor(settings.memBudgetGb.value*4))))
    // Overlap adapter/device startup with metadata decoding. No GPU work in CPU mode.
    const ready = gpu && navigator.gpu ? depthBackend(0).catch(()=>null) : null
    const last=Array.isArray(storage?.last?.resources) ? storage.last : undefined
    await projects.loadIndex()
    if(last && projects.projects.some(p=>p.id===last.id)){
      notify({label:'Đang khôi phục công đoạn đã lưu',percent:3})
      const doc=await projects.switchProject(last.id)
      if(!doc || doc.images?.length!==files.length || doc.images.some((r,i)=>r.name!==files[i].name))
        throw Error('Mốc dự án thiếu ảnh hoặc sai thứ tự. Kiểm tra lại bộ ảnh gốc.')
      id=last.id
      detection.originals=new Map(structuredClone(files).map(f=>[f.name,f]))
      await sensors.restoreSensors(id)
      await Promise.all([
        images.restoreImages(doc.images,id,()=>{},{groups:doc.imageGroups,detectRun:doc.detectRun}),
        restoreProjectStores({projectId:id,projectData:doc}),
      ])
      detection.journals=Object.fromEntries((await loadRunJournals(id)).map(j=>[j.stage,j]))
    }else{
      // Clear abandoned partial imports inside this job only.
      if(storage)for(const old of [...projects.projects])await projects.deleteProjectById(old.id)

      await projects.createProject('OpenViet Flycam','aerial','EPSG:'+epsg)
      id=projects.currentProjectId
      // No unbounded metadata probes on large camera files.
      for(let i=0; i<files.length; i+=8){
        signal.throwIfAborted()
        await images.addImages(structuredClone(files.slice(i,i+8)))
        const count=images.images.length
        notify({label:'WebSfM 209 · Đọc ảnh '+count+'/'+files.length,percent:2+Math.floor(3*count/files.length)})
        const missing=images.images.slice(i).find(im=>!im.loading && !im.meta)
        if(missing)throw Error('Không đọc được thông tin '+detection.name(detection.index.get(missing.name)))
      }
      const until=performance.now()+300000
      while(!images.images.every(i=>i.meta||i.previewFailed)){
        signal.throwIfAborted()
        if(performance.now()>until)throw Error('Hết thời gian đọc ảnh')
        await new Promise(r=>setTimeout(r,50))
      }
    }
    const invalid=files.findIndex((f,i)=>images.images[i]?.name!==f.name || images.images[i]?.previewFailed)
    if(invalid>=0)throw Error('Không đọc được ảnh '+detection.name(invalid))
    await poses.syncExifPoses()
    const fixes=images.images.map(({meta})=>{
      const fix=exifPoseFromMetadata(meta)
      return fix && {...fix,precise:[meta.gpsAccuracyX,meta.gpsAccuracyY,meta.gpsAccuracyZ].every(n=>Number.isFinite(n)&&n>0)}
    })
    let plan=surveyPlan(survey,fixes)
    const {gps}=plan
    notify({label:'RTK Fixed '+gps.fixed+' · Float '+gps.float+' · Single '+gps.single+' · GPS '+gps.ordinary+' · thiếu '+gps.missing,percent:5})
    const models=useModelsStore()
    // The explicit LightGlue selection replaces the upstream interactive download dialog.
    watch(()=>models.request,request=>{
      if(!request)return
      if(!plan.match.matcher||signal.aborted||request.items.some(m=>m.userSupplied||
        !['disk','aliked','lightglue_disk','lightglue_sift','lightglue_aliked'].includes(m.id)))return models.decline()
      notify({label:'Đang tải mô hình '+request.items.map(m=>m.label).join(', '),percent:current?.percent||5})
      models.approve()
    })
    const backend=await ready
    // Software WebGPU competes with Rayon for the same CPU. Avoid running
    // matching and PatchMatch through a CPU rasterizer in automatic mode.
    if(!backend?.gpu || readPool().adapter==='software') settings.setUseGpu(false)
    let decision
    if(survey.auto){
      decision=last?.id===id && last.resources[0]?.decision || storage?.pilot
      if(!decision){
        shared=pilotCache(files.map(f=>f.name),ram,checkpoint,signal)
        decision=await autoSurvey(images.images,files,
        {shared,ram,threads,gpu:!!backend?.gpu&&readPool().adapter==='available',limit,epsg,signal},notify)
        signal.throwIfAborted()
        shared.start('main',[])
        decision.photoScale=ram>=4?1:2
        await storage?.savePilot?.(decision)
      }
      signal.throwIfAborted()
      const {selected}=decision
      plan=surveyPlan({...survey,ai:selected==='ai'?'sift':'off',rows:selected==='rows'},fixes)
      notify({label:'Tự chọn · '+({base:'SIFT',rows:'Lọc hàng cây',ai:'SIFT + LightGlue'})[selected],percent:5})
      globalThis.flyPhotoScale=decision.photoScale
    }
    if(survey.auto||survey.pilot)Object.assign(plan.sparse,{baIterations:60,refineIntrinsics:'auto',rollingShutter:'on'})
    globalThis.flyPair=shared ? (...args)=>shared.wrap(...args,v=>structuredClone(v)) : undefined
    timer=setInterval(sample,400)
    let sparse
    const pipeline=[['detect',6,'Tìm điểm'],['match',22,'Ghép điểm'],['sparse',40,'Bình sai'],['depth',70,'Tính độ sâu'],['dense',80,'Hợp nhất điểm'],['dem',85,'Dựng DSM'],['ortho',86,'Ghép Ortho'],['mesh',94,'Dựng lưới 3D']]
    const valid=[
      ()=>images.images.every(im=>im.kpStatus==='done' && im.kpCount>0),
      ()=>matches.matchStore.size>0,
      ()=>recon.mainSparseCloud?.cameras?.size>=3,
      ()=>recon.depthMapsMeta?.length>0,
      ()=>recon.mainDenseCloud?.count>0,
      ()=>!!recon.dem?.previewBlob,
      ()=>!!recon.ortho?.cog?.size,
      ()=>recon.clouds.some(c=>c.kind==='mesh' && c.count>0),
    ]
    let through=last && last.id===id ? pipeline.findIndex(([step])=>step===last.step) : -1
    for(let i=0;i<=through;i++){
      if(!valid[i]() || last.resources[i]?.step!==pipeline[i][0]){
        notify({label:'Thiếu mốc, chạy lại từ '+pipeline[i][2],percent:pipeline[i][1]})
        through=i-1
        break
      }
    }
    // A journal may only continue the immediate successor of a verified prefix.
    if(detection.journals){
      if(through!==0)delete detection.journals.match
      if(through!==2)delete detection.journals.depth
    }
    if(through>=0){
      resources.push(...last.resources.slice(0,through+1).map(r=>({...r,resumed:true})))
      usedGpu=through>=1 && last.usedGpu
      if(through>=2)sparse=sparseModel(recon.mainSparseCloud,images.images)
      notify({label:'Đã khôi phục đến '+pipeline[through][2],percent:pipeline[through][1]})
      stage('restore')
    }
    // Only the immediate successor can read the preceding committed generation.
    let token=through>=0 && pipeline[through][0]===last.step ? last.token || id : crypto.randomUUID()
    for(const [step,percent,label] of pipeline.slice(through+1,full?pipeline.length:3)){
      signal.throwIfAborted()
      // Descriptor caches are disposable after matching. Retain worker 0
      // for the GPU device, free other heaps before large depth allocations.
      if(step==='sparse') releaseIdleWorkers({keep:settings.useGpu.value ? [0] : []})
      const before=readPool(true).submits
      detection.scope=storage && ['sparse','dense','dem','ortho','mesh'].includes(step) ?
        {job:storage.job,revision:storage.revision,step,token:[208,token,threads,ram,gpu,limit].join('-')} : undefined
      current={step,units:{},label:'WebSfM · '+label,percent,before,workers:0,rayon:0,wasm:0,submits:0}
      sample()
      const began=performance.now()
      const inputs=plan[step]||{}
      const r=await api.run('run_'+step,inputs)
      if(!r.ok && models.errorMsg)throw Error('Tải mô hình AI thất bại. Chọn SIFT hoặc kiểm tra kết nối. '+models.errorMsg)
      signal.throwIfAborted()
      if(!r.ok && step==='detect' && /Feature detection failed/.test(r.reason||'')){
        throw Error(detectionError(images.images,detection)||r.reason)
      }
      if(!r.ok)throw Error(step+' · '+(r.reason||'không tạo được kết quả'))
      sample()
      const {workers,rayon,wasm,submits,adapter}=current
      const quality=step==='sparse'?{gps,centreResidualProjectUnits:diagnostics.centreResidual}:
        step==='match'?{lightGlueCalls:diagnostics.lightGlueCalls,lightGlueBackend:diagnostics.backend}:{}
      resources.push({step,inputs,...(step==='detect'&&decision?{decision}:{}),...quality,units:current.units,seconds:(performance.now()-began)/1000,workers,rayon,wasm,submits,adapter,isolated:globalThis.crossOriginIsolated===true})
      if(step==='match'){
        usedGpu=submits>0
        if(shared && !survey.pilot){
          resources.at(-1).pilotReuse=structuredClone(shared.stats)
          const hits=shared.stats.phases.main||{}
          notify({label:'Dùng lại mẫu · '+(hits.featureHits||0)+' ảnh · '+((hits.pairHits||0)+(hits.aiHits||0))+' cặp',percent:39})
          shared.clear()
        }
      }
      current=null
      if(step==='detect' && reused)notify({label:'Đã dùng lại điểm của '+reused+'/'+files.length+' ảnh',percent:21})
      if(storage){
        await images.flushPendingWork()
        await flushPersistence()
        token=crypto.randomUUID()
        await storage.save({id,step,resources,usedGpu,token},label)
      }
      stage(step)
      if(step==='sparse'){
        sparse=sparseModel(recon.mainSparseCloud,images.images)
        if(!full)break
      }
    }
    signal.throwIfAborted()
    if(full)notify({label:'Đóng gói sản phẩm',percent:97})
    const product=full?await products(recon,images.images,epsg,signal,ram,storage,token,notify):undefined
    return {...sparse,product,usedGpu,resources}
  }finally{
    clearInterval(timer)
    unsubscribe()
    delete globalThis.flyPair
    delete globalThis.flyDetect
    for(const url of urls) URL.revokeObjectURL(url)
    signal.removeEventListener('abort',stop)
    if(id){
      await images.flushPendingWork()
      await flushPersistence()
      if(!storage)await projects.deleteProjectById(id)
    }
  }
}
