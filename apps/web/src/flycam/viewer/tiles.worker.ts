/// <reference lib="webworker" />
// Serves 256 px tiles of one raster as ImageBitmaps. Tiled GeoTIFFs with overviews are read window
// by window; single-strip TIFFs and PNG previews are decoded once here into a pyramid, so the main
// thread never decodes a whole image. Float rasters keep their values for colour ramps,
// hillshade, height readout and measurements.
import { Pool, fromBlob, getDecoder, type GeoTIFFImage } from 'geotiff';
import { TILE, colorize, halve, halvings, tileRect, type Info, type Size, type Style } from './tiles';
import { profile, surfaceLength, volume, type Base, type Grid } from './measure';

export type TileRequest =
  | { type: 'open'; tif?: Blob; png?: Blob; gsd: number; gridWidth: number; range?: boolean; ports?: MessagePort[] }
  | { type: 'helper'; port: MessagePort }
  | { type: 'tiles'; keys: string[]; style: Style; version: number }
  | { type: 'value'; x: number; y: number }
  | { type: 'measure'; id: number; kind: 'length' | 'profile' | 'volume'; points: number[][]; base?: Base };
export type TileReply =
  | { type: 'info'; info: Info }
  | { type: 'tile'; key: string; version: number; bitmap: ImageBitmap }
  | { type: 'idle'; version: number }
  | { type: 'value'; x: number; y: number; z?: number }
  | { type: 'measure'; id: number; result: unknown }
  | { type: 'error'; message: string };

type Pixels = Float32Array | Uint8ClampedArray;
type Source = {
  levels: Size[];
  float: boolean;
  noData?: number;
  label: string;
  read?(level: number, x0: number, y0: number, x1: number, y1: number): Promise<Pixels>;
  bitmap?(level: number, x: number, y: number, w: number, h: number): Promise<ImageBitmap>;
};
const post = (m: TileReply, transfer: Transferable[] = []) => postMessage(m, transfer);

/** Any band layout to RGBA bytes, or float32 for one floating-point band. */
function pixels(a: ArrayLike<number>, bands: number, float: boolean): Pixels {
  if (float) return a instanceof Float32Array ? a : Float32Array.from(a);
  // Interleaved 8-bit RGBA is already the ImageData layout.
  if (bands === 4 && a instanceof Uint8Array) return new Uint8ClampedArray(a.buffer, a.byteOffset, a.length);
  const n = a.length / bands,
    out = new Uint8ClampedArray(4 * n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) out[4 * i + k] = a[i * bands + (bands >= 3 ? k : 0)];
    out[4 * i + 3] = bands === 4 ? a[4 * i + 3] : bands === 2 ? a[2 * i + 1] : 255;
  }
  return out;
}

function memory(data: Pixels, width: number, height: number, float: boolean, noData: number | undefined, label: string): Source {
  const levels = halvings(width, height),
    bands = float ? 1 : 4;
  const pyramid: { data: Pixels; width: number; height: number }[] = [{ data, width, height }];
  return {
    levels,
    float,
    noData,
    label,
    async read(l, x0, y0, x1, y1) {
      while (pyramid.length <= l) {
        const p = pyramid[pyramid.length - 1];
        pyramid.push(halve(p.data, p.width, p.height, bands, noData));
      }
      const p = pyramid[l],
        w = x1 - x0,
        out = float ? new Float32Array(w * (y1 - y0)) : new Uint8ClampedArray(w * (y1 - y0) * 4);
      for (let y = y0; y < y1; y++) out.set(p.data.subarray((y * p.width + x0) * bands, (y * p.width + x1) * bands), (y - y0) * w * bands);
      return out;
    },
  };
}

/** `png`: a PNG preview exists, so an 8-bit TIFF that would need one full read is skipped (undefined). */
export async function tiff(blob: Blob, pool?: Pool, png = false): Promise<Source | undefined> {
  const file = await fromBlob(blob);
  // Decoded blocks are cached per image (geotiff's own cache, off in fromBlob) so a tile's one-pixel
  // hillshade margin does not decode its neighbours again; trimmed below to bound memory.
  file.cache = true;
  const images: GeoTIFFImage[] = [await file.getImage(0)];
  const first = images[0],
    bands = first.getSamplesPerPixel(),
    float = first.getSampleFormat() === 3 && bands === 1,
    noData = first.getGDALNoData() ?? undefined;
  const count = await file.getImageCount();
  for (let i = 1; i < count; i++) {
    const im = await file.getImage(i);
    // Keep reduced-resolution images of the same layout; skip transparency masks (bit 2).
    if (!(Number(im.fileDirectory.getValue('NewSubfileType') ?? 0) & 4) && im.getSamplesPerPixel() === bands && im.getWidth() < images[images.length - 1].getWidth())
      images.push(im);
  }
  const width = first.getWidth(),
    height = first.getHeight();
  if (!first.isTiled || (images.length === 1 && Math.max(width, height) > 2 * TILE)) {
    // Single strip or no overviews: one full read here, then a pyramid in memory. The PNG decodes
    // faster than that read (an 8192^2 RGBA strip is 256 MiB before de-interleaving); floats need it.
    if (png && !float) return undefined;
    const fd = first.fileDirectory,
      strips = (await fd.loadValue('StripOffsets')) as ArrayLike<number> | undefined,
      bytes = width * height * first.getBytesPerPixel();
    // An uncompressed little-endian single strip (what surface.ts writes) already is the pixel array:
    // slice its bytes instead of geotiff's per-sample copy (1.5 s of the 2 s first view at 8192^2 float32).
    const raw =
      first.littleEndian &&
      !first.isTiled &&
      strips?.length === 1 &&
      strips[0] + bytes <= blob.size &&
      Number(fd.getValue('Compression') ?? 1) === 1 &&
      Number(fd.getValue('PlanarConfiguration') ?? 1) === 1 &&
      first.getBytesPerPixel() === (float ? 4 : bands) &&
      (float || first.getSampleFormat() === 1)
        ? await blob.slice(strips[0], strips[0] + bytes).arrayBuffer()
        : undefined;
    const all = raw ? (float ? new Float32Array(raw) : new Uint8Array(raw)) : await first.readRasters({ interleave: true, pool });
    return memory(pixels(all, bands, float), width, height, float, noData, 'GeoTIFF một dải');
  }
  return {
    levels: images.map((im) => ({ width: im.getWidth(), height: im.getHeight() })),
    float,
    noData,
    label: 'GeoTIFF lát ô',
    async read(l, x0, y0, x1, y1) {
      const out = pixels(await images[l].readRasters({ window: [x0, y0, x1, y1], interleave: true, pool }), bands, float);
      // shortcut: drop every cached block past 256 (about 64 MiB of 256 px float or RGBA blocks); an LRU would keep more hits.
      if (images.reduce((n, im) => n + (im.tiles ? Object.keys(im.tiles).length : 0), 0) > 256) for (const im of images) im.tiles = [];
      return out;
    },
  };
}

async function png(blob: Blob): Promise<Source> {
  const bitmaps = [await createImageBitmap(blob)];
  const levels = halvings(bitmaps[0].width, bitmaps[0].height);
  return {
    levels,
    float: false,
    label: 'PNG',
    async bitmap(l, x, y, w, h) {
      while (bitmaps.length <= l) {
        const s = levels[bitmaps.length];
        bitmaps.push(await createImageBitmap(bitmaps[bitmaps.length - 1], { resizeWidth: s.width, resizeHeight: s.height, resizeQuality: 'medium' }));
      }
      return createImageBitmap(bitmaps[l], x, y, w, h);
    },
  };
}

let src: Source | undefined,
  gsd = 1,
  queue: string[] = [],
  style: Style,
  version = 0,
  running = false,
  lanes = 1;
// Raw tiles (with a one-pixel margin for floats) so a new ramp or hillshade does not decode again.
const raw = new Map<string, { data: Pixels; x0: number; y0: number; w: number; h: number }>();
let rawBytes = 0;
async function rawTile(key: string) {
  const hit = raw.get(key);
  if (hit) {
    raw.delete(key);
    raw.set(key, hit);
    return hit;
  }
  const r = tileRect(key, src!.levels),
    lv = src!.levels[r.level],
    m = src!.float ? 1 : 0;
  const x0 = Math.max(0, r.tx * TILE - m),
    y0 = Math.max(0, r.ty * TILE - m),
    x1 = Math.min(lv.width, r.tx * TILE + r.w + m),
    y1 = Math.min(lv.height, r.ty * TILE + r.h + m);
  const tile = { data: await src!.read!(r.level, x0, y0, x1, y1), x0, y0, w: x1 - x0, h: y1 - y0 };
  raw.set(key, tile);
  rawBytes += tile.data.byteLength;
  for (const [k, v] of raw) {
    if (rawBytes <= 64 * 2 ** 20) break;
    raw.delete(k);
    rawBytes -= v.data.byteLength;
  }
  return tile;
}

async function render(key: string) {
  const s = src!,
    r = tileRect(key, s.levels);
  if (s.bitmap) return s.bitmap(r.level, r.tx * TILE, r.ty * TILE, r.w, r.h);
  const t = await rawTile(key);
  const rgba = s.float
    ? colorize(t.data as Float32Array, t.w, t.h, r.tx * TILE - t.x0, r.ty * TILE - t.y0, r.w, r.h, style, gsd * (s.levels[0].width / s.levels[r.level].width), s.noData)
    : (t.data as Uint8ClampedArray);
  return createImageBitmap(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, r.w, r.h));
}

async function pump() {
  running = true;
  // Several tiles in flight so helper workers decode blocks in parallel while this one colours.
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (queue.length) {
        const key = queue.shift()!,
          v = version;
        const bitmap = await render(key);
        post({ type: 'tile', key, version: v, bitmap }, [bitmap]);
      }
    }),
  );
  running = false;
  post({ type: 'idle', version });
}

/** Level-0 window around the points, for measurements on the original grid. */
async function window(points: number[][]): Promise<Grid> {
  const { width, height } = src!.levels[0];
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2),
    y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2),
    x1 = Math.min(width, Math.ceil(Math.max(...xs)) + 2),
    y1 = Math.min(height, Math.ceil(Math.max(...ys)) + 2);
  return { z: (await src!.read!(0, x0, y0, x1, y1)) as Float32Array, width: x1 - x0, height: y1 - y0, x0, y0, gsd, noData: src!.noData };
}

async function handle(m: TileRequest) {
  if (m.type === 'helper') {
    // Helper role: decode compressed blocks for the tile worker's geotiff Pool (geotiff's own decoder
    // worker is a blob: URL, which the Flycam CSP forbids). Same job format as that worker.
    m.port.onmessage = async ({ data: { compression, decoderParameters, buffer, ...extra } }) => {
      try {
        const decoded = await (await getDecoder(compression, decoderParameters)).decode(buffer);
        m.port.postMessage({ decoded, ...extra }, [decoded as ArrayBuffer]);
      } catch (e) {
        m.port.postMessage({ error: e instanceof Error ? e.message : String(e), ...extra });
      }
    };
    return;
  }
  if (m.type === 'open') {
    const ports = m.ports ?? [];
    lanes = 1 + ports.length;
    const pool = ports.length
      ? new Pool(ports.length, () => {
          const p = ports.pop()!;
          p.start();
          return Object.assign(p, { terminate: () => p.close() }) as unknown as Worker;
        })
      : undefined;
    // Tiled GeoTIFF or float TIFF first; otherwise the PNG preview.
    let s = m.tif && (await tiff(m.tif, pool, !!m.png).catch(() => undefined));
    if (!s && m.png) s = await png(m.png);
    if (!s) throw Error('Không đọc được GeoTIFF hoặc PNG của kết quả.');
    src = s;
    // Metres per image pixel: a preview PNG can be coarser than the result grid.
    gsd = (m.gsd * m.gridWidth) / s.levels[0].width;
    let range: [number, number] | undefined;
    if (s.float && !m.range) {
      const top = s.levels.length - 1,
        z = (await s.read!(top, 0, 0, s.levels[top].width, s.levels[top].height)) as Float32Array;
      let lo = Infinity,
        hi = -Infinity;
      for (const v of z) if (v !== s.noData && !Number.isNaN(v)) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
      if (lo <= hi) range = [lo, hi];
    }
    post({ type: 'info', info: { levels: s.levels, float: s.float, noData: s.noData, range, source: s.label } });
  } else if (m.type === 'tiles') {
    [queue, style, version] = [m.keys.slice(), m.style, m.version];
    if (!running) await pump();
  } else if (m.type === 'value') {
    const { width, height } = src!.levels[0];
    if (!src?.float || m.x < 0 || m.y < 0 || m.x >= width || m.y >= height) return post({ type: 'value', x: m.x, y: m.y });
    const v = (await src.read!(0, m.x, m.y, m.x + 1, m.y + 1))[0];
    post({ type: 'value', x: m.x, y: m.y, z: v === src.noData || Number.isNaN(v) ? undefined : v });
  } else {
    const g = await window(m.points);
    const result =
      m.kind === 'length' ? surfaceLength(g, m.points) : m.kind === 'profile' ? profile(g, m.points) : volume(g, m.points, m.base ?? 'min');
    post({ type: 'measure', id: m.id, result });
  }
}
onmessage = ({ data }: MessageEvent<TileRequest>) =>
  handle(data).catch((e) => {
    running = false;
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  });
