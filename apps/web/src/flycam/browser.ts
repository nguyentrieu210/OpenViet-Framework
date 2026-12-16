import { original, cameraFor } from './quality';
import { readPart, writePart, type Key } from './recovery';
import { Matrix } from 'ml-matrix';
import { measure, type Dense } from './dense';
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
  job?: Key,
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
          const part = 'cpu:' + i;
          const cached = await readPart<PairMatches>(job, part);
          if (cached) {
            out[i] = cached;
            onProgress(++done, pairs.length);
            continue;
          }
          signal.throwIfAborted();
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
          await writePart(job, part, out[i], 'Ghép điểm · ' + (done + 1) + '/' + pairs.length);
          onProgress(++done, pairs.length);
        }
      }),
    );
    return out;
  } finally {
    pool.forEach((w) => w.terminate());
  }
}

async function align(photos: Photo[], params: Params, signal: AbortSignal, notify: Notify, job?: Key) {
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
  for (let start = 0; start < ids.length; start = features.length) {
    const part = 'features:' + start;
    const cached = await readPart<{ width: number; height: number; batch: Features[] }>(job, part);
    if (cached) {
      width = cached.width;
      height = cached.height;
      features.push(...cached.batch);
      notify({
        label: 'Đã đọc điểm ' + features.length + '/' + ids.length,
        percent: 5 + (32 * features.length) / ids.length,
      });
      continue;
    }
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
    if (batch.length !== input.length) throw Error('Thiếu đặc trưng của một số ảnh.');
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
    await writePart(job, part, { width, height, batch }, 'Tìm điểm · ' + features.length + '/' + ids.length);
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
        const part = 'gpu:' + start;
        const cached = await readPart<PairMatches[]>(job, part);
        if (cached) {
          matches.push(...cached);
          status(matches.length, pairs.length);
          continue;
        }
        const chunk = pairs.slice(start, start + 24);
        const indices = [...new Set(chunk.flat())];
        const rows = await gpu.match(
          indices.map((i) => desc[i]),
          chunk.map(([a, b]) => [indices.indexOf(a), indices.indexOf(b)]),
        );
        const result = rows.map((m) => ({ ...m, a: indices[m.a], b: indices[m.b] }));
        matches.push(...result);
        await writePart(job, part, result, 'Ghép điểm · ' + matches.length + '/' + pairs.length);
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
  if (!matches) matches = await matchCPU(desc, pairs, threads, signal, status, job);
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
    denseSide: 0,
    geo: { fit: geo.fit, passed: geo.passed, views: geo.views },
    points,
    model,
    camera: rec.camera,
    originalSide: Math.max(width, height) as number | undefined,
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
type SavedModel = Omit<Model, 'geo' | 'dense'> & {
  views: { index: number; center: number[]; r: number[] }[];
  passed: boolean;
};
async function restoreModel(job?: Key) {
  const saved = await readPart<SavedModel>(job, 'aligned');
  if (!saved) return;
  const { views, passed, ...base } = saved;
  return {
    ...base,
    geo: {
      fit: base.summary.fit,
      passed,
      views: views.map((v) => ({ ...v, r: Matrix.from1DArray(3, 3, v.r) })),
    },
    dense: undefined,
  } as Model;
}
export async function processBrowser(
  photos: Photo[],
  params: Params,
  phase: 'dense' | 'auto' | 'align' | 'dem' | 'ortho',
  saved: Snapshot | undefined,
  signal: AbortSignal,
  notify: Notify,
  previous?: Model,
  job?: Key,
  completed = false,
  last?: Run,
) {
  const start = performance.now();
  signal.throwIfAborted();
  const existing = previous ?? (await restoreModel(job));
  if (completed) {
    const run = await readPart<Run>(job, 'result');
    if (!existing || !run) throw Error('Bản lưu thiếu kết quả.');
    run.files.set('sparse.zip', existing.model);
    if (run.report.dense) {
      const dense = await readPart<Pick<Dense, 'cloud'>>(job, 'dense');
      if (!dense?.cloud) throw Error('Thiếu tệp điểm dày đã lưu.');
      run.files.set('cloud.ply', dense.cloud);
    }
    return { model: existing, run };
  }
  const model = existing ?? (await align(photos, params, signal, notify, job));
  if (job && !existing) {
    const { geo, dense, ...base } = model;
    await writePart(
      job,
      'aligned',
      {
        ...base,
        passed: geo.passed,
        views: geo.views.map((v) => ({ ...v, r: v.r.to1DArray() })),
      } satisfies SavedModel,
      'Đã căn ảnh',
      ['features:', 'cpu:', 'gpu:'],
    );
  }
  signal.throwIfAborted();
  const { summary, points, geo } = model;
  const quality = params.profile.quality ?? original;
  // Earlier saves only recorded the reduced alignment camera. Recover the true
  // image extent before rescaling intrinsics, even after opening a completed job.
  if (!model.originalSide && (quality.dense || quality.ortho === 0) && geo.views.length) {
    const source = await createImageBitmap(photos[geo.views[0].index].file);
    model.originalSide = Math.max(source.width, source.height);
    source.close();
    signal.throwIfAborted();
  }
  const cam = cameraFor(model.camera, quality.dense, model.originalSide);
  if ((model.denseSide ?? 0) !== quality.dense) model.dense = undefined;
  model.denseSide = quality.dense;
  const report: Result & { version: number } = {
    version: 1,
    ...summary,
    config: {
      ...summary.config,
      stage: phase,
      quality,
      alignmentPixels: Math.max(model.camera.width, model.camera.height),
    },
    warnings: [...summary.warnings],
    id: crypto.randomUUID(),
    project: saved?.id ?? crypto.randomUUID(),
    source: saved?.source ?? '',
    status: geo.passed ? 'complete' : 'rejected',
    colmap: '4.2.1-wasm',
    seconds: 0,
    resumed: !!existing,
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
    if (job && !model.dense) {
      const cached = await readPart<Omit<Dense, 'z' | 'ground'> & { z?: Blob; ground?: Blob }>(job, 'dense');
      if (cached)
        model.dense = {
          ...cached,
          z: cached.z && new Float32Array(await cached.z.arrayBuffer()),
          ground: cached.ground && new Float32Array(await cached.ground.arrayBuffer()),
        };
    }
    report.denseResumed = !!model.dense;
    const dense = model.dense ?? (await measure(model, photos, signal, notify, job, cam));
    if (job && !report.denseResumed) {
      const pack = (v?: Float32Array) => v && new Blob([v.buffer as ArrayBuffer]);
      await writePart(
        job,
        'dense',
        { ...dense, z: pack(dense.z), ground: pack(dense.ground) },
        'Đã dựng điểm dày và lưới cao độ',
        ['pair:'],
      );
    }
    model.dense = dense;
    report.config.densePixels = Math.max(cam.width, cam.height);
    report.denseGsd = dense.grid?.gsd;
    report.dense = dense.count;
    report.densePairs = dense.pairs;
    report.denseEngines = dense.engines;
    report.points = dense.sample;
    files.set('cloud.ply', dense.cloud);
    if (geo.fit.epsg && phase !== 'dense') {
      const reuse = report.denseResumed ? (last ?? (await readPart<Run>(job, 'result'))) : undefined;
      await surface(
        model,
        photos,
        phase === 'ortho' || (phase === 'auto' && params.profile.outputs.includes('ortho')),
        signal,
        notify,
        report,
        files,
        job,
        cam,
        quality,
        reuse,
      );
    }
  }
  notify({ label: 'Xác minh tệp kết quả', percent: 99 });
  for (const [name, file] of files) report.files[name] = await hash(file, signal);
  report.seconds = Math.round((performance.now() - start) / 10) / 100;
  files.set('report.json', new File([JSON.stringify(report)], 'report.json', { type: 'application/json' }));
  signal.throwIfAborted();
  const run: Run = { report, files, local: false, webOrtho: files.has('ortho.tif') };
  // Keep one copy of the potentially multi-gigabyte point cloud.
  const outputs = new Map(files);
  outputs.delete('sparse.zip');
  if (report.dense) outputs.delete('cloud.ply');
  await writePart(
    job,
    'result',
    { ...run, files: outputs },
    run.webOrtho
      ? 'Đã tạo Ortho'
      : files.has('dsm.tif')
        ? 'Đã tạo DEM'
        : report.dense
          ? 'Đã dựng điểm dày'
          : geo.passed
            ? 'Đã căn ảnh'
            : 'Cần kiểm tra mốc',
    ['ortho:'],
    true,
  );
  return { run, model };
}
