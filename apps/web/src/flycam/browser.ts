import { original, cameraFor } from './quality';
import { readPart, writePart, type Key } from './recovery';
import { Matrix } from 'ml-matrix';
import { measure, type Dense } from './dense';
import {
  extractFeatures,
  reconstruct,
  SiftMatcher,
  exhaustivePairs,
  sequentialPairs,
  toColmapBinary,
  type Features,
  type PairMatches,
} from 'colmap-wasm';
import { zipSync } from 'fflate';
import { exifFocal, gpsPairs, strongest, type Photo } from './photos';
import { machine, type Params, type Snapshot } from './project';
import type { Result, Run } from './results';
import type { Progress } from './desktop';
import { optimizeRTK, applyRTK, sensorLenses } from './rtk';
import { adjust } from './bundle';
import { calibrate, locate } from './georef';
import { surface, call, type Shrunk } from './surface';
import type { Retiff } from './ortho.worker';

type Pair = [number, number];
type Notify = (progress: Progress) => void;
// SPEC 116 FR-1166: SHA-256 off the main thread. The dense worker already hashed its cloud.
async function digests(files: Map<string, File>, cloud: string | undefined, signal: AbortSignal) {
  const out: Record<string, string> = {};
  const worker = new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' });
  try {
    for (const [name, file] of files) {
      signal.throwIfAborted();
      out[name] =
        name === 'cloud.ply' && cloud
          ? cloud
          : await new Promise<string>((resolve, reject) => {
              const abort = () => reject(signal.reason);
              signal.addEventListener('abort', abort, { once: true });
              worker.onmessage = ({ data }) => {
                signal.removeEventListener('abort', abort);
                if (data.sum) resolve(data.sum);
                else reject(Error(data.error));
              };
              worker.onerror = (e) => {
                e.preventDefault();
                signal.removeEventListener('abort', abort);
                reject(Error('Không xác minh được tệp ' + name));
              };
              worker.postMessage(file);
            });
    }
    return out;
  } finally {
    worker.terminate();
  }
}
// SPEC 116 FR-1165: each worker receives an image's descriptors once; checkpoints
// cover 32 pairs in one relaxed transaction, since matches can be computed again.
async function matchCPU(
  desc: Uint8Array[],
  pairs: Pair[],
  count: number,
  signal: AbortSignal,
  onProgress: (n: number, total: number) => void,
  job?: Key,
) {
  const pool: Worker[] = [];
  const out: PairMatches[] = [],
    left: number[] = [],
    pending: number[] = [];
  let next = 0,
    done = 0;
  for (let start = 0; start < pairs.length; start += 32) {
    const size = Math.min(32, pairs.length - start);
    const cached = await readPart<PairMatches[]>(job, 'match:' + start);
    if (cached?.length === size) {
      cached.forEach((m, k) => (out[start + k] = m));
      done += size;
    } else for (let k = 0; k < size; k++) left.push(start + k);
    pending.push(cached?.length === size ? 0 : size);
  }
  if (done) onProgress(done, pairs.length);
  try {
    await Promise.all(
      Array.from({ length: Math.min(count, left.length) }, async () => {
        const worker = new Worker(new URL('./matcher.worker.ts', import.meta.url), { type: 'module' });
        pool.push(worker);
        const sent = new Set<number>();
        while (next < left.length) {
          signal.throwIfAborted();
          const i = left[next++],
            [a, b] = pairs[i];
          const cache = [a, b].filter((k) => !sent.has(k)).map((k) => (sent.add(k), [k, desc[k].slice()] as const));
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
            worker.postMessage(
              { a, b, cache },
              cache.map(([, d]) => d.buffer),
            );
          });
          onProgress(++done, pairs.length);
          const start = i - (i % 32);
          if (!--pending[start / 32])
            await writePart(
              job,
              'match:' + start,
              out.slice(start, start + 32),
              'Ghép điểm · ' + done + '/' + pairs.length,
              [],
              false,
              'relaxed',
            );
        }
      }),
    );
    return out;
  } finally {
    pool.forEach((w) => w.terminate());
  }
}

async function align(
  photos: Photo[],
  params: Params,
  signal: AbortSignal,
  notify: Notify,
  job: Key | undefined,
  lap: (stage: string) => void,
) {
  const p = params.profile;
  const ids = photos.flatMap((photo, i) => (!photo.unreadable && photo.duplicateOf == null ? [i] : []));
  if (ids.length < 3) throw Error('Cần thêm ảnh JPEG khác nhau có vùng chồng phủ.');
  if (!(
    Number.isInteger(p.side) &&
    p.side >= 320 &&
    p.side <= 12000 &&
    Number.isInteger(p.threads) &&
    p.threads > 0 &&
    Number.isInteger(p.ram) &&
    p.ram > 0
  ))
    throw Error('Kiểm tra cạnh ảnh, luồng và RAM.');
  const budget = machine(p);
  const threads = Math.min(budget.threads, ids.length);
  const side = Math.min(3200, p.side);
  const extraction = Math.min(threads, Math.max(1, Math.floor((budget.ram * 1024) / (side > 2000 ? 900 : 480))));
  if (p.lens && ['k1', 'k2', 'p1', 'p2', 'skew'].some((k) => !(Math.abs(p.lens![k as keyof typeof p.lens]) <= 1)))
    throw Error('Kiểm tra hệ số hiệu chỉnh camera.');
  const limit = p.mode === 'low' ? 1400 : p.mode === 'balanced' ? 2400 : 4096;
  const features: Features[] = [];
  let width = 0,
    height = 0;
  // SPEC 116 FR-1166: decode and shrink the originals in workers, not on the main thread.
  const shrinkers: Worker[] = [];
  // Resize and release each batch before decoding the next batch of originals.
  try {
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
      const chosen = ids.slice(start, start + extraction * 2);
      while (shrinkers.length < extraction)
        shrinkers.push(new Worker(new URL('./ortho.worker.ts', import.meta.url), { type: 'module' }));
      const shrunk: Shrunk[] = [];
      await Promise.all(
        shrinkers.map(async (worker, k) => {
          for (let n = k; n < chosen.length; n += extraction)
            shrunk[n] = await call<Shrunk>(
              worker,
              { kind: 'shrink', file: photos[chosen[n]].file, side, lens: p.lens },
              signal,
            );
        }),
      );
      const input = chosen.map((i, n) => {
        if (width && (width !== shrunk[n].width || height !== shrunk[n].height))
          throw Error('Chọn ảnh cùng kích thước và cùng máy ảnh.');
        width = shrunk[n].width;
        height = shrunk[n].height;
        return { name: i + '.jpg', data: shrunk[n].data };
      });
      const batch = await extractFeatures(input, {
        workers: extraction,
        signal,
        onProgress: (n) =>
          notify({
            label: 'Tìm điểm ' + (start + n) + '/' + ids.length,
            percent: 5 + (32 * (start + n)) / ids.length,
          }),
      });
      if (batch.length !== input.length) throw Error('Thiếu đặc trưng của một số ảnh.');
      for (const f of batch) {
        // SPEC 116 FR-1166: one photo per task; trimming a whole batch held the page 250 ms.
        await new Promise((r) => setTimeout(r));
        features.push(strongest(f, limit));
      }
      await writePart(job, part, { width, height, batch }, 'Tìm điểm · ' + features.length + '/' + ids.length);
    }
  } finally {
    shrinkers.forEach((w) => w.terminate());
  }
  lap('features');
  const located = p.pairs === 'sequence' ? gpsPairs(ids.map((i) => photos[i])) : undefined;
  const pairs =
    p.pairs === 'sequence' ? (located ?? sequentialPairs(ids.length, { window: 8 })) : exhaustivePairs(ids.length);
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
  lap('matching');
  notify({ label: 'Căn ảnh và bình sai trong trình duyệt', percent: 68 });
  let rec = await reconstruct(
    ids.map((i) => String(i).padStart(9, '0') + '.jpg'),
    features,
    matches,
    { signal },
  );
  signal.throwIfAborted();
  // Focals in original pixels: the report shows the estimate beside the focal in use.
  const px = (f: number) => Math.round((f * width) / rec.camera.width);
  const estimated = px(rec.camera.focal);
  let focalSource: 'user' | 'exif' | 'estimated' = 'estimated';
  const f35 = photos[ids[0]].focal35;
  if (params.ref.focal) {
    calibrate(rec, features, (params.ref.focal * rec.camera.width) / width);
    focalSource = 'user';
  } else if (f35 && ids.every((i) => photos[i].focal35 === f35)) {
    // shortcut: colmap-wasm 0.1.0 takes no initial focal, so the EXIF focal sets the depth scale of a
    // nadir flight like a declared focal; other flights keep the estimate. Pass it as the initial
    // focal once colmap-wasm accepts one (SPEC 116 T028). Over flat ground the estimate trades focal
    // for depth: 6926 px against the true 3600 px put the bench ground 37 m low.
    const trial = structuredClone(rec);
    try {
      calibrate(trial, features, (exifFocal(f35, width, height) * rec.camera.width) / width);
      rec = trial;
      focalSource = 'exif';
    } catch {
      /* keep the estimated focal */
    }
  }
  // Only automatically calibrate a fully registered, homogeneous fixed-RTK block.
  // No control markers, manually fixed focal or user weights enter this branch.
  let bySensor: ReturnType<typeof sensorLenses>;
  let fixed: Awaited<ReturnType<typeof optimizeRTK>>;
  if (
    params.ref.mode === 'gps' &&
    !p.gpsSigma &&
    !p.lens &&
    !params.ref.focal &&
    ids.length >= 8 &&
    ids.length <= 5000 &&
    rec.images.every((im) => im.registered) &&
    ids.every(
      (i) => photos[i].rtkSigma && photos[i].position?.altitude != null && photos[i].focal35 === photos[ids[0]].focal35,
    )
  ) {
    const base = locate(rec, ids, photos, params, rec.camera.width / width, rec.camera.height / height);
    const residuals = new Map(base.fit.cameras?.map((m) => [m.index, m]));
    const stations = base.views.map(({ index, center, r }) => {
      const e = residuals.get(index)!;
      return {
        center,
        rotation: r.to1DArray(),
        target: [center[0] - e.dx, center[1] - e.dy, center[2] - e.dz],
        sigma: photos[index].rtkSigma!,
      };
    });
    const xyz = new Float64Array(3 * rec.points.length);
    rec.points.forEach((q, i) => xyz.set(base.transform(q.xyz), 3 * i));
    fixed = await optimizeRTK(stations, xyz, rec.camera, rec.points, features, signal, (k) =>
      notify({ label: 'Bình sai RTK · lượt ' + (k + 1), percent: 68.5 + 0.07 * k }),
    );
    if (fixed) {
      bySensor = sensorLenses(
        fixed,
        ids.map((i) => photos[i].camera ?? 'unknown'),
        rec.points,
        features,
      );
      applyRTK(fixed, rec, features, bySensor);
    }
  }
  const solve =
    !fixed && p.selfCalibrate && !p.lens && !params.ref.focal ? await adjust(rec, features, signal) : undefined;
  if (solve) rec = solve.trial;
  const calibration = fixed ?? solve;
  const corrected = calibration ? { ...params, profile: { ...p, lens: calibration.lens } } : params;
  const geo = locate(rec, ids, photos, corrected, rec.camera.width / width, rec.camera.height / height, features);
  const points = rec.points.map((q) => [...geo.transform(q.xyz), ...q.color]);
  const error = rec.points.reduce((s, q) => s + q.error, 0) / points.length;
  if (!Number.isFinite(error) || points.some((q) => !q.every(Number.isFinite)))
    throw Error('Không xác minh được mô hình.');
  const cameras = geo.views.map(({ index, center, r }) => ({ index, center, rotation: r.to1DArray() }));
  const registered = new Set(cameras.map((v) => v.index));
  const focal = px(rec.camera.focal);
  const warnings = [
    'Căn ảnh · tiêu cự ' +
      { user: 'khai báo', exif: 'EXIF', estimated: 'tự tính' }[focalSource] +
      ' ' +
      focal +
      ' px' +
      (focal === estimated ? '' : ', tự tính ' + estimated + ' px') +
      '.',
  ];
  if (fixed)
    warnings.push(
      'Đã bình sai RTK theo độ chính xác tâm ảnh và hiệu chuẩn ống kính. Cần mốc độc lập để xác nhận độ chính xác bản đồ.',
    );
  if (p.gpsSigma && params.ref.mode !== 'relative')
    warnings.push(
      'Bình sai tâm ảnh · ' +
        geo.views.filter((v) => photos[v.index].rtkSigma).length +
        ' ảnh RTK có độ lệch chuẩn, các ảnh GPS khác dùng ' +
        p.gpsSigma +
        ' m.',
    );
  if (!geo.passed)
    warnings.push(
      geo.fit.mode === 'gps'
        ? 'Phạm vi căn ảnh co bất thường so với GPS. Đã chặn tạo bản đồ. Kiểm tra ảnh trùng, tuyến bay, GPS và thêm mốc đo.'
        : 'Sai số mốc vượt ngưỡng 0,5 m. Đã chặn tạo bản đồ.',
    );
  if (geo.fit.mode === 'gps')
    warnings.push('Định vị GPS sơ bộ. Sai số hiển thị là độ khớp tâm ảnh, chưa có điểm kiểm độc lập.');
  const model = new File([new Uint8Array(zipSync(toColmapBinary(rec, features), { level: 0 }))], 'sparse.zip');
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
        extraction,
        lens: corrected.profile.lens,
        calibration: calibration
          ? { before: calibration.before, after: calibration.after }
          : p.selfCalibrate
            ? null
            : undefined,
        rtkBundle: fixed ? true : undefined,
        sensorLenses: bySensor ? Object.fromEntries(ids.map((id, i) => [id, bySensor![i]])) : undefined,
        gpuRequested: p.accelerator !== 'cpu',
        camera: rec.camera,
        gpsSigma: p.gpsSigma,
        gcpSigma: p.gcpSigma,
        threads,
        memoryMiB: budget.ram * 1024,
        side,
        pairs: p.pairs,
        pairing: (p.pairs === 'all' ? 'all' : located ? 'gps' : 'sequence') as 'sequence' | 'gps' | 'all',
        matchedPairs: pairs.length,
        focalSource,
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
  dropShown?: () => void,
) {
  const start = performance.now();
  // SPEC 116 FR-1168: consecutive stage times that add up to report.seconds.
  const stages: { name: string; seconds: number }[] = [];
  let lapped = start;
  const lap = (name: string) => {
    const now = performance.now();
    stages.push({ name, seconds: Math.round(now - lapped) / 1000 });
    lapped = now;
  };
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
    const png = run.files.get('ortho.png');
    if (run.webOrtho && !run.files.has('ortho.tif') && png && run.report.orthoGrid) {
      const worker = new Worker(new URL('./ortho.worker.ts', import.meta.url), { type: 'module' });
      try {
        // SPEC 118 FR-1181: Deflate for results that measured the native cell; earlier ones stay uncompressed.
        const retiff: Retiff = {
          kind: 'retiff',
          png,
          grid: run.report.orthoGrid,
          epsg: run.report.fit.epsg!,
          deflate: !!run.report.config.nativeGsd,
        };
        const { tif } = await call<{ tif: File }>(worker, retiff, signal);
        run.files.set('ortho.tif', tif);
        // Deflate bytes follow this browser's zlib: report.json takes the rebuilt file's SHA-256.
        const sum = retiff.deflate && (await digests(new Map([['ortho.tif', tif]]), undefined, signal))['ortho.tif'];
        if (sum && sum !== run.report.files['ortho.tif']) {
          // Only a rebuild from the ortho.png bytes the report names is certified (FR-1181: a finished result stays).
          if (
            (await digests(new Map([['ortho.png', png]]), undefined, signal))['ortho.png'] !==
            run.report.files['ortho.png']
          )
            throw Error(
              'ortho.png đã lưu khác mã SHA-256 trong báo cáo nên không dựng lại được ortho.tif. Chạy lại Tạo Ortho.',
            );
          run.report.files['ortho.tif'] = sum;
          run.report.warnings.push(
            'ortho.tif được dựng lại trong trình duyệt này, khác từng byte bản đã lưu. report.json ghi SHA-256 mới.',
          );
          run.files.set(
            'report.json',
            new File([JSON.stringify(run.report)], 'report.json', { type: 'application/json' }),
          );
        }
      } finally {
        worker.terminate();
      }
    }
    return { model: existing, run };
  }
  const model = existing ?? (await align(photos, params, signal, notify, job, lap));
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
      ['features:', 'cpu:', 'gpu:', 'match:'],
    );
  }
  if (!existing) lap('align');
  signal.throwIfAborted();
  const { summary, points, geo } = model;
  const quality = params.profile.quality ?? original;
  // Earlier saves only recorded the reduced alignment camera. Recover the true
  // image extent before rescaling intrinsics, even after opening a completed job.
  // SPEC 118 FR-1181: Ortho always samples the originals.
  if (!model.originalSide && geo.views.length) {
    const source = await createImageBitmap(photos[geo.views[0].index].file);
    model.originalSide = Math.max(source.width, source.height);
    source.close();
    signal.throwIfAborted();
  }
  // Leave room for the point cloud, DEM, photo cache and the browser.
  const maxDense = Math.floor(Math.sqrt((summary.config.memoryMiB * 1048576) / 96));
  const cam = cameraFor(model.camera, Math.min(maxDense, quality.dense), model.originalSide);
  if ((model.denseSide ?? 0) !== quality.dense) model.dense = undefined;
  model.denseSide = quality.dense;
  const report: Result & { version: number; stages?: typeof stages } = {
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
  if (Math.min(quality.dense, model.originalSide ?? 0) > maxDense)
    report.warnings.push('Đã giảm cạnh ảnh dựng dày theo bộ nhớ xuống ' + maxDense + ' px.');
  const files = new Map<string, File>();
  const header =
    'ply\nformat ascii 1.0\nelement vertex ' +
    points.length +
    '\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n';
  files.set('cloud.ply', new File([header, points.map((p) => p.join(' ')).join('\n'), '\n'], 'cloud.ply'));
  files.set('sparse.zip', model.model);
  const wantDense =
    phase === 'dense' || phase === 'dem' || phase === 'ortho' || (phase === 'auto' && params.profile.stage === 'full');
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
    const dense = model.dense ?? (await measure(model, photos, signal, notify, cam));
    if (job && !report.denseResumed) {
      const pack = (v?: Float32Array) => v && new Blob([v.buffer as ArrayBuffer]);
      await writePart(
        job,
        'dense',
        { ...dense, z: pack(dense.z), ground: pack(dense.ground) },
        'Đã dựng điểm dày và lưới cao độ',
        ['pair:'],
      );
      // Let Chromium release the in-memory PLY before it creates the Ortho
      // Blobs. Only reuse the committed copy of this exact cloud.
      if (dense.cloud.size >= 256 * 1024 * 1024) {
        const savedCloud = await readPart<Pick<Dense, 'cloud' | 'hash'>>(job, 'dense');
        if (savedCloud?.hash === dense.hash && savedCloud?.cloud?.size === dense.cloud.size)
          dense.cloud = savedCloud.cloud;
      }
    }
    lap('dense');
    model.dense = dense;
    report.config.densePixels = Math.max(cam.width, cam.height);
    report.denseGsd = dense.grid?.gsd;
    report.dense = dense.count;
    report.densePairs = dense.pairs;
    report.observed = dense.observed;
    report.conflicts = dense.conflicts;
    report.extraPairs = dense.extraPairs;
    report.consistency = dense.consistency;
    report.denseEngines = dense.engines;
    report.points = dense.sample;
    files.set('cloud.ply', dense.cloud);
    if (geo.fit.epsg && phase !== 'dense') {
      const reuse = report.denseResumed ? (last ?? (await readPart<Run>(job, 'result'))) : undefined;
      const wantOrtho = phase === 'ortho' || (phase === 'auto' && params.profile.outputs.includes('ortho'));
      let current = quality;
      // Chromium may accept a Blob over its memory limit but fail the first read.
      // Retry only the projection, without mixing saved tiles of another grid.
      for (;;) {
        const retry = current !== quality;
        await surface(
          model,
          photos,
          wantOrtho,
          signal,
          notify,
          report,
          files,
          retry ? undefined : job,
          current,
          lap,
          retry ? { report, files, local: false } : reuse,
          retry ? undefined : dropShown,
        );
        if (!wantOrtho) break;
        try {
          for (const name of ['ortho.png', 'ortho.tif']) {
            signal.throwIfAborted();
            await files.get(name)!.slice(0, 1).arrayBuffer();
          }
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof DOMException) || error.name !== 'NotReadableError') throw error;
          if (current.ortho === 4)
            throw Error('Không đủ bộ nhớ xuất Ortho. Mở cửa sổ thường và giảm chất lượng điểm dày.');
          files.delete('ortho.png');
          files.delete('ortho.tif');
          current = { ...current, ortho: current.ortho === 2 ? 4 : 2 };
          report.config.quality = current;
          const label = 'Bộ nhớ xuất ảnh không đủ. Tạo lại Ortho với ô ×' + current.ortho + ', giữ nguyên DEM.';
          report.warnings.push(label);
          notify({ label, percent: 86 });
        }
      }
    }
  }
  notify({ label: 'Xác minh tệp kết quả', percent: 99 });
  if (report.registered < report.total)
    report.warnings.push('Thiếu ' + (report.total - report.registered) + ' ảnh đã căn. Kiểm tra độ phủ vùng biên.');
  if (report.error > 1)
    report.warnings.push('Sai số chiếu lại trung bình vượt 1 px. Kiểm tra tiêu cự và vùng chồng ảnh.');
  if (report.coverage !== undefined && report.coverage < 0.9)
    report.warnings.push('DEM phủ dưới 90% khung chữ nhật. Kiểm tra lỗ trống trong vùng đo.');
  report.files = await digests(
    files,
    model.dense?.cloud === files.get('cloud.ply') ? model.dense?.hash : undefined,
    signal,
  );
  lap('finalize');
  report.stages = stages;
  report.seconds = Math.round((lapped - start) / 10) / 100;
  files.set('report.json', new File([JSON.stringify(report)], 'report.json', { type: 'application/json' }));
  signal.throwIfAborted();
  const run: Run = { report, files, local: false, webOrtho: files.has('ortho.tif') };
  // Keep one copy of the potentially multi-gigabyte point cloud.
  const outputs = new Map(files);
  outputs.delete('sparse.zip');
  if (report.dense) outputs.delete('cloud.ply');
  // SPEC 116 FR-1166: ortho.tif holds the ortho.png pixels; reopening rebuilds it.
  if (run.webOrtho && report.orthoGrid) outputs.delete('ortho.tif');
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
