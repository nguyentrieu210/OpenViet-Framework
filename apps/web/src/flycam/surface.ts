import { hash } from './photos';
import { projectTerrain, terrain } from './dense';
import { readParts, writePart, type Key } from './recovery';
import type { Model } from './browser';
import type { Photo } from './photos';
import type { Result, Run } from './results';
import { cameraFor, scaledGrid, elevations, original, orthoBudget, type Quality } from './quality';
import type { Progress } from './desktop';
import { bandCache } from './atlas';
import { deformation } from './precision';
import type { Band, Decode, Raster, Surface } from './ortho.worker';

export type Shrunk = { width: number; height: number; data: Blob };
type Layer = { png: File; tif: File; low: number; high: number; valid: number };
// One request at a time per worker. Events (finished tiles, progress) come before the answer.
export function call<T>(
  worker: Worker,
  message: object,
  signal: AbortSignal,
  transfer: Transferable[] = [],
  onEvent?: (data: { event: string; tile?: number; rgba?: Uint8ClampedArray<ArrayBuffer> }) => void,
) {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.event) return onEvent?.(data);
      signal.removeEventListener('abort', abort);
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      signal.removeEventListener('abort', abort);
      reject(Error('Lỗi xử lý ảnh trong trình duyệt. Thử chế độ Tiết kiệm.'));
    };
    worker.postMessage(message, transfer);
  });
}
const T = 256;

export async function surface(
  model: Model,
  photos: Photo[],
  ortho: boolean,
  signal: AbortSignal,
  notify: (p: Progress) => void,
  report: Result & { coverageBefore?: number },
  files: Map<string, File>,
  job: Key | undefined,
  quality: Quality,
  lap: (stage: string) => void,
  previous?: Run,
  dropShown?: () => void,
) {
  signal.throwIfAborted();
  const { grid: originalGrid, z: heights, ground, coarsened } = model.dense!;
  if (!originalGrid || !heights) throw Error('Cần đám mây điểm dày đã định vị.');
  let base = originalGrid;
  let dem = scaledGrid(base, quality.dem);
  // Keep the reference blend by default. Never mix tiles from either method.
  const detailed = !!quality.detailed;
  const lens = model.summary.config.lens;
  const sensors = model.summary.config.sensorLenses;
  const precision = !detailed && quality.precision !== false;
  const ORTHO_ALGORITHM = detailed ? (lens ? 14 : 8) : precision ? 18 : lens ? 15 : 9;
  const epsg = report.fit.epsg!;
  let cache: Awaited<ReturnType<typeof bandCache>>;
  const pool: Worker[] = [];
  const worker = (k: number) =>
    (pool[k] ??= new Worker(new URL('./ortho.worker.ts', import.meta.url), { type: 'module' }));
  try {
    report.grid = dem;
    if (coarsened) report.warnings.push('Đã điều chỉnh kích thước ô theo bộ nhớ và kích thước ảnh trình duyệt hỗ trợ.');
    report.warnings.push('DTM ước tính từ bề mặt nhìn thấy. Không xác định được mặt đất dưới tán cây kín.');
    const layers = ['dsm.tif', 'dsm.png', 'dtm.tif', 'dtm.png'];
    const prior = previous?.report;
    const priorQuality = prior?.config.quality ?? original;
    let z: Float32Array;
    if (
      previous &&
      prior?.grid &&
      (ground || prior.recoveredMeasurements != null) &&
      prior.dsmRange &&
      prior.dtmRange &&
      priorQuality.dense === quality.dense &&
      priorQuality.dem === quality.dem &&
      prior.fit.epsg === epsg &&
      prior.grid.gsd === dem.gsd &&
      prior.grid.width === dem.width &&
      prior.grid.height === dem.height &&
      prior.grid.left === dem.left &&
      prior.grid.top === dem.top &&
      layers.every((file) => previous.files.has(file))
    ) {
      notify({ label: 'Dùng lại DEM đã tạo', percent: 85 });
      for (const name of layers) files.set(name, previous.files.get(name)!);
      report.dsmRange = prior.dsmRange;
      report.dtmRange = prior.dtmRange;
      report.coverage = prior.coverage;
      report.coverageBefore = (prior as typeof report).coverageBefore;
      report.demResumed = true;
      report.recoveredMeasurements = prior.recoveredMeasurements;
      // Cached exported heights never participate in the projection, even after a restart.
      z = !ortho
        ? heights
        : ground
          ? elevations(heights, base, quality.dem).slice()
          : await projectTerrain({ elevations: heights, base, factor: quality.dem }, signal);
    } else {
      notify({ label: 'Tạo DEM từ điểm dày', percent: 85 });
      // Legacy checkpoints already include the filtered surface and ground.
      const terrainData: {
        z: Float32Array;
        ground: Float32Array;
        before?: number;
        projection?: Float32Array;
        recovered?: number;
      } = ground
        ? { z: elevations(heights, base, quality.dem), ground: elevations(ground, base, quality.dem) }
        : await terrain({ elevations: heights, base, factor: quality.dem }, signal);
      z = terrainData.projection ?? terrainData.z.slice();
      report.recoveredMeasurements = terrainData.recovered;
      // SPEC 116 FR-1166: colour ramp, PNG and GeoTIFF in a worker.
      for (const [name, values] of [
        ['dsm', terrainData.z],
        ['dtm', terrainData.ground],
      ] as const) {
        const layer = await call<Layer>(
          worker(0),
          { kind: 'raster', grid: dem, epsg, name, values } satisfies Raster,
          signal,
        );
        if (name === 'dsm') {
          report.coverage = layer.valid / z.length;
          // SPEC 116 FR-1168: legacy checkpoints carry no hole fill.
          report.coverageBefore = (terrainData.before ?? layer.valid) / z.length;
          report.dsmRange = [layer.low, layer.high];
        } else report.dtmRange = [layer.low, layer.high];
        files.set(name + '.png', layer.png);
        files.set(name + '.tif', layer.tif);
      }
    }
    if (ortho && job && !report.demResumed) {
      const maps = new Map(layers.map((name) => [name, files.get(name)!] as const));
      await writePart(job, 'result', { report, files: maps, local: false }, 'Đã tạo DEM');
    }
    // SPEC 118 FR-1181: colour comes from the originals. Native cell = median depth of the scene
    // (as dense.worker.ts plan()) / original focal; the Settings dialog shows it in cm/px.
    const { views } = model.geo;
    const full = cameraFor(model.camera, model.originalSide!, model.originalSide);
    const median = (a: number[]) => a.sort((x, y) => x - y)[(a.length - 1) >> 1];
    const sample = model.points.filter((_, i) => i % Math.ceil(model.points.length / 500) === 0);
    const native =
      median(
        views.map(({ r, center: [cx, cy, cz] }) => {
          const [, , , , , , a, b, c] = r.to1DArray();
          return median(sample.map(([x, y, h]) => (x - cx) * a + (y - cy) * b + (h - cz) * c));
        }),
      ) / full.focal;
    report.config.nativeGsd = native;
    lap('dem');
    if (!ortho) return;
    if (z.length !== dem.width * dem.height) throw Error('Lưới chiếu không đầy đủ.');
    let low = Infinity,
      high = -Infinity;
    for (const value of z)
      if (value !== -9999) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    if (!Number.isFinite(low + high)) throw Error('Không có cao độ để chiếu ảnh.');
    const projectionRange = [low, high];
    // Keep an Ortho-only margin after recalibration moves the sparse percentiles.
    // Work in whole DEM cells so the original samples keep their world coordinates.
    let support: number[][] | undefined;
    if (precision && model.summary.config.rtkBundle) {
      support = model.points
        .filter((_, i) => i % Math.ceil(model.points.length / 30000) === 0)
        .map((p) => p.slice(0, 3));
      const margin = Math.ceil(Math.min(3, 0.015 * Math.max(dem.width, dem.height) * dem.gsd) / dem.gsd);
      const width = dem.width + 2 * margin,
        height = dem.height + 2 * margin;
      if (
        width * height <= 54000000 &&
        width * height <= 1.12 * dem.width * dem.height &&
        width * height * 16 < report.config.memoryMiB * 1048576 * 0.25
      ) {
        const extended = new Float32Array(width * height).fill(-9999);
        for (let row = 0; row < dem.height; row++)
          extended.set(z.subarray(row * dem.width, (row + 1) * dem.width), (row + margin) * width + margin);
        z = extended;
        const left = dem.left - margin * dem.gsd,
          top = dem.top + margin * dem.gsd;
        base = {
          ...base,
          left,
          top,
          width: base.width + 2 * margin * quality.dem,
          height: base.height + 2 * margin * quality.dem,
        };
        dem = { ...dem, width, height, left, top };
      }
      report.warnings.push(
        'Vùng biên ngoài DSM dùng độ cao ước tính và màu ảnh gốc. Kiểm tra phạm vi DSM trước khi đo ở biên.',
      );
    }
    report.config.orthoPixels = model.originalSide;
    // Cao, Cân bằng, Nhanh: the native cell ×1, ×2, ×4; 0 is the source-photo option before SPEC 118.
    const requested = native * (quality.ortho || 1);
    const threads = model.summary.config.threads;
    const budget = (frames?: number) =>
      orthoBudget(
        report.config.memoryMiB,
        threads,
        full,
        native,
        requested,
        base,
        frames,
        dem.width * dem.height,
        Infinity,
        detailed,
      );
    let first = budget(),
      { decoders } = first;
    // The Ortho grid for a cell, the camera colour is sampled from, the footprints and the band rows.
    const layout = (cell: number) => {
      const grid = scaledGrid(base, cell / base.gsd);
      const { width, height, left, top, gsd } = grid;
      // Photos shrink, with the high-quality filter, only for cells coarser than their pixels.
      const cam =
        gsd > native * 1.001 ? cameraFor(full, Math.round((Math.max(full.width, full.height) * native) / gsd)) : full;
      // Restrict back-projection to the footprint at both ends of the height range.
      const boxes = views.map((v) => {
        const r = v.r.to1DArray(),
          [cx, cy, cz] = v.center;
        const xs: number[] = [],
          ys: number[] = [];
        for (const height of projectionRange)
          for (const x of [-cam.cx, cam.width - cam.cx])
            for (const y of [-cam.cy, cam.height - cam.cy]) {
              const dx = r[0] * x + r[3] * y + r[6] * cam.focal,
                dy = r[1] * x + r[4] * y + r[7] * cam.focal,
                dz = r[2] * x + r[5] * y + r[8] * cam.focal;
              const k = (height - cz) / dz;
              if (!(k > 0 && Number.isFinite(k))) {
                xs.push(0, width);
                ys.push(0, grid.height);
                continue;
              }
              xs.push((cx + k * dx - left) / gsd);
              ys.push((top - cy - k * dy) / gsd);
            }
        return [
          Math.max(0, Math.floor(Math.min(...xs))),
          Math.min(width, Math.ceil(Math.max(...xs))),
          Math.max(0, Math.floor(Math.min(...ys))),
          Math.min(grid.height, Math.ceil(Math.max(...ys))),
        ];
      });
      // SPEC 116 FR-1166: projection runs in row bands of whole tiles.
      const down = Math.ceil(height / T),
        lanes = Math.max(1, Math.min(down, threads - decoders));
      const rows = Array.from({ length: lanes }, (_, k) => [
        Math.floor((down * k) / lanes) * T,
        Math.min(height, Math.floor((down * (k + 1)) / lanes) * T),
      ]);
      // SPEC 118 FR-1181: the photo part a band needs, from the corners of its footprint rows at both
      // ends of the height range, two pixels wider for the bilinear neighbours.
      const crop = (order: number, r0: number, r1: number) => {
        const lens = sensors?.[views[order].index] ?? model.summary.config.lens;
        const r = views[order].r.to1DArray(),
          [cx, cy, cz] = views[order].center,
          [x0, x1, y0, y1] = boxes[order];
        const us: number[] = [],
          vs: number[] = [];
        for (const height of projectionRange)
          for (const col of [x0, x1])
            for (const row of [Math.max(y0, r0), Math.min(y1, r1)]) {
              const dx = left + col * gsd - cx,
                dy = top - row * gsd - cy,
                dz = height - cz;
              const depth = dx * r[6] + dy * r[7] + dz * r[8];
              if (!(depth > 0)) return [0, 0, cam.width, cam.height];
              us.push(cam.cx + ((dx * r[0] + dy * r[1] + dz * r[2]) * cam.focal) / depth);
              vs.push(cam.cy + ((dx * r[3] + dy * r[4] + dz * r[5]) * cam.focal) / depth);
            }
        // Conservative Brown displacement over the normalised sensor.
        const pad =
          2 +
          (lens
            ? Math.ceil(
                Math.max(cam.width, cam.height) *
                  (0.25 * Math.abs(lens.k1) +
                    0.125 * Math.abs(lens.k2) +
                    Math.abs(lens.p1) +
                    Math.abs(lens.p2) +
                    0.5 * Math.abs(lens.skew)),
              )
            : 0);
        const u0 = Math.min(cam.width - 1, Math.max(0, Math.floor(Math.min(...us)) - pad)),
          v0 = Math.min(cam.height - 1, Math.max(0, Math.floor(Math.min(...vs)) - pad));
        return [
          u0,
          v0,
          Math.max(1, Math.min(cam.width, Math.ceil(Math.max(...us)) + pad) - u0),
          Math.max(1, Math.min(cam.height, Math.ceil(Math.max(...vs)) + pad) - v0),
        ];
      };
      // The most a photo's band parts add up to, in frames: a whole frame to every band for a footprint
      // seen up to the horizon, more than one frame for a footprint turned across the bands.
      const frames =
        Math.max(
          ...boxes.map(([x0, x1, y0, y1], order) =>
            x1 > x0 && y1 > y0
              ? rows.reduce((s, [r0, r1]) => {
                  const [, , w, h] = Math.max(y0, r0) < Math.min(y1, r1) ? crop(order, r0, r1) : [0, 0, 0, 0];
                  return s + w * h;
                }, 0)
              : 0,
          ),
        ) /
        (cam.width * cam.height);
      return { grid, cam, boxes, rows, crop, frames };
    };
    // The share of a frame does not depend on the source size: the first layout measures it for the
    // budget, and the layout is redone for a cell that changed.
    // shortcut: band edges move a little with the cell, so the share is approximate; measure again if Ortho runs over.
    let plan = layout(first.gsd);
    let final = budget(plan.frames);
    while (final.decoders < decoders) {
      decoders = final.decoders;
      plan = layout(first.gsd);
      final = orthoBudget(
        report.config.memoryMiB,
        threads,
        full,
        native,
        requested,
        base,
        plan.frames,
        dem.width * dem.height,
        decoders,
        detailed,
      );
    }
    const { source, edge, gsd: cell } = final;
    if (cell !== first.gsd) plan = layout(cell);
    const { grid, cam, boxes, rows, crop } = plan;
    const scale = cell / base.gsd;
    const cm = (m: number) => (m * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' cm/px';
    if (source < 1)
      report.warnings.push(
        'Đã thu nhỏ ảnh lấy màu Ortho theo bộ nhớ ' +
          report.config.memoryMiB +
          ' MiB: cạnh dài ' +
          Math.round(source * model.originalSide!) +
          ' px thay cho ' +
          model.originalSide +
          ' px.',
      );
    if (scale * base.gsd > requested * 1.001)
      report.warnings.push(
        'Đã nới ô Ortho theo ' +
          (cell > edge ? 'bộ nhớ ' + report.config.memoryMiB + ' MiB' : 'giới hạn 16.000 ô mỗi cạnh') +
          ': ' +
          cm(scale * base.gsd) +
          ' thay cho ' +
          cm(requested) +
          '.',
      );
    if (scale < quality.dem) report.warnings.push('Ortho có ô nhỏ hơn DEM. Độ chi tiết cao độ vẫn theo DEM.');
    report.orthoGrid = grid;
    // SPEC 118 T032, T038: the shown Ortho goes here, as the new one starts and not before, so old and new do not
    // pass Chrome's 2 GiB of in-memory Blobs together (research.md) and a run that stops earlier keeps it.
    dropShown?.();
    const { width, height, left, top, gsd } = grid;
    // SPEC 116 FR-1166: 256-cell tiles. A tile is final after the last camera reaching it;
    // autosave keeps final tiles only and an interrupted run recomputes the others.
    const across = Math.ceil(width / T),
      down = Math.ceil(height / T);
    const last = new Int32Array(across * down).fill(-1),
      done = new Uint8Array(across * down);
    for (const [i, [x0, x1, y0, y1]] of boxes.entries())
      if (x1 > x0 && y1 > y0)
        for (let ty = Math.floor(y0 / T); ty <= Math.floor((y1 - 1) / T); ty++)
          for (let tx = Math.floor(x0 / T); tx <= Math.floor((x1 - 1) / T); tx++) last[ty * across + tx] = i;
    const rect = (t: number) => {
      const x = (t % across) * T,
        y = Math.floor(t / across) * T;
      return [x, y, Math.min(T, width - x), Math.min(T, height - y)];
    };
    const restored: [number, Uint8Array][] = [];
    const saved = await readParts<{
      width: number;
      height: number;
      tiles: number[];
      data: Blob;
      algo?: number;
      digest?: string;
    }>(job, 'ortho:tiles:');
    // SPEC 118 FR-1182: tiles of another algorithm (3: the FR-1183 projection surface; 4: FR-1184 occlusion
    // and FR-1185 block labels and blending; 5: cells no photo sees filled, T035; 6: wider feather; 7: limit projection slope) are dropped and Ortho starts
    // over on the same DEM.
    const fresh = saved.every((part) => part.algo === ORTHO_ALGORITHM);
    if (!fresh) notify({ label: 'Ortho tính lại theo cách mới', percent: 86 });
    for (const part of fresh ? saved : []) {
      const ok =
        part.width === width &&
        part.height === height &&
        part.tiles.every((t) => Number.isInteger(t) && t >= 0 && t < done.length && !done[t]) &&
        part.tiles.reduce((s, t) => s + 4 * rect(t)[2] * rect(t)[3], 0) === part.data.size;
      if (!ok) throw Error('Vùng ảnh lưu bị hỏng.');
      if ((part.digest || ORTHO_ALGORITHM === 18) && part.digest !== (await hash(part.data, signal))) {
        notify({ label: 'Tính lại nhóm ô lưu không khớp', percent: 86 });
        continue;
      }
      const bytes = new Uint8Array(await part.data.arrayBuffer());
      let at = 0;
      for (const t of part.tiles) {
        const [, , w, h] = rect(t);
        restored.push([t, bytes.subarray(at, (at += 4 * w * h))]);
        done[t] = 1;
      }
    }
    if (restored.length)
      notify({ label: 'Khôi phục Ortho · ' + restored.length + '/' + done.length + ' ô', percent: 86 });
    // SPEC 118 FR-1183: Ortho projects onto its own surface from the DSM heights, filled where the
    // footprints reach; the DSM and DTM written above stay as they are.
    const ratio = scale / quality.dem;
    const demBoxes = boxes.map(([x0, x1, y0, y1]) => [
      Math.floor(x0 * ratio),
      Math.ceil(x1 * ratio),
      Math.floor(y0 * ratio),
      Math.ceil(y1 * ratio),
    ]);
    const orientations = views.map((v) => v.r.to1DArray());
    // SPEC 118 FR-1185: blocks of about 30 cm, labelled on the whole grid before any tile, from the surface and
    // the cameras only, so restored tiles cannot change the colour of the others.
    const block = Math.max(1, Math.round(0.3 / gsd)),
      columns = Math.ceil(width / block);
    if (fresh && !restored.length)
      notify({ label: precision ? 'Kiểm tra biến dạng và tối ưu đường nối' : 'Phân tích vùng chồng ảnh', percent: 86 });
    const {
      z: projection,
      labels,
      analysis,
    } = await call<{
      z: Float32Array;
      labels: Uint16Array;
      analysis?: Awaited<ReturnType<typeof import('./precision').refine>>;
    }>(
      worker(0),
      {
        kind: 'surface',
        edits: quality.edits,
        indices: views.map((v) => v.index),
        support,
        precision,
        gpu: report.config.gpuRequested,
        memory: report.config.memoryMiB,
        thumbs: views.map((v) => photos[v.index].thumb),
        detailed,
        z,
        width: dem.width,
        height: dem.height,
        gsd: dem.gsd,
        boxes: demBoxes,
        left,
        top,
        ortho: { width, height, gsd },
        block,
        views: views.map((v, i) => ({ r: orientations[i], center: v.center, box: boxes[i], dem: demBoxes[i] })),
        cam,
      } satisfies Surface,
      signal,
    );
    if (!analysis && precision)
      report.warnings.push('Thiếu bộ nhớ cho phân tích ảnh chồng. Chỉ áp dụng hiệu chỉnh hình học và chuyển màu mềm.');
    if (analysis) {
      report.config.atlas = analysis.stats;
      const map = analysis.qa.slice();
      if (precision) {
        let high = 0;
        for (let i = 0; i < labels.length; i++) {
          const x = ((i % columns) + 0.5) * block * gsd,
            y = (Math.floor(i / columns) + 0.5) * block * gsd;
          const col = Math.floor(x / dem.gsd),
            row = Math.floor(y / dem.gsd);
          const k = row * dem.width + col,
            view = views[labels[i] - 1];
          let risk = 1;
          if (
            view &&
            col > 0 &&
            row > 0 &&
            col < dem.width - 1 &&
            row < dem.height - 1 &&
            z[k] !== -9999 &&
            projection[k] !== -9999
          ) {
            const [a, b, c] = view.center;
            const strain = Math.abs(
              ((left + x - a) * (projection[k + 1] - projection[k - 1]) +
                (top - y - b) * (projection[k - dem.width] - projection[k + dem.width])) /
                (2 * dem.gsd * Math.max(0.01, c - projection[k])),
            );
            risk = Math.min(1, Math.max(strain * 2, Math.abs(z[k] - projection[k]) / 2, map[i * 3] < 2 ? 0.85 : 0));
          }
          map[i * 3 + 2] = Math.round(risk * 255);
          if (risk >= 0.75) high++;
        }
        report.config.riskFraction = high / labels.length;
      }
      files.set('ortho.quality', new File([map.buffer], 'ortho.quality'));
    }
    report.config.deformation = deformation(projection, dem, views, labels, columns, block * gsd);
    report.config.sourceBlock = block;
    files.set('ortho.sources', new File([labels.slice().buffer], 'ortho.sources'));
    // SPEC 118 SC-1184: the labels for ortho_quality.py --labels, on a page the e2e opens with ?orthoLabels only.
    if (new URLSearchParams(globalThis.location?.search).has('orthoLabels'))
      (globalThis as { flycamOrthoLabels?: object }).flycamOrthoLabels = { labels, columns, block, width, height };
    // SPEC 116 FR-1166: projection runs in row bands of whole tiles; each band takes the photos
    // reaching an unfinished tile of its rows, in camera order. Decoders resize each photo once.
    const lanes = rows.length;
    const bands = rows.map(([r0, r1]) => {
      const list = views.flatMap((v, order) => {
        const [x0, x1, y0, y1] = boxes[order];
        let needed = false;
        if (x1 > x0 && y1 > y0)
          for (let ty = Math.floor(Math.max(y0, r0) / T); ty * T < Math.min(y1, r1); ty++)
            for (let tx = Math.floor(x0 / T); tx * T < x1; tx++) needed ||= !done[ty * across + tx];
        return needed
          ? [
              {
                order,
                lens: sensors?.[v.index],
                r: orientations[order],
                center: v.center,
                file: photos[v.index].file,
                box: boxes[order],
              },
            ]
          : [];
      });
      return { r0, r1, list };
    });
    const queue = views.flatMap((v, order) => {
      const wanted = bands.flatMap((b, k) => (b.list.some((u) => u.order === order) ? [k] : []));
      const crops = wanted.map((k) => crop(order, bands[k].r0, bands[k].r1));
      return wanted.length
        ? [
            {
              order,
              file: photos[v.index].file,
              bands: wanted,
              crops,
              r: orientations[order],
              center: v.center,
              dem: demBoxes[order],
            },
          ]
        : [];
    });
    const channels = Array.from({ length: decoders }, () => bands.map(() => new MessageChannel()));
    const total = bands.reduce((s, b) => s + b.list.length, 0);
    let steps = 0,
      flushed = 0,
      sequence = fresh ? saved.length : 0,
      saving = Promise.resolve();
    const pending: [number, Uint8ClampedArray<ArrayBuffer>][] = [];
    // All at once and fail fast: a band waits for its photos from every decoder.
    if (lanes > 1 && width * height * 4 > report.config.memoryMiB * 1048576 * 0.1)
      cache = await bandCache(width * height * 4);
    const [parts] = await Promise.all([
      Promise.all(
        bands.map(({ r0, r1, list }, k) => {
          const zRow = Math.max(0, Math.floor(((r0 + 0.5) * scale) / quality.dem - 0.5)),
            zEnd = Math.min(dem.height, Math.floor(((r1 - 0.5) * scale) / quality.dem - 0.5) + 2);
          const slice = projection.slice(zRow * dem.width, Math.max(zRow, zEnd) * dem.width);
          const message: Band = {
            kind: 'band',
            precision,
            lens,
            qa: precision ? analysis?.qa : undefined,
            offsets: precision ? analysis?.offsets : undefined,
            detailed,
            rows: [r0, r1],
            width,
            left,
            top,
            gsd,
            scale,
            base: [base.width, base.height],
            factor: quality.dem,
            demWidth: dem.width,
            z: slice,
            zRow,
            cam,
            views: list,
            labels,
            block,
            columns,
            across,
            done,
            last,
            checkpoint: !!job,
            ports: channels.map((c) => c[k].port1),
          };
          return call<{ band: Uint8ClampedArray<ArrayBuffer> }>(
            worker(k),
            message,
            signal,
            [slice.buffer, ...message.ports],
            (e) => {
              if (e.event === 'tile') return pending.push([e.tile!, e.rgba!]);
              steps++;
              notify({
                label: 'Tạo Ortho · ' + Math.max(1, Math.round((views.length * steps) / total)) + '/' + views.length,
                percent: 86 + (12 * steps) / total,
              });
              // Final tiles every four photos per band, relaxed: they can be projected again.
              if (job && pending.length && steps - flushed >= 4 * lanes) {
                flushed = steps;
                const batch = pending.splice(0);
                saving = saving.then(async () => {
                  // The first new part replaces the parts of another algorithm.
                  const data = new Blob(batch.map(([, rgba]) => rgba));
                  const digest = await hash(data, signal);
                  const discard = fresh || sequence ? [] : ['ortho:'];
                  return writePart(
                    job,
                    'ortho:tiles:' + sequence++,
                    {
                      width,
                      height,
                      algo: ORTHO_ALGORITHM,
                      tiles: batch.map(([t]) => t),
                      data,
                      digest,
                    },
                    'Ortho · ' + Math.round((views.length * steps) / total) + '/' + views.length + ' ảnh',
                    discard,
                    false,
                    'relaxed',
                  );
                });
              }
            },
          ).then(({ band }) => (cache ? cache.put(k, band) : band));
        }),
      ),
      ...channels.map((c, d) => {
        const ports = c.map(({ port2 }) => port2);
        // SPEC 118 FR-1184: each decoder draws its photos' depth maps on its own surface copy, the last on this
        // thread's. Every copy is transferred, so the page keeps none; call() posts at once, so copies are cut first.
        const relief = d === decoders - 1 ? projection : projection.slice();
        return call(
          worker(lanes + d),
          {
            kind: 'decode',

            cam,
            ports,
            views: queue.filter((_, i) => i % decoders === d),
            z: relief,
            demWidth: dem.width,
            demGsd: dem.gsd,
            left,
            top,
          } satisfies Decode,
          signal,
          [...ports, relief.buffer],
        );
      }),
    ]);
    // Free decoder canvases, depth maps and blending arrays before PNG/TIFF export.
    pool.splice(0).forEach((w) => w.terminate());
    await saving;
    const image =
      parts.length === 1 && parts[0] instanceof Uint8ClampedArray
        ? parts[0]
        : new Uint8ClampedArray(4 * width * height);
    if (parts.length > 1)
      for (const [k, { r0 }] of bands.entries()) {
        signal.throwIfAborted();
        const part = parts[k];
        if (part instanceof Uint8ClampedArray) image.set(part, 4 * r0 * width);
        else
          for (let off = 0; off < part.size; off += 8388608)
            image.set(new Uint8Array(await part.slice(off, off + 8388608).arrayBuffer()), 4 * r0 * width + off);
      }
    if (cache) report.config.spillBytes = cache.bytes();
    parts.length = 0;
    for (const [t, rgba] of restored) {
      const [x, y, w, h] = rect(t);
      for (let row = 0; row < h; row++)
        image.set(rgba.subarray(4 * w * row, 4 * w * (row + 1)), 4 * ((y + row) * width + x));
    }
    const layer = await call<Layer>(
      worker(0),
      { kind: 'raster', grid, epsg, name: 'ortho', values: image } satisfies Raster,
      signal,
      [image.buffer],
    );
    report.config.orthoAlgorithm = ORTHO_ALGORITHM;
    files.set('ortho.png', layer.png);
    files.set('ortho.tif', layer.tif);
    lap('ortho');
  } finally {
    pool.forEach((w) => w.terminate());
    await cache?.close();
  }
}
