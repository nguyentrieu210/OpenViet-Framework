import { measure, type Dense } from './dense';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';
import {
  extractFeatures,
  defaultWorkers,
  reconstruct,
  SiftMatcher,
  exhaustivePairs,
  sequentialPairs,
  toColmapBinary,
  type Features,
  type PairMatches,
} from 'colmap-wasm';
import { zipSync } from 'fflate';
import { hash, type Photo } from './photos';
import type { Params, Snapshot } from './project';
import type { Result, Run } from './results';
import type { Progress } from './desktop';
import { calibrate, locate } from './georef';
import { surface } from './surface';

type Pair = [number, number];
type Notify = (progress: Progress) => void;
async function matchCPU(
  desc: Uint8Array[],
  pairs: Pair[],
  count: number,
  signal: AbortSignal,
  onProgress: (n: number, total: number) => void,
) {
  const pool: Worker[] = [];
  let next = 0,
    done = 0;
  const out: PairMatches[] = [];
  try {
    await Promise.all(
      Array.from({ length: Math.min(count, pairs.length) }, async () => {
        const worker = new Worker(new URL('./matcher.worker.ts', import.meta.url), { type: 'module' });
        pool.push(worker);
        while (next < pairs.length) {
          signal.throwIfAborted();
          const i = next++,
            [a, b] = pairs[i];
          out[i] = await new Promise<PairMatches>((resolve, reject) => {
            const abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true });
            worker.onmessage = (e) => {
              signal.removeEventListener('abort', abort);
              resolve({ a, b, ...e.data });
            };
            worker.onerror = () => {
              signal.removeEventListener('abort', abort);
              reject(Error('Lỗi ghép điểm trên CPU.'));
            };
            worker.postMessage({ x: desc[a], y: desc[b] });
          });
          onProgress(++done, pairs.length);
        }
      }),
    );
    return out;
  } finally {
    pool.forEach((w) => w.terminate());
  }
}

async function align(photos: Photo[], params: Params, signal: AbortSignal, notify: Notify) {
  const p = params.profile;
  const ids = photos.flatMap((photo, i) => (!photo.unreadable && photo.duplicateOf == null ? [i] : []));
  if (ids.length < 3) throw Error('Cần thêm ảnh JPEG khác nhau có vùng chồng phủ.');
  if (
    !(
      Number.isInteger(p.side) &&
      p.side >= 320 &&
      p.side <= 12000 &&
      Number.isInteger(p.threads) &&
      p.threads > 0 &&
      Number.isInteger(p.ram) &&
      p.ram > 0
    )
  )
    throw Error('Kiểm tra cạnh ảnh, luồng và RAM.');
  const threads = Math.min(p.threads, defaultWorkers(), p.ram, ids.length);
  const side = Math.min(3200, p.side);
  const limit = p.mode === 'low' ? 1400 : p.mode === 'balanced' ? 2400 : 4096;
  const features: Features[] = [];
  let width = 0,
    height = 0;
  // Resize and release each batch before decoding the next batch of originals.
  for (let start = 0; start < ids.length; start += threads * 2) {
    const input = [];
    for (const i of ids.slice(start, start + threads * 2)) {
      signal.throwIfAborted();
      const file = photos[i].file;
      const image = await createImageBitmap(file);
      let data: Blob = file;
      try {
        if (width && (width !== image.width || height !== image.height))
          throw Error('Chọn ảnh cùng kích thước và cùng máy ảnh.');
        width = image.width;
        height = image.height;
        const scale = side / Math.max(width, height);
        if (scale < 1) {
          const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
          const ctx = canvas.getContext('2d')!;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          data = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.96 });
        }
      } finally {
        image.close();
      }
      input.push({ name: i + '.jpg', data });
    }
    const batch = await extractFeatures(input, {
      workers: threads,
      signal,
      onProgress: (n) =>
        notify({
          label: 'Tìm điểm ' + (start + n) + '/' + ids.length,
          percent: 5 + (32 * (start + n)) / ids.length,
        }),
    });
    for (const f of batch) {
      if (f.count > limit) {
        // The extractor emits rows in scan order. Prefer larger, repeatable
        // features across the whole frame, never just the top scan lines.
        const scale = Array.from({ length: f.count }, (_, i) =>
          Math.hypot(f.keypoints[6 * i + 2], f.keypoints[6 * i + 4]),
        );
        const order = scale
          .map((_, i) => i)
          .sort((a, b) => scale[b] - scale[a])
          .slice(0, limit)
          .sort((a, b) => a - b);
        for (const [dst, src] of order.entries()) {
          for (const data of [f.keypoints, f.descriptors, f.colors]) {
            const stride = data.length / f.count;
            data.copyWithin(dst * stride, src * stride, (src + 1) * stride);
          }
        }
        f.count = limit;
        f.keypoints = f.keypoints.slice(0, 6 * limit);
        f.descriptors = f.descriptors.slice(0, 128 * limit);
        f.colors = f.colors.slice(0, 3 * limit);
      }
      features.push(f);
    }
  }
  const pairs =
    p.pairs === 'sequence' ? sequentialPairs(ids.length, { window: 8 }) : exhaustivePairs(ids.length);
  const desc = features.map((f) => f.descriptors);
  let matches: PairMatches[] | undefined,
    reason = '',
    matching = 'CPU';
  const status = (n: number, total: number) =>
    notify({ label: 'Ghép điểm · ' + matching + ' · ' + n + '/' + total, percent: 37 + (28 * n) / total });
  signal.throwIfAborted();
  if (p.accelerator !== 'cpu') {
    let gpu: SiftMatcher | undefined;
    try {
      gpu = await SiftMatcher.create();
      matching = 'WebGPU';
      matches = [];
      for (let start = 0; start < pairs.length; start += 24) {
        signal.throwIfAborted();
        const chunk = pairs.slice(start, start + 24);
        const indices = [...new Set(chunk.flat())];
        const rows = await gpu.match(
          indices.map((i) => desc[i]),
          chunk.map(([a, b]) => [indices.indexOf(a), indices.indexOf(b)]),
        );
        matches.push(...rows.map((m) => ({ ...m, a: indices[m.a], b: indices[m.b] })));
        status(matches.length, pairs.length);
      }
      if (!matches.some((m) => m.ia.length >= 15)) throw Error();
    } catch {
      signal.throwIfAborted();
      matching = 'CPU';
      matches = undefined;
      reason = 'WebGPU không khả dụng hoặc ghép điểm thất bại. Đã dùng CPU.';
    } finally {
      gpu?.destroy();
    }
  }
  if (!matches) matches = await matchCPU(desc, pairs, threads, signal, status);
  notify({ label: 'Căn ảnh và bình sai trong trình duyệt', percent: 68 });
  const rec = await reconstruct(
    ids.map((i) => String(i).padStart(9, '0') + '.jpg'),
    features,
    matches,
    { signal },
  );
  signal.throwIfAborted();
  if (params.ref.focal) calibrate(rec, features, (params.ref.focal * rec.camera.width) / width);
  const geo = locate(rec, ids, photos, params, rec.camera.width / width, rec.camera.height / height);
  const points = rec.points.map((q) => [...geo.transform(q.xyz), ...q.color]);
  const error = rec.points.reduce((s, q) => s + q.error, 0) / points.length;
  if (!Number.isFinite(error) || points.some((q) => !q.every(Number.isFinite)))
    throw Error('Không xác minh được mô hình.');
  const cameras = geo.views.map(({ index, center }) => ({ index, center }));
  const registered = new Set(cameras.map((v) => v.index));
  const warnings = ['Căn ảnh · ' + (params.ref.focal ? 'tiêu cự khai báo' : 'tiêu cự tự tính') + '.'];
  if (!geo.passed) warnings.push('Sai số mốc vượt ngưỡng 0,5 m. Đã chặn tạo bản đồ.');
  if (geo.fit.mode === 'gps')
    warnings.push('Định vị GPS sơ bộ. Sai số hiển thị là độ khớp tâm ảnh, chưa có điểm kiểm độc lập.');
  const model = new File(
    [new Uint8Array(zipSync(toColmapBinary(rec, features), { level: 0 }))],
    'sparse.zip',
  );
  const overlaps = new Map<number, number>();
  for (const point of rec.points) {
    const track = point.track.map((t) => t[0]).sort((a, b) => a - b);
    for (let i = 0; i < track.length; i++)
      for (let j = i + 1; j < Math.min(track.length, i + 12); j++) {
        const key = track[i] * ids.length + track[j];
        overlaps.set(key, (overlaps.get(key) ?? 0) + 1);
      }
  }
  const shared: [number, number, number][] = Array.from(overlaps, ([k, n]) => [
    ids[Math.floor(k / ids.length)],
    ids[k % ids.length],
    n,
  ]);
  return {
    pairs: shared,
    strip: Number.isInteger(p.tile) ? Math.max(64, Math.min(768, p.tile)) : 256,
    dense: undefined as Dense | undefined,
    geo,
    points,
    model,
    camera: rec.camera,
    summary: {
      registered: cameras.length,
      cameras,
      total: photos.length,
      unregistered: photos.flatMap((_, i) => (registered.has(i) ? [] : [i])),
      warnings,
      fit: geo.fit,
      ties: points.length,
      error,
      config: {
        mode: p.mode,
        threads,
        memoryMiB: p.ram * 1024,
        side,
        pairs: p.pairs,
        acceleration: { device: 'Trình duyệt', extraction: 'WASM', matching, reason },
      },
    },
  };
}
export type Model = Awaited<ReturnType<typeof align>>;
export async function processBrowser(
  photos: Photo[],
  params: Params,
  phase: 'dense' | 'auto' | 'align' | 'dem' | 'ortho',
  saved: Snapshot | undefined,
  signal: AbortSignal,
  notify: Notify,
  previous?: Model,
) {
  const start = performance.now();
  signal.throwIfAborted();
  const model = previous ?? (await align(photos, params, signal, notify));
  const { summary, points, geo } = model;
  const report: Result & { version: number } = {
    version: 1,
    ...summary,
    config: { ...summary.config, stage: phase },
    warnings: [...summary.warnings],
    id: crypto.randomUUID(),
    project: saved?.id ?? crypto.randomUUID(),
    source: saved?.source ?? '',
    status: geo.passed ? 'complete' : 'rejected',
    colmap: '4.2.1-wasm',
    seconds: 0,
    resumed: !!previous,
    points: points.filter((_, i) => i % Math.ceil(points.length / 7000) === 0),
    files: {},
  };
  const files = new Map<string, File>();
  const header =
    'ply\nformat ascii 1.0\nelement vertex ' +
    points.length +
    '\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n';
  files.set('cloud.ply', new File([header, points.map((p) => p.join(' ')).join('\n'), '\n'], 'cloud.ply'));
  files.set('sparse.zip', model.model);
  const wantDense =
    phase === 'dense' ||
    phase === 'dem' ||
    phase === 'ortho' ||
    (phase === 'auto' && params.profile.stage === 'full');
  if (geo.passed && wantDense) {
    report.denseResumed = !!model.dense;
    const dense = (model.dense ??= await measure(model, photos, signal, notify));
    report.dense = dense.count;
    report.densePairs = dense.pairs;
    report.points = dense.sample;
    files.set('cloud.ply', dense.cloud);
    if (geo.fit.epsg) {
      await surface(
        model,
        photos,
        phase === 'ortho' || (phase === 'auto' && params.profile.outputs.includes('ortho')),
        signal,
        notify,
        report,
        files,
      );
    }
  }
  notify({ label: 'Xác minh tệp kết quả', percent: 99 });
  for (const [name, file] of files) {
    if (file.size < 32 * 1024 * 1024) {
      report.files[name] = await hash(file);
      continue;
    }
    const digest = sha256.create();
    for (let i = 0; i < file.size; i += 8388608) {
      signal.throwIfAborted();
      digest.update(new Uint8Array(await file.slice(i, i + 8388608).arrayBuffer()));
    }
    report.files[name] = bytesToHex(digest.digest());
  }
  report.seconds = Math.round((performance.now() - start) / 10) / 100;
  files.set('report.json', new File([JSON.stringify(report)], 'report.json', { type: 'application/json' }));
  signal.throwIfAborted();
  const run: Run = { report, files, local: false, webOrtho: files.has('ortho.tif') };
  return { run, model };
}
