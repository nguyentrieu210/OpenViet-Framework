import { sampleColor, tiff } from './quality';
import type { Camera } from 'colmap-wasm';
import type { Result } from './results';
// SPEC 116 FR-1166: image work off the main thread. Decoders resize each photo once and hand
// it to the row bands that need it; each band projects in camera order, so every cell keeps
// the same winner and colour.
type Grid = NonNullable<Result['grid']>;
export type Band = {
  kind: 'band';
  rows: [number, number];
  width: number;
  left: number;
  top: number;
  gsd: number;
  scale: number;
  base: [number, number];
  factor: number;
  demWidth: number;
  // DEM rows from zRow that the band can reach.
  z: Float32Array;
  zRow: number;
  cam: Camera;
  legacy: boolean;
  views: { order: number; r: number[]; center: number[]; file: File; box: number[] }[];
  // 256-cell tiles across the grid: restored ones and the last camera reaching each.
  across: number;
  done: Uint8Array;
  last: Int32Array;
  checkpoint: boolean;
  // One port per decoder; each listed view arrives once as resized RGBA.
  ports: MessagePort[];
};
export type Decode = {
  kind: 'decode';
  cam: Camera;
  legacy: boolean;
  // One port per band; each view lists the bands that project it.
  ports: MessagePort[];
  views: { order: number; file: File; bands: number[] }[];
};
export type Raster = {
  kind: 'raster';
  grid: Grid;
  epsg: number;
  name: string;
  values: Float32Array | Uint8ClampedArray<ArrayBuffer>;
};
export type Retiff = { kind: 'retiff'; png: Blob; grid: Grid; epsg: number };
const T = 256;
const post =self.postMessage.bind(self) as (v: unknown, t?: Transferable[]) => void;

async function shrink({ file, side }: { file: Blob; side: number }) {
  const image = await createImageBitmap(file);
  try {
    const { width, height } = image,
      scale = side / Math.max(width, height);
    if (scale >= 1) return { width, height, data: file };
    const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { width, height, data: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.96 }) };
  } finally {
    image.close();
  }
}

// Resize a photo exactly as the projection used to, then hand it over. At most one photo
// per decoder waits in each band worker, which acknowledges each one after use.
async function decode({ cam, legacy, ports, views }: Decode) {
  const frame = new OffscreenCanvas(cam.width, cam.height),
    source = frame.getContext('2d', { willReadFrequently: true })!;
  // Reproduce interrupted legacy projections exactly, including their resize filter.
  if (!legacy) source.imageSmoothingQuality = 'high';
  let waiting = 0,
    wake = () => {};
  for (const port of ports)
    port.onmessage = () => {
      waiting--;
      wake();
    };
  for (const v of views) {
    const bitmap = await createImageBitmap(v.file);
    try {
      source.drawImage(bitmap, 0, 0, cam.width, cam.height);
    } finally {
      bitmap.close();
    }
    const colors = source.getImageData(0, 0, cam.width, cam.height).data;
    while (waiting) await new Promise<void>((r) => (wake = r));
    waiting = v.bands.length;
    // Every band gets its own buffer, moved: one copy here instead of a clone in each band.
    v.bands.forEach((b, i) => {
      const own = i === v.bands.length - 1 ? colors : colors.slice();
      ports[b].postMessage({ order: v.order, colors: own }, [own.buffer]);
    });
  }
  return { decoded: views.length };
}

async function band(m: Band) {
  const [r0, r1] = m.rows,
    { width, left, top, gsd, scale, cam, across, done, last, z, zRow, factor, demWidth, legacy } = m;
  // SPEC 116 T029: plain locals in the loop over every cell of every photo.
  const [baseWidth, baseHeight] = m.base,
    { focal, cx: u0, cy: v0, width: camWidth, height: camHeight } = cam;
  const out = new Uint8ClampedArray(4 * width * (r1 - r0)),
    weights = new Float32Array(width * (r1 - r0));
  const ready = new Map<number, { colors: Uint8ClampedArray; port: MessagePort }>();
  let wake = () => {};
  for (const port of m.ports)
    port.onmessage = ({ data }) => {
      ready.set(data.order, { colors: data.colors, port });
      wake();
    };
  const rowsOfTiles = [Math.floor(r0 / T), Math.ceil(r1 / T)];
  for (const v of m.views) {
    const [x0, x1, y0, y1] = v.box,
      ya = Math.max(y0, r0),
      yb = Math.min(y1, r1);
    const columns = [Math.floor(x0 / T), Math.floor((x1 - 1) / T)];
    while (!ready.has(v.order)) await new Promise<void>((r) => (wake = r));
    const { colors, port } = ready.get(v.order)!;
    ready.delete(v.order);
    const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = v.r,
      [cx, cy, cz] = v.center;
    for (let row = ya; row < yb; row++) {
      const ty = Math.floor(row / T),
        by = (row + 0.5) * scale,
        dy = top - (row + 0.5) * gsd - cy,
        zAt = (Math.floor(by / factor) - zRow) * demWidth;
      for (let tx = columns[0]; tx <= columns[1]; tx++) {
        if (done[ty * across + tx]) continue;
        for (let col = Math.max(x0, tx * T); col < Math.min(x1, tx * T + T); col++) {
          const j = (row - r0) * width + col;
          const bx = (col + 0.5) * scale;
          if (bx >= baseWidth || by >= baseHeight) continue;
          const elevation = z[zAt + Math.floor(bx / factor)];
          if (elevation === -9999) continue;
          const dx = left + (col + 0.5) * gsd - cx,
            dz = elevation - cz;
          const depth = dx * r20 + dy * r21 + dz * r22;
          if (depth <= 0) continue;
          const u = u0 + ((dx * r00 + dy * r01 + dz * r02) * focal) / depth;
          const y = v0 + ((dx * r10 + dy * r11 + dz * r12) * focal) / depth;
          const w = Math.min(u, camWidth - u, y, camHeight - y) / depth;
          if (w <= weights[j]) continue;
          weights[j] = w;
          if (legacy) {
            const k = 4 * (Math.floor(y) * camWidth + Math.floor(u));
            out[4 * j] = colors[k];
            out[4 * j + 1] = colors[k + 1];
            out[4 * j + 2] = colors[k + 2];
          } else sampleColor(colors, camWidth, camHeight, u, y, out, 4 * j);
          out[4 * j + 3] = 255;
        }
      }
    }
    // Done with this photo: its decoder may send the next one.
    port.postMessage(0);
    // No later camera reaches these tiles: they are final and can be saved.
    if (m.checkpoint)
      for (let ty = rowsOfTiles[0]; ty < rowsOfTiles[1]; ty++)
        for (let tx = 0; tx < across; tx++) {
          const t = ty * across + tx;
          if (last[t] !== v.order || done[t]) continue;
          const x = tx * T,
            w = Math.min(T, width - x),
            h = Math.min(T, r1 - ty * T);
          const rgba = new Uint8ClampedArray(4 * w * h);
          for (let row = 0; row < h; row++) {
            const k = 4 * ((ty * T - r0 + row) * width + x);
            rgba.set(out.subarray(k, k + 4 * w), 4 * w * row);
          }
          post({ event: 'tile', tile: t, rgba }, [rgba.buffer]);
        }
    post({ event: 'view' });
  }
  post({ band: out }, [out.buffer]);
}

async function raster({ grid, epsg, name, values }: Raster) {
  let rgba: Uint8ClampedArray<ArrayBuffer>,
    low = Infinity,
    high = -Infinity,
    valid = 0;
  if (values instanceof Float32Array) {
    for (const v of values)
      if (v !== -9999) {
        low = Math.min(v, low);
        high = Math.max(v, high);
        valid++;
      }
    if (!valid) throw Error('Không có cao độ tin cậy.');
    rgba = new Uint8ClampedArray(4 * values.length);
    for (let i = 0; i < values.length; i++)
      if (values[i] !== -9999) {
        const f = (values[i] - low) / Math.max(0.001, high - low);
        rgba[4 * i] = 25 + 210 * f;
        rgba[4 * i + 1] = 104 + 105 * f;
        rgba[4 * i + 2] = 160 - 94 * f;
        rgba[4 * i + 3] = 255;
      }
  } else {
    rgba = values;
    for (let i = 3; i < rgba.length && !valid; i += 4) if (rgba[i]) valid = 1;
    if (!valid) throw Error('Không có ảnh phủ bề mặt.');
  }
  const canvas = new OffscreenCanvas(grid.width, grid.height);
  canvas.getContext('2d')!.putImageData(new ImageData(rgba, grid.width, grid.height), 0, 0);
  const png = new File([await canvas.convertToBlob()], name + '.png', { type: 'image/png' });
  return { png, tif: tiff(grid, epsg, values, name + '.tif'), low, high, valid };
}

// Saved results keep ortho.png only. Its pixels are opaque or fully transparent black, so
// they survive the premultiplied canvas exactly and the GeoTIFF comes back byte for byte.
async function retiff({ png, grid, epsg }: Retiff) {
  const bitmap = await createImageBitmap(png, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    if (bitmap.width !== grid.width || bitmap.height !== grid.height) throw Error('Ortho đã lưu không khớp lưới.');
    const ctx = new OffscreenCanvas(grid.width, grid.height).getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return { tif: tiff(grid, epsg, ctx.getImageData(0, 0, grid.width, grid.height).data, 'ortho.tif') };
  } finally {
    bitmap.close();
  }
}

self.onmessage = async ({
  data,
}: MessageEvent<Band | Decode | Raster | Retiff | { kind: 'shrink'; file: Blob; side: number }>) => {
  try {
    if (data.kind === 'shrink') post(await shrink(data));
    else if (data.kind === 'retiff') post(await retiff(data));
    else if (data.kind === 'raster') post(await raster(data));
    else if (data.kind === 'decode') post(await decode(data));
    else await band(data);
  } catch (e) {
    post({
      error:
        e instanceof RangeError
          ? 'Thiếu bộ nhớ trong trình duyệt. Chọn Tiết kiệm rồi chạy lại.'
          : e instanceof Error
            ? e.message
            : String(e),
    });
  }
};
