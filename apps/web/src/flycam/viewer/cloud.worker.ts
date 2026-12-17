/// <reference lib="webworker" />
// Reads a binary cloud.ply off the main thread in chunks.
// load: evenly sampled float32 positions (relative to origin) and uint8 colours, shuffled once so
//   any prefix is an even sample, transferred to the caller.
// las: the whole cloud as a LAS 1.4 PDRF 7 Blob.
import { plyHeader, readChunk, STRIDE } from './ply';
import { emptyBounds, lasChunk, lasHeader, utmWkt } from './las';

export type CloudRequest =
  | { type: 'load'; file: Blob; origin?: number[]; budget: number }
  | { type: 'las'; file: Blob; epsg?: number };
export type CloudReply =
  | { type: 'progress'; done: number; count: number }
  | { type: 'cloud'; pos: Float32Array<ArrayBuffer>; rgb: Uint8Array<ArrayBuffer>; kept: number; count: number; origin: number[]; radius: number }
  | { type: 'las'; blob: Blob; count: number; wkt: boolean }
  | { type: 'error'; message: string };

const CHUNK = 1 << 18; // points per read, about 7 MB
const post = (m: CloudReply, transfer: Transferable[] = []) => postMessage(m, transfer);

async function* chunks(file: Blob) {
  const { count, offset } = plyHeader(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), file.size);
  for (let i = 0; i < count; i += CHUNK) {
    const n = Math.min(CHUNK, count - i);
    yield { bytes: await file.slice(offset + i * STRIDE, offset + (i + n) * STRIDE).arrayBuffer(), done: i + n, count };
  }
}

// Fisher-Yates on xyz/rgb triples with a fixed seed: the same file always draws the same prefix.
function shuffle(pos: Float32Array, rgb: Uint8Array, n: number) {
  let seed = 0x9e3779b9;
  for (let i = n - 1; i > 0; i--) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const j = (seed >>> 0) % (i + 1);
    for (let k = 0; k < 3; k++) {
      const a = 3 * i + k,
        b = 3 * j + k,
        p = pos[a],
        c = rgb[a];
      pos[a] = pos[b];
      pos[b] = p;
      rgb[a] = rgb[b];
      rgb[b] = c;
    }
  }
}

async function load(file: Blob, budget: number, given?: number[]) {
  let pos = new Float32Array(0),
    rgb = new Uint8Array(0),
    origin = given,
    keep = 0;
  const state = { acc: 0, at: 0 };
  for await (const { bytes, done, count } of chunks(file)) {
    if (!keep) {
      keep = Math.min(count, budget);
      pos = new Float32Array(3 * keep);
      rgb = new Uint8Array(3 * keep);
      const first = new DataView(bytes);
      origin ??= [0, 8, 16].map((b) => first.getFloat64(b, true));
    }
    readChunk(bytes, count, keep, origin!, pos, rgb, state);
    post({ type: 'progress', done, count });
    if (done === count) {
      shuffle(pos, rgb, keep);
      let radius = 0;
      for (let i = 0; i < pos.length; i += 3) radius = Math.max(radius, Math.hypot(pos[i], pos[i + 1], pos[i + 2]));
      post({ type: 'cloud', pos, rgb, kept: keep, count, origin: origin!, radius }, [pos.buffer, rgb.buffer]);
    }
  }
}

async function las(file: Blob, epsg?: number) {
  const parts: Blob[] = [],
    bounds = emptyBounds();
  let offset: number[] = [],
    total = 0;
  for await (const { bytes, done, count } of chunks(file)) {
    if (!offset.length) {
      const first = new DataView(bytes);
      offset = [0, 8, 16].map((b) => Math.floor(first.getFloat64(b, true) / 1000) * 1000);
    }
    // A Blob per chunk moves the records to blob storage as we go.
    parts.push(new Blob([lasChunk(bytes, offset, bounds)]));
    total = count;
    post({ type: 'progress', done, count });
  }
  const wkt = utmWkt(epsg);
  post({ type: 'las', blob: new Blob([lasHeader(total, offset, bounds, wkt), ...parts]), count: total, wkt: !!wkt });
}

onmessage = ({ data }: MessageEvent<CloudRequest>) =>
  (data.type === 'load' ? load(data.file, data.budget, data.origin) : las(data.file, data.epsg)).catch((e) =>
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) }),
  );
