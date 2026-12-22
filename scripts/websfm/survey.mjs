// Processing inputs for fdahle/websfm eaa6790b. GSD in the UI is cm, in WebSfM metres.
export function surveyPlan(options={}, fixes=[]) {
  const {rows=false, strict=false, ai='off', seam='graphcut', cm=0, balance=true}=options
  if(!['off','sift','aliked','disk'].includes(ai)||!['graphcut','nadir'].includes(seam)||
    !Number.isFinite(cm)||cm<0||cm>1000||(cm>0&&cm<0.1))throw Error('Cấu hình ghép ảnh hoặc GSD không hợp lệ')
  const gps={fixed:0,float:0,single:0,ordinary:0,missing:0,qualified:0}
  for(const fix of fixes){
    gps[fix ? fix.rtkFix || 'ordinary' : 'missing']++
    if(fix?.rtkFix==='fixed' && Number.isFinite(fix.altitude) && fix.precise)gps.qualified++
  }
  if(strict && (!fixes.length||gps.qualified!==fixes.length))
    throw Error('RTK Fixed đủ độ cao và sai số XYZ: '+gps.qualified+'/'+fixes.length+' ảnh. Kiểm tra ảnh hoặc tắt yêu cầu RTK Fixed.')
  const detect=ai==='off'?{}:{detector:ai}
  const match=ai==='off'?{}:{matcher:'lightglue',lgMaxKeypoints:1024}
  const sparse={}
  if(rows){
    Object.assign(match,{preset:'high',geometricVerification:true,verifier:'magsac',crossCheck:true,
      repairSplits:true,gapRedetect:true,turnSearch:true,subsetGate:false})
    if(!gps.missing && fixes.length>20)Object.assign(match,{strategy:'preselect',preselectMethod:'position',maxNeighbors:20})
    else if(fixes.length<=20)match.strategy='exhaustive'
    Object.assign(sparse,{preset:'high',baIterations:60,reprjThreshold:3,refineIntrinsics:'auto',rollingShutter:'on'})
  }
  const ortho={surface:'dem',blend:'mosaic',seamline:seam,seamBlend:'multiband',colourBalance:balance,sizeBy:'gsd',gsd:cm/100}
  return {gps,detect,match,sparse,ortho}
}
