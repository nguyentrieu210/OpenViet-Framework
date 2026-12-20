import { mixConfidence, restoreDetail, exposure } from './radiometry';
import { warp, correct, type Lens } from './stereo';
import { inside, limitRays, refine, type Field } from './precision';
import { canopy } from './workstation';
import {
  readTiff,
  DEPTH_STEP,
  depthMap,
  heightAt,
  hidden,
  orthoLabels,
  projectionSurface,
  sampleColor,
  tiff,
  viewScore,
} from './quality';
import type { Camera } from 'colmap-wasm';
import type { Result } from './results';
// SPEC 116 FR-1166: image work off the main thread. Decoders resize each photo once and hand
// it to the row bands that need it; each band projects in camera order, so every cell gets
// the same colour whichever tiles were restored.
type Grid = NonNullable<Result['grid']>;
export type Band = {
  kind: 'band';
  precision?: boolean;
  lens?: Lens;
  qa?: Uint8Array;
  offsets?: number[][];
  detailed?: boolean;
  rows: [number, number];
  width: number;
  left: number;
  top: number;
  gsd: number;
  scale: number;
  base: [number, number];
  factor: number;
  demWidth: number;
  // Projection surface rows from zRow that the band can reach, with the neighbours bilinear needs.
  z: Float32Array;
  zRow: number;
  cam: Camera;
  views: { order: number; lens?: Lens; r: number[]; center: number[]; file: File; box: number[] }[];
  // SPEC 118 FR-1185: the photo of each block of `block` × `block` cells (orthoLabels), by rows of `columns`.
  labels: Uint16Array;
  block: number;
  columns: number;
  // 256-cell tiles across the grid: restored ones and the last camera reaching each.
  across: number;
  done: Uint8Array;
  last: Int32Array;
  checkpoint: boolean;
  // One port per decoder; each listed view arrives once as the resized RGBA part `crop` the band needs,
  // with its depth map (FR-1184).
  ports: MessagePort[];
};
export type Decode = {
  kind: 'decode';
  lens?: Lens;
  cam: Camera;
  // One port per band; each view lists the bands that project it and, per band, the photo part
  // [x, y, width, height] in `cam` pixels that its footprint reaches.
  ports: MessagePort[];
  views: {
    order: number;
    file: File;
    bands: number[];
    crops: number[][];
    r: number[];
    center: number[];
    dem: number[];
  }[];
  // SPEC 118 FR-1184: the projection surface the depth maps are drawn from; `dem`: a view's cells of it.
  z: Float32Array;
  demWidth: number;
  demGsd: number;
  left: number;
  top: number;
};
export type Raster = {
  kind: 'raster';
  grid: Grid;
  epsg: number;
  name: string;
  values: Float32Array | Uint8ClampedArray<ArrayBuffer>;
};
export type Retiff = { kind: 'retiff'; png: Blob; grid: Grid; epsg: number; deflate: boolean };
// SPEC 118 FR-1183: the projection surface from the DSM heights, on the DEM grid; boxes in DEM cells.
// FR-1185: then the block labels of the Ortho grid on it.
export type Surface = {
  kind: 'surface';
  edits?: import('./quality').Quality['edits'];
  indices: number[];
  support?: number[][];
  precision?: boolean;
  memory?: number;
  gpu?: boolean;
  thumbs?: (Blob | undefined)[];
  detailed?: boolean;
  z: Float32Array;
  width: number;
  height: number;
  gsd: number;
  boxes: number[][];
  left: number;
  top: number;
  ortho: { width: number; height: number; gsd: number };
  block: number;
  views: { r: number[]; center: number[]; box: number[]; dem: number[] }[];
  cam: Camera;
};
const T = 256;
const post = self.postMessage.bind(self) as (v: unknown, t?: Transferable[]) => void;

async function shrink({ file, side, lens }: { file: Blob; side: number; lens?: Lens }) {
  const image = await createImageBitmap(file);
  try {
    const { width, height } = image,
      scale = Math.min(1, side / Math.max(width, height));
    if (scale >= 1 && !lens) return { width, height, data: file };
    const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    correct(ctx, lens);
    return { width, height, data: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.96 }) };
  } finally {
    image.close();
  }
}

// Resize a photo to `cam` with the high-quality filter, then hand each band its part. At most one
// photo per decoder waits in each band worker, which acknowledges each one after use.
async function decode({ cam, ports, views, z, demWidth, demGsd, left, top }: Decode) {
  const frame = new OffscreenCanvas(cam.width, cam.height),
    source = frame.getContext('2d', { willReadFrequently: true })!;
  source.imageSmoothingQuality = 'high';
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
    // SPEC 118 FR-1181: every band gets its own part, moved, so photo memory does not grow with bands.
    const parts = v.crops.map(([x, y, w, h]) => source.getImageData(x, y, w, h).data);
    // SPEC 118 FR-1184: a copy of the photo's depth map goes with each part.
    const depth = depthMap(z, demWidth, demGsd, left, top, v.dem, v.r, v.center, cam);
    while (waiting) await new Promise<void>((r) => (wake = r));
    waiting = v.bands.length;
    v.bands.forEach((b, i) =>
      ports[b].postMessage({ order: v.order, colors: parts[i], crop: v.crops[i], depth }, [parts[i].buffer]),
    );
  }
  return { decoded: views.length };
}

async function band(m: Band) {
  const [r0, r1] = m.rows,
    { width, left, top, gsd, scale, cam, across, done, last, z, zRow, factor, demWidth, labels, block, columns } = m;
  // SPEC 116 T029: plain locals in the loop over every cell of every photo.
  const [baseWidth, baseHeight] = m.base,
    { focal, cx: u0, cy: v0, width: camWidth, height: camHeight } = cam,
    demRows = z.length / demWidth,
    blockRows = labels.length / columns,
    mapWidth = Math.ceil(camWidth / DEPTH_STEP);
  // SPEC 118 FR-1185: weights > 0 sum the label photos blended into a cell so far; < 0 is minus the rank of the
  // best other photo, whose colour stands where no label photo sees the cell: 2 + its score where it sees the
  // cell, its score where it only frames it (FR-1184, owner 19/12/2026: no cell inside a frame stays empty).
  const out = new Uint8ClampedArray(4 * width * (r1 - r0)),
    detail = m.detailed ? new Int8Array(3 * width * (r1 - r0)) : undefined,
    weights = new Float32Array(width * (r1 - r0)),
    color = new Uint8ClampedArray(4);
  const ready = new Map<
    number,
    { colors: Uint8ClampedArray; crop: number[]; depth: Float32Array; port: MessagePort }
  >();
  let wake = () => {};
  for (const port of m.ports)
    port.onmessage = ({ data }) => {
      ready.set(data.order, { colors: data.colors, crop: data.crop, depth: data.depth, port });
      wake();
    };
  const rowsOfTiles = [Math.floor(r0 / T), Math.ceil(r1 / T)];
  for (const v of m.views) {
    const [x0, x1, y0, y1] = v.box,
      ya = Math.max(y0, r0),
      yb = Math.min(y1, r1);
    const tiles = [Math.floor(x0 / T), Math.floor((x1 - 1) / T)];
    while (!ready.has(v.order)) await new Promise<void>((r) => (wake = r));
    const {
      colors,
      crop: [sx, sy, sw, sh],
      depth: map,
      port,
    } = ready.get(v.order)!;
    ready.delete(v.order);
    const offset = m.offsets?.[v.order];
    const lens = v.lens ?? m.lens;
    const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = v.r,
      [cx, cy, cz] = v.center,
      mine = v.order + 1;
    // SPEC 118 FR-1185 (plan.md): the photo's weight per block is the share of its label in the block's 7 × 7,
    // bilinear between block centres to the cells, so two photos blend across a seam.
    const bx0 = Math.max(0, Math.floor(x0 / block) - 1),
      by0 = Math.max(0, Math.floor(ya / block) - 1),
      bw = Math.max(0, Math.min(columns, Math.ceil(x1 / block) + 1) - bx0),
      share = new Float32Array(bw * Math.max(0, Math.min(blockRows, Math.ceil(yb / block) + 1) - by0));
    for (let i = 0; i < share.length; i++) {
      const sx = bx0 + (i % bw),
        sy = by0 + Math.floor(i / bw);
      let n = 0;
      for (let b = Math.max(0, sy - 3); b <= Math.min(blockRows - 1, sy + 3); b++)
        for (let a = Math.max(0, sx - 3); a <= Math.min(columns - 1, sx + 3); a++)
          if (labels[b * columns + a] === mine) n++;
      const id = sy * columns + sx;
      // Reduce the mixing width in disputed areas, retain continuous bilinear transitions.
      const lock = m.qa ? 0.85 * mixConfidence(m.qa[3 * id], m.qa[3 * id + 1], m.qa[3 * id + 2]) : 0;
      share[i] = ((1 - lock) * n) / 49 + lock * Number(labels[id] === mine);
    }
    for (let row = ya; row < yb; row++) {
      const ty = Math.floor(row / T),
        by = (row + 0.5) * scale,
        dy = top - (row + 0.5) * gsd - cy,
        zy = by / factor - zRow;
      const gy = Math.min(blockRows - 1, Math.max(0, (row + 0.5) / block - 0.5)),
        fy = gy - Math.floor(gy),
        above = (Math.floor(gy) - by0) * bw - bx0,
        below = (Math.min(blockRows - 1, Math.floor(gy) + 1) - by0) * bw - bx0;
      for (let tx = tiles[0]; tx <= tiles[1]; tx++) {
        if (done[ty * across + tx]) continue;
        for (let col = Math.max(x0, tx * T); col < Math.min(x1, tx * T + T); col++) {
          const j = (row - r0) * width + col;
          const gx = Math.min(columns - 1, Math.max(0, (col + 0.5) / block - 0.5)),
            fx = gx - Math.floor(gx),
            a = Math.floor(gx),
            b = Math.min(columns - 1, a + 1);
          const f =
            (share[above + a] * (1 - fx) + share[above + b] * fx) * (1 - fy) +
            (share[below + a] * (1 - fx) + share[below + b] * fx) * fy;
          // A label photo has coloured the cell and this one is not a label photo here.
          if (!f && weights[j] > 0) continue;
          const bx = (col + 0.5) * scale;
          if (bx >= baseWidth || by >= baseHeight) continue;
          // SPEC 118 FR-1183: bilinear height of the projection surface at the cell centre.
          const elevation = heightAt(z, demWidth, demRows, bx / factor, zy);
          if (elevation === -9999) continue;
          const dx = left + (col + 0.5) * gsd - cx,
            dz = elevation - cz;
          const depth = dx * r20 + dy * r21 + dz * r22;
          if (depth <= 0) continue;
          const u = u0 + ((dx * r00 + dy * r01 + dz * r02) * focal) / depth;
          const y = v0 + ((dx * r10 + dy * r11 + dz * r12) * focal) / depth;
          if (!(u >= 0 && u < camWidth && y >= 0 && y < camHeight)) continue;
          // SPEC 118 FR-1184: a nearer part of the surface hides the cell from this photo.
          const seen = !hidden(depth, map[Math.floor(y / DEPTH_STEP) * mapWidth + Math.floor(u / DEPTH_STEP)]);
          // Sample the original image once. Reject projections beyond the real
          // sensor, instead of extending a clamped border into missing ground.
          let rawU = u,
            rawY = y;
          if (lens) {
            const size = Math.max(camWidth, camHeight);
            const [a, b] = warp((u - camWidth / 2) / size, (y - camHeight / 2) / size, lens);
            rawU = a * size + camWidth / 2;
            rawY = b * size + camHeight / 2;
            if (!(rawU >= sx && rawU < sx + sw && rawY >= sy && rawY < sy + sh && rawU < camWidth && rawY < camHeight))
              continue;
          }
          if (f && seen) {
            // SPEC 118 FR-1182: bilinear only, in the part that starts at photo pixel (sx, sy).
            sampleColor(colors, sw, sh, rawU - sx, rawY - sy, color, 0);
            if (m.precision) restoreDetail(colors, sw, sh, rawU - sx, rawY - sy, color);
            if (offset) for (let c = 0; c < 3; c++) color[c] = exposure(color[c], offset[c]);
            // The weights of the label photos that see the cell sum to 1: a running mean in camera order.
            const before = weights[j] > 0 ? weights[j] : 0;
            if (!detail) {
              for (let c = 0; c < 3; c++)
                out[4 * j + c] = before ? out[4 * j + c] + ((color[c] - out[4 * j + c]) * f) / (before + f) : color[c];
              out[4 * j + 3] = 255;
              weights[j] = before + f;
              continue;
            }
            // Two-band Laplacian blend. Average low frequencies, carry detail
            // from the strongest source only. Alpha stores peak share until output.
            const ix = Math.max(0, Math.min(sw - 1, Math.floor(rawU - sx))),
              iy = Math.max(0, Math.min(sh - 1, Math.floor(rawY - sy)));
            const at = 4 * (iy * sw + ix),
              dx = ix > 0 && ix + 1 < sw ? 4 : 0,
              dy = iy > 0 && iy + 1 < sh ? 4 * sw : 0;
            const peak = Math.max(1, Math.round(255 * f)),
              win = !before || peak > out[4 * j + 3];
            for (let c = 0; c < 3; c++) {
              const k = at + c;
              const low = (4 * color[c] + colors[k - dx] + colors[k + dx] + colors[k - dy] + colors[k + dy]) / 8;
              const previous = out[4 * j + c] - detail[3 * j + c];
              if (win) detail[3 * j + c] = Math.round(color[c] - low);
              out[4 * j + c] = (before ? previous + ((low - previous) * f) / (before + f) : low) + detail[3 * j + c];
            }
            if (win) out[4 * j + 3] = peak;
            weights[j] = before + f;
          } else {
            const rank = viewScore(dx, dy, dz, u, y, camWidth, camHeight) + (seen ? 2 : 0);
            if (weights[j] > 0 || rank <= -weights[j]) continue;
            weights[j] = -rank;
            sampleColor(colors, sw, sh, rawU - sx, rawY - sy, out, 4 * j);
            if (m.precision) restoreDetail(colors, sw, sh, rawU - sx, rawY - sy, out, 4 * j);
            if (offset) for (let c = 0; c < 3; c++) out[4 * j + c] = exposure(out[4 * j + c], offset[c]);
          }
          if (weights[j] < 0) out[4 * j + 3] = 255;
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
          if (detail) for (let a = 3; a < rgba.length; a += 4) if (rgba[a]) rgba[a] = 255;
          post({ event: 'tile', tile: t, rgba }, [rgba.buffer]);
        }
    post({ event: 'view' });
  }
  if (detail) for (let a = 3; a < out.length; a += 4) if (out[a]) out[a] = 255;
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
  canvas.width = canvas.height = 0;
  // SPEC 118 FR-1181: the colour ortho is Deflate compressed; DSM and DTM stay as SPEC 116 wrote them.
  return {
    png,
    tif: await tiff(grid, epsg, values, name + '.tif', !(values instanceof Float32Array)),
    low,
    high,
    valid,
  };
}

// Saved results keep ortho.png only. Its pixels are opaque or fully transparent black, so
// they survive the premultiplied canvas exactly and the GeoTIFF comes back byte for byte,
// uncompressed for results from before SPEC 118.
async function retiff({ png, grid, epsg, deflate }: Retiff) {
  const bitmap = await createImageBitmap(png, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    if (bitmap.width !== grid.width || bitmap.height !== grid.height) throw Error('Ortho đã lưu không khớp lưới.');
    const ctx = new OffscreenCanvas(grid.width, grid.height).getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return { tif: await tiff(grid, epsg, ctx.getImageData(0, 0, grid.width, grid.height).data, 'ortho.tif', deflate) };
  } finally {
    bitmap.close();
  }
}

self.onmessage = async ({
  data,
}: MessageEvent<
  | { kind: 'canopy'; dsm: File; dtm: File; grid: Grid; epsg: number; classes: boolean; gpu: boolean }
  | Band
  | Decode
  | Raster
  | Retiff
  | Surface
  | { kind: 'shrink'; file: Blob; side: number }
>) => {
  try {
    if (data.kind === 'canopy') {
      const { dsm, dtm, grid, epsg, classes, gpu } = data;
      const a = await readTiff(dsm),
        b = await readTiff(dtm);
      if ([a, b].some((m) => m.width !== grid.width || m.height !== grid.height))
        throw Error('Lưới độ cao không khớp.');
      const { values, engine } = await canopy(a.z, b.z, classes, gpu);
      post({ file: await tiff(grid, epsg, values, classes ? 'classes.tif' : 'chm.tif'), engine });
    } else if (data.kind === 'surface') {
      const z = projectionSurface(data.z, data.width, data.height, data.gsd, data.boxes, data);
      const estimated = data.views.reduce(
        (n, { box: [a, b, c, d] }) => n + (2 + Math.ceil((b - a) / data.block)) * (2 + Math.ceil((d - c) / data.block)),
        0,
      );
      const field: Field | undefined =
        data.thumbs && estimated * 4 < (data.memory ?? 512) * 65536 ? { layers: [] } : undefined;
      const labels = orthoLabels(
        z,
        data.width,
        data.gsd,
        data.left,
        data.top,
        data.ortho,
        data.block,
        data.views,
        data.cam,
        !!data.detailed,
        field,
        !!data.precision,
      );
      // Penalise seams across poorly supported cells and canopy/roof edges.
      // Never infer a missing elevation from the projection used for display.
      if (field && data.precision) {
        const risk = (field.risk = new Uint8Array(labels.length));
        const cols = Math.ceil(data.ortho.width / data.block),
          scale = (data.block * data.ortho.gsd) / data.gsd;
        for (let i = 0; i < labels.length; i++) {
          const x = Math.floor(((i % cols) + 0.5) * scale),
            y = Math.floor((Math.floor(i / cols) + 0.5) * scale);
          if (x >= data.width || y >= data.height) continue;
          const k = y * data.width + x,
            h = data.z[k];
          if (h === -9999) risk[i] = 1;
          else if (Math.abs(h - z[k]) > 1.5) risk[i] = 2;
        }
      }
      const analysis = field
        ? await refine(
            field,
            labels,
            Math.ceil(data.ortho.width / data.block),
            data.thumbs!,
            !!data.gpu,
            !!data.precision,
          )
        : undefined;
      const {
        left,
        top,
        block,
        ortho: { gsd },
      } = data;
      const columns = Math.ceil(data.ortho.width / block);
      for (const e of data.edits ?? []) {
        const source = data.indices.indexOf(e.index);
        if (source < 0) throw Error('Ảnh nguồn chưa căn.');
        for (let i = 0; i < labels.length; i++) {
          const x = left + ((i % columns) + 0.5) * block * gsd,
            y = top - (Math.floor(i / columns) + 0.5) * block * gsd;
          if (e.polygon ? inside(x, y, e.polygon) : (x - e.east) ** 2 + (y - e.north) ** 2 <= e.radius ** 2)
            labels[i] = source + 1;
        }
      }
      if (data.precision)
        limitRays(z, data, data.views, labels, Math.ceil(data.ortho.width / data.block), data.block * data.ortho.gsd);
      post({ z, labels, analysis }, [z.buffer, labels.buffer]);
    } else if (data.kind === 'shrink') post(await shrink(data));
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
