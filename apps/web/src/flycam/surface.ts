// @ts-expect-error Delaunator 5 ships JavaScript without declarations.
import Delaunator from 'delaunator';
import type { Model } from './browser';
import type { Photo } from './photos';
import type { Result } from './results';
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

function quantile(x: number[], q: number) {
  const ordered = x.sort((a, b) => a - b);
  return ordered[Math.floor((ordered.length - 1) * q)];
}
function interpolate(points: number[][], size: number) {
  const left = quantile(
      points.map((p) => p[0]),
      0.005,
    ),
    right = quantile(
      points.map((p) => p[0]),
      0.995,
    );
  const bottom = quantile(
      points.map((p) => p[1]),
      0.005,
    ),
    top = quantile(
      points.map((p) => p[1]),
      0.995,
    );
  const gsd = Math.max(right - left, top - bottom) / size;
  if (!(gsd > 0 && right > left && top > bottom)) throw Error('Bề mặt chưa đủ chiều rộng và chiều dài.');
  const width = Math.ceil((right - left) / gsd),
    height = Math.ceil((top - bottom) / gsd);
  const grid = { left, top, gsd, width, height };
  const z = new Float32Array(width * height).fill(-9999);
  const xy = points.map(([x, y]) => [(x - left) / gsd - 0.5, (top - y) / gsd - 0.5]);
  const triangles: Uint32Array = Delaunator.from(xy).triangles;
  const maxEdge = Math.min(size / 4, 9 * Math.sqrt((width * height) / points.length));
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i],
      b = triangles[i + 1],
      c = triangles[i + 2];
    const [x0, y0] = xy[a],
      [x1, y1] = xy[b],
      [x2, y2] = xy[c];
    const dx = x1 - x0,
      dy = y1 - y0,
      ex = x2 - x0,
      ey = y2 - y0,
      det = dx * ey - dy * ex;
    if (!det || Math.max(Math.hypot(dx, dy), Math.hypot(ex, ey), Math.hypot(dx - ex, dy - ey)) > maxEdge)
      continue;
    const xMin = Math.max(0, Math.ceil(Math.min(x0, x1, x2))),
      xMax = Math.min(width - 1, Math.max(x0, x1, x2));
    const yMin = Math.max(0, Math.ceil(Math.min(y0, y1, y2))),
      yMax = Math.min(height - 1, Math.max(y0, y1, y2));
    for (let y = yMin; y <= yMax; y++)
      for (let x = xMin; x <= xMax; x++) {
        const u = ((x - x0) * ey - (y - y0) * ex) / det,
          v = ((y - y0) * dx - (x - x0) * dy) / det;
        if (u >= 0 && v >= 0 && u + v <= 1)
          z[y * width + x] = points[a][2] * (1 - u - v) + points[b][2] * u + points[c][2] * v;
      }
  }
  return { grid, z };
}

export async function surface(
  model: Model,
  photos: Photo[],
  ortho: boolean,
  signal: AbortSignal,
  notify: (p: Progress) => void,
  report: Result,
  files: Map<string, File>,
) {
  notify({ label: 'Nội suy bề mặt từ điểm liên kết', percent: 76 });
  await new Promise((r) => setTimeout(r, 0));
  signal.throwIfAborted();
  const { grid, z } = interpolate(model.points, Math.min(report.config.side, 1600));
  const { width, height, left, top, gsd } = grid;
  const out = new OffscreenCanvas(width, height),
    ctx = out.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const epsg = report.fit.epsg!;
  async function save(name: string, values: Float32Array | Uint8ClampedArray) {
    ctx.putImageData(img, 0, 0);
    files.set(name + '.png', new File([await out.convertToBlob()], name + '.png', { type: 'image/png' }));
    files.set(name + '.tif', tiff(grid, epsg, values, name + '.tif'));
  }
  let low = Infinity,
    high = -Infinity,
    valid = 0;
  for (const v of z)
    if (v !== -9999) {
      low = Math.min(v, low);
      high = Math.max(v, high);
      valid++;
    }
  if (!valid) throw Error('Chưa đủ điểm để nội suy bề mặt.');
  report.grid = grid;
  report.dsmRange = [low, high];
  report.coverage = valid / z.length;
  report.warnings.push(
    'Bản xem trước từ điểm thưa. Vùng trống thiếu dữ liệu. Không dùng để đo đạc chính thức.',
  );
  for (let i = 0; i < z.length; i++)
    if (z[i] !== -9999) {
      const f = (z[i] - low) / Math.max(0.001, high - low);
      img.data[4 * i] = 25 + 210 * f;
      img.data[4 * i + 1] = 104 + 105 * f;
      img.data[4 * i + 2] = 160 - 94 * f;
      img.data[4 * i + 3] = 255;
    }
  await save('dsm', z);
  if (!ortho) return;
  img.data.fill(0);
  const weights = new Float32Array(z.length);
  const {
    camera: cam,
    geo: { views },
  } = model;
  const frame = new OffscreenCanvas(cam.width, cam.height),
    source = frame.getContext('2d', { willReadFrequently: true })!;
  for (const [i, v] of views.entries()) {
    signal.throwIfAborted();
    notify({ label: 'Tạo Ortho · ' + (i + 1) + '/' + views.length, percent: 80 + (18 * i) / views.length });
    const bitmap = await createImageBitmap(photos[v.index].file);
    try {
      source.drawImage(bitmap, 0, 0, cam.width, cam.height);
    } finally {
      bitmap.close();
    }
    const colors = source.getImageData(0, 0, cam.width, cam.height).data;
    const r = v.r.to1DArray(),
      [cx, cy, cz] = v.center;
    for (let j = 0; j < z.length; j++) {
      if (z[j] === -9999) continue;
      const dx = left + ((j % width) + 0.5) * gsd - cx,
        dy = top - (Math.floor(j / width) + 0.5) * gsd - cy,
        dz = z[j] - cz;
      const depth = dx * r[6] + dy * r[7] + dz * r[8];
      if (depth <= 0) continue;
      const u = cam.cx + ((dx * r[0] + dy * r[1] + dz * r[2]) * cam.focal) / depth;
      const y = cam.cy + ((dx * r[3] + dy * r[4] + dz * r[5]) * cam.focal) / depth;
      const w = Math.min(u, cam.width - u, y, cam.height - y) / depth;
      if (w <= weights[j]) continue;
      weights[j] = w;
      const k = 4 * (Math.floor(y) * cam.width + Math.floor(u));
      img.data[4 * j] = colors[k];
      img.data[4 * j + 1] = colors[k + 1];
      img.data[4 * j + 2] = colors[k + 2];
      img.data[4 * j + 3] = 255;
    }
  }
  if (!weights.some((w) => w > 0)) throw Error('Không có ảnh phủ bề mặt.');
  await save('ortho', img.data);
}
