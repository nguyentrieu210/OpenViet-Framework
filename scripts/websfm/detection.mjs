export const detected = im => im.kpStatus === 'done' && im.kpCount > 0

export function detectionReason(im, detail) {
  if (im.kpStatus === 'done' && !im.kpCount) return 'không tìm thấy điểm đặc trưng, kiểm tra độ nét và tương phản'
  const text = String(detail || '')
  if (/quota|disk full|no space/i.test(text)) return 'không đủ dung lượng lưu trên máy'
  if (/memory|allocat|array buffer|out of bounds/i.test(text)) return 'lỗi bộ nhớ, thử giảm số luồng và kích thước xử lý'
  if (/decode|bitmap|encoding|invalid image/i.test(text)) return 'không giải mã được ảnh, kiểm tra tệp gốc'
  if (/fetch|notreadable|notfound|read.*file|access denied/i.test(text)) return 'không đọc được dữ liệu, chọn lại ảnh gốc'
  if (/worker|module|script|wasm/i.test(text)) return 'không nạp được bộ xử lý ảnh, tải lại trang'
  return text.replace(/(?:blob:|https?:)\S+/gi,'[tệp]').slice(0,105) || 'không xử lý được ảnh'
}

// Called inside WebSfM's detection batch before it checks for missing keypoints.
// Preserve camera indices and all successful detections, including OPFS sidecars.
export async function retryDetection(pending, settings, detectOne, stop, ctx) {
  const failed = pending.filter(im => !detected(im))
  if (!failed.length || stop()) return
  ctx.reset()
  for (const [i,im] of failed.entries()) {
    ctx.signal.throwIfAborted()
    if (stop()) return
    const index = ctx.index.get(im.name)
    if (index == null) throw Error('Không xác định được thứ tự ảnh')
    const faint = im.kpStatus === 'done'
    const reason = ctx.errors.get(im.name) || ''
    ctx.progress('Thử lại ' + (i+1) + '/' + failed.length + ' · ' + ctx.name(index))
    // Reopen the original instead of reusing a failed storage URL. Retain
    // the new URL for subsequent depth and ortho calls in this session.
    if (!faint && !im.computePyramid && !im.computeUrl) {
      im.url = ctx.reopen(index)
    }
    const retry = { ...settings, useGpu:false, faintRetry:true }
    if (faint) retry.contrastThreshold = (settings.contrastThreshold || 0.01) / 3
    if (/memory|allocat|array buffer|out of bounds/i.test(reason)) {
      retry.maxDimMode = 'absolute'
      retry.maxDim = Math.min(1600, settings.maxDim || 1600)
      retry.tiling = 'auto'
    }
    await detectOne(im.id,retry,null,stop)
    ctx.signal.throwIfAborted()
    if (stop()) return
  }
}

export function detectionError(images, ctx) {
  const failed = images.filter(im=>!detected(im))
  if (!failed.length) return ''
  const first = failed[0]
  const reason = detectionReason(first,ctx.errors.get(first.name))
  const names = failed.slice(0,3).map(im=>ctx.name(ctx.index.get(im.name)).slice(0,42))
  return 'Tìm điểm thất bại ' + failed.length + '/' + images.length + ' ảnh · ' +
    names.join(', ') + (failed.length>3?'…':'') + ' · ' + reason
}
