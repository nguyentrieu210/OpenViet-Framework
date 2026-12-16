import { terrain } from './dense';
import { readPart, writePart, type Key } from './recovery';
import type { Model } from './browser';
import type { Photo } from './photos';
import type { Result, Run } from './results';
import { cameraFor, sampleColor, scaledGrid, elevations, original, type Quality } from './quality';
import type { Camera } from 'colmap-wasm';
import type { Progress } from './desktop';

type Grid = NonNullable<Result['grid']>;
// Single-strip, pixel-is-area UTM GeoTIFF. Float32 with NoData or unassociated RGBA.
function tiff(g: Grid, epsg: number, pixels: Float32Array | Uint8ClampedArray, name: string) {
  const scalar = pixels instanceof Float32Array;
  const head = new ArrayBuffer(512),
    d = new DataView(head);
  const short = (pos: number, n: number) => d.setUint16(pos, n, true);
  const int = (pos: number, n: number) => d.setUint32(pos, n, true);
  short(0, 0x4949);
  short(2, 42);
  int(4, 8);
  let pos = 10;
  const tag = (id: number, type: number, count: number, value: number) => {
    short(pos, id);
    short(pos + 2, type);
    int(pos + 4, count);
    int(pos + 8, value);
    pos += 12;
  };
  tag(256, 4, 1, g.width);
  tag(257, 4, 1, g.height);
  tag(258, 3, scalar ? 1 : 4, scalar ? 32 : 256);
  tag(259, 3, 1, 1);
  tag(262, 3, 1, scalar ? 1 : 2);
  tag(273, 4, 1, 512);
  tag(277, 3, 1, scalar ? 1 : 4);
  tag(278, 4, 1, g.height);
  tag(279, 4, 1, pixels.byteLength);
  tag(284, 3, 1, 1);
  if (scalar) tag(339, 3, 1, 3);
  else tag(338, 3, 1, 2);
  tag(33550, 12, 3, 264);
  tag(33922, 12, 6, 288);
  tag(34735, 3, 20, 336);
  if (scalar) tag(42113, 2, 6, 376);
  short(8, (pos - 10) / 12);
  for (let k = 0; k < 4; k++) short(256 + 2 * k, 8);
  [g.gsd, g.gsd, 0, 0, 0, 0, g.left, g.top, 0].forEach((v, i) => d.setFloat64(264 + 8 * i, v, true));
  [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg, 3076, 0, 1, 9001].forEach((v, i) =>
    short(336 + 2 * i, v),
  );
  new Uint8Array(head, 376, 6).set(new TextEncoder().encode('-9999\0'));
  return new File(
    [head, new Uint8Array(pixels.buffer as ArrayBuffer, pixels.byteOffset, pixels.byteLength)],
    name,
    { type: 'image/tiff' },
  );
}

export async function surface(
  model: Model,
  photos: Photo[],
  ortho: boolean,
  signal: AbortSignal,
  notify: (p: Progress) => void,
  report: Result,
  files: Map<string, File>,
  job: Key | undefined,
  denseCam: Camera,
  quality: Quality,
  previous?: Run,
) {
  signal.throwIfAborted();
  const { grid: base, z: heights, ground, coarsened } = model.dense!;
  if (!base || !heights) throw Error('Cần đám mây điểm dày đã định vị.');
  const dem = scaledGrid(base, quality.dem);
  const epsg = report.fit.epsg!;
  function canvas(grid: Grid) {
    const out = new OffscreenCanvas(grid.width, grid.height);
    const ctx = out.getContext('2d')!;
    const img = ctx.createImageData(grid.width, grid.height);
    async function save(name: string, values: Float32Array | Uint8ClampedArray) {
      ctx.putImageData(img, 0, 0);
      files.set(name + '.png', new File([await out.convertToBlob()], name + '.png', { type: 'image/png' }));
      files.set(name + '.tif', tiff(grid, epsg, values, name + '.tif'));
    }
    return { img, save };
  }
  report.grid = dem;
  if (coarsened)
    report.warnings.push('Đã điều chỉnh kích thước ô theo bộ nhớ và kích thước ảnh trình duyệt hỗ trợ.');
  report.warnings.push('DTM ước tính từ bề mặt nhìn thấy. Không xác định được mặt đất dưới tán cây kín.');
  const layers = ['dsm.tif', 'dsm.png', 'dtm.tif', 'dtm.png'];
  const prior = previous?.report;
  const priorQuality = prior?.config.quality ?? original;
  let z: Float32Array;
  if (
    previous &&
    prior?.grid &&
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
    report.demResumed = true;
    // Only our in-session or checkpointed float GeoTIFF can reach this path.
    z = new Float32Array(await files.get('dsm.tif')!.slice(512).arrayBuffer());
    if (z.length !== dem.width * dem.height) throw Error('Lưới DEM lưu không đầy đủ.');
  } else {
    notify({ label: 'Tạo DEM từ điểm dày', percent: 85 });
    // Legacy checkpoints already include the filtered surface and ground.
    const terrainData = ground
      ? { z: elevations(heights, base, quality.dem), ground: elevations(ground, base, quality.dem) }
      : await terrain({ elevations: heights, base, factor: quality.dem }, signal);
    z = terrainData.z;
    const { img, save } = canvas(dem);
    for (const [name, values] of [
      ['dsm', z],
      ['dtm', terrainData.ground],
    ] as const) {
      signal.throwIfAborted();
      let low = Infinity,
        high = -Infinity,
        valid = 0;
      for (const v of values)
        if (v !== -9999) {
          low = Math.min(v, low);
          high = Math.max(v, high);
          valid++;
        }
      if (!valid) throw Error('Không có cao độ tin cậy.');
      if (name === 'dsm') {
        report.coverage = valid / z.length;
        report.dsmRange = [low, high];
      } else report.dtmRange = [low, high];
      img.data.fill(0);
      for (let i = 0; i < values.length; i++)
        if (values[i] !== -9999) {
          const f = (values[i] - low) / Math.max(0.001, high - low);
          img.data[4 * i] = 25 + 210 * f;
          img.data[4 * i + 1] = 104 + 105 * f;
          img.data[4 * i + 2] = 160 - 94 * f;
          img.data[4 * i + 3] = 255;
        }
      await save(name, values);
    }
  }
  if (!ortho) return;
  if (job && !report.demResumed) {
    const maps = new Map(layers.map((name) => [name, files.get(name)!] as const));
    await writePart(job, 'result', { report, files: maps, local: false }, 'Đã tạo DEM');
  }
  // The source-photo option can project more colour pixels than there are elevation cells.
  const cam = quality.ortho === 0 ? cameraFor(model.camera, 3200, model.originalSide) : denseCam;
  report.config.orthoPixels = Math.max(cam.width, cam.height);
  const requested = quality.ortho || denseCam.focal / cam.focal;
  const cells = Math.min(48000000, (report.config.memoryMiB * 1048576) / 72);
  const scale = Math.max(
    requested,
    Math.min(1, Math.sqrt((base.width * base.height) / cells)),
    base.width / 16000,
    base.height / 16000,
  );
  if (scale > requested * 1.001)
    report.warnings.push('Đã giảm độ phân giải Ortho theo bộ nhớ và giới hạn trình duyệt.');
  if (scale < quality.dem) report.warnings.push('Ortho có ô nhỏ hơn DEM. Độ chi tiết cao độ vẫn theo DEM.');
  const grid = scaledGrid(base, scale);
  report.orthoGrid = grid;
  const { width, height, left, top, gsd } = grid;
  const { img, save } = canvas(grid);
  const weights = new Float32Array(width * height);
  const { views } = model.geo;
  const frame = new OffscreenCanvas(cam.width, cam.height),
    source = frame.getContext('2d', { willReadFrequently: true })!;
  // Reproduce interrupted legacy projections exactly, including their resize filter.
  const legacy = !quality.dense && quality.ortho !== 0;
  if (!legacy) source.imageSmoothingQuality = 'high';
  for (const [i, v] of views.entries()) {
    signal.throwIfAborted();
    const key = 'ortho:' + i;
    const cached = await readPart<{ x: number; y: number; w: number; h: number; data: Blob }>(job, key);
    if (cached) {
      const { x, y, w, h, data } = cached;
      if (data.size !== 8 * w * h || x < 0 || y < 0 || x + w > width || y + h > height)
        throw Error('Vùng ảnh lưu bị hỏng.');
      const buffer = await data.arrayBuffer();
      const rgba = new Uint8Array(buffer, 0, 4 * w * h),
        score = new Float32Array(buffer, 4 * w * h);
      for (let row = 0; row < h; row++) {
        const k = (row + y) * width + x;
        img.data.set(rgba.subarray(4 * w * row, 4 * w * (row + 1)), 4 * k);
        weights.set(score.subarray(w * row, w * (row + 1)), k);
      }
      notify({
        label: 'Khôi phục Ortho · ' + (i + 1) + '/' + views.length,
        percent: 86 + (12 * i) / views.length,
      });
      continue;
    }
    notify({ label: 'Tạo Ortho · ' + (i + 1) + '/' + views.length, percent: 86 + (12 * i) / views.length });
    const bitmap = await createImageBitmap(photos[v.index].file);
    try {
      source.drawImage(bitmap, 0, 0, cam.width, cam.height);
    } finally {
      bitmap.close();
    }
    const colors = source.getImageData(0, 0, cam.width, cam.height).data;
    const r = v.r.to1DArray(),
      [cx, cy, cz] = v.center;
    // Restrict back-projection to the footprint at both ends of the height range.
    const xs: number[] = [],
      ys: number[] = [];
    for (const height of report.dsmRange!)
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
    const x0 = Math.max(0, Math.floor(Math.min(...xs))),
      x1 = Math.min(width, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))),
      y1 = Math.min(grid.height, Math.ceil(Math.max(...ys)));
    for (let row = y0; row < y1; row++)
      for (let col = x0; col < x1; col++) {
        const j = row * width + col;
        const bx = (col + 0.5) * scale,
          by = (row + 0.5) * scale;
        if (bx >= base.width || by >= base.height) continue;
        const elevation = z[Math.floor(by / quality.dem) * dem.width + Math.floor(bx / quality.dem)];
        if (elevation === -9999) continue;
        const dx = left + ((j % width) + 0.5) * gsd - cx,
          dy = top - (Math.floor(j / width) + 0.5) * gsd - cy,
          dz = elevation - cz;
        const depth = dx * r[6] + dy * r[7] + dz * r[8];
        if (depth <= 0) continue;
        const u = cam.cx + ((dx * r[0] + dy * r[1] + dz * r[2]) * cam.focal) / depth;
        const y = cam.cy + ((dx * r[3] + dy * r[4] + dz * r[5]) * cam.focal) / depth;
        const w = Math.min(u, cam.width - u, y, cam.height - y) / depth;
        if (w <= weights[j]) continue;
        weights[j] = w;
        if (legacy) {
          const k = 4 * (Math.floor(y) * cam.width + Math.floor(u));
          img.data[4 * j] = colors[k];
          img.data[4 * j + 1] = colors[k + 1];
          img.data[4 * j + 2] = colors[k + 2];
        } else sampleColor(colors, cam.width, cam.height, u, y, img.data, 4 * j);
        img.data[4 * j + 3] = 255;
      }
    if (job && x1 > x0 && y1 > y0) {
      // Only the projected footprint changes in this pass. Replay the
      // footprints in camera order to preserve the exact blend and tie breaks.
      const w = x1 - x0,
        h = y1 - y0;
      const rgba = new Uint8Array(4 * w * h),
        score = new Float32Array(w * h);
      for (let row = 0; row < h; row++) {
        const k = (row + y0) * width + x0;
        rgba.set(img.data.subarray(4 * k, 4 * (k + w)), 4 * row * w);
        score.set(weights.subarray(k, k + w), row * w);
      }
      await writePart(
        job,
        key,
        { x: x0, y: y0, w, h, data: new Blob([rgba, score]) },
        'Ortho · ' + (i + 1) + '/' + views.length + ' ảnh',
      );
    }
  }
  if (!weights.some((w) => w > 0)) throw Error('Không có ảnh phủ bề mặt.');
  await save('ortho', img.data);
}
