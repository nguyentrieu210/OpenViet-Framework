import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';
import type { Features } from 'colmap-wasm';

export type Photo = {
  file: File;
  link?: { url: string; size: number; index: number };
  name?: string;
  sha256?: string;
  duplicateOf?: number;
  unreadable?: boolean;
  camera?: string;
  captured?: string;
  position?: { longitude: number; latitude: number; altitude?: number };
  error?: string;
  // EXIF FocalLengthIn35mmFilm, millimetres.
  focal35?: number;
  rtkSigma?: number;
  // SPEC 116 FR-1169: 128 px JPEG from the import decode, shown by the Photos pane.
  thumb?: Blob;
  // SPEC 117 FR-1171: where the photo lives, when the browser gave a handle (handles.ts).
  ref?: Ref;
};
// `root` is the folder or file picked through the browser. Without it the photo has no reference:
// after a reload it is picked again or its bytes were copied.
export type Ref = { root?: FileSystemHandle; path: string; size: number; modified: number };
// SPEC 117 FR-1172: a photo in an autosave or a .ovfly version 3, without its bytes unless copied.
export type Saved = Omit<Photo, 'file'> & { file?: File };

// Offsets in JPEG APP1 are relative to the embedded TIFF header, never the whole file.
function metadata(view: DataView): Partial<Photo> {
  const little = view.getUint16(0) === 0x4949;
  const u16 = (p: number) => view.getUint16(p, little);
  const u32 = (p: number) => view.getUint32(p, little);
  if ((!little && u16(0) !== 0x4d4d) || u16(2) !== 42) throw Error();
  function directory(start?: number) {
    const tags = new Map<number, number>();
    if (start && start >= 8) {
      const count = u16(start);
      if (start + 2 + 12 * count > view.byteLength) throw Error();
      for (let i = 0; i < count; i++) {
        const p = start + 2 + i * 12;
        tags.set(u16(p), p);
      }
    }
    function entry(tag: number, format: number, count: number, size: number) {
      const p = tags.get(tag);
      if (!p || u16(p + 2) !== format || u32(p + 4) !== count) return;
      const offset = size <= 4 ? p + 8 : u32(p + 8);
      if (offset >= 8 && offset + size <= view.byteLength) return offset;
    }
    return {
      has: (tag: number) => tags.has(tag),
      pointer(tag: number) {
        const p = entry(tag, 4, 1, 4);
        return p && u32(p);
      },
      text(tag: number) {
        const addr = tags.get(tag);
        if (!addr) return;
        const n = u32(addr + 4);
        const p = entry(tag, 2, n, n);
        if (!p || n > 256) return;
        return (
          new TextDecoder()
            .decode(new Uint8Array(view.buffer, view.byteOffset + p, n))
            .split('\0')[0]
            .trim() || undefined
        );
      },
      byte(tag: number) {
        const p = entry(tag, 1, 1, 1);
        return p && view.getUint8(p);
      },
      short(tag: number) {
        const p = entry(tag, 3, 1, 2);
        return (p && u16(p)) || undefined;
      },
      rational(tag: number, length: number) {
        const p = entry(tag, 5, length, length * 8);
        if (!p) return;
        const values = Array.from({ length }, (_, i) => u32(p + i * 8) / u32(p + i * 8 + 4));
        if (values.every(Number.isFinite)) return values;
      },
    };
  }
  const root = directory(u32(4));
  const exif = directory(root.pointer(0x8769));
  const gps = directory(root.pointer(0x8825));
  function degrees(tag: number, directions: string, limit: number) {
    const ref = gps.text(tag);
    const dms = gps.rational(tag + 1, 3);
    if (!dms || !ref || ref.length !== 1 || !directions.includes(ref)) return;
    const [d, m, s] = dms;
    const value = d + m / 60 + s / 3600;
    if (m < 60 && s < 60 && value <= limit) return ref === directions[0] ? value : -value;
  }
  // GeoJSON points must be WGS84. Do not place void fixes or silently relabel another datum.
  const datum = gps.text(18);
  const error =
    gps.has(9) && gps.text(9) !== 'A'
      ? 'GPS chưa định vị được'
      : gps.has(18) && (!datum || !/^WGS[\s_-]*84$/i.test(datum))
        ? 'Hệ tọa độ GPS khác WGS84'
        : undefined;
  const latitude = degrees(1, 'NS', 90);
  const longitude = degrees(3, 'EW', 180);
  const height = gps.rational(6, 1)?.[0];
  const ref = gps.byte(5);
  const altitude = height === undefined || (ref !== 0 && ref !== 1) ? undefined : ref ? -height : height;
  return {
    camera: root.text(0x110) || root.text(0x10f),
    captured: exif.text(0x9003)?.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$3/$2/$1'),
    focal35: exif.short(0xa405),
    error:
      error ||
      ((gps.has(2) || gps.has(4)) && (latitude === undefined || longitude === undefined)
        ? 'Tọa độ không hợp lệ'
        : undefined),
    position:
      error || latitude === undefined || longitude === undefined ? undefined : { longitude, latitude, altitude },
  };
}

// Read only a fixed RTK solution from the bounded JPEG metadata prefix.
export function rtkAccuracy(data: ArrayBuffer) {
  const raw = new Uint8Array(data);
  let start = 0;
  while ((start = raw.indexOf(82, start)) >= 0) {
    if (raw[start + 1] === 116 && raw[start + 2] === 107 && raw[start + 3] === 70) {
      const text = new TextDecoder().decode(raw.subarray(Math.max(0, start - 4096), start + 4096));
      if (!/RtkFlag="50"/.test(text)) return;
      const std = ['Lon', 'Lat', 'Hgt'].map((name) => Number(text.split('RtkStd' + name + '="')[1]?.split('"')[0]));
      if (std.every((x) => x > 0 && x < 10)) return Math.max(0.005, ...std);
      return;
    }
    start++;
  }
}
export async function readPhoto(file: File): Promise<Photo> {
  try {
    // Bound metadata reads even when a large file has a corrupt marker chain.
    const data = await file.slice(0, 512 * 1024).arrayBuffer();
    const view = new DataView(data);
    if (view.getUint16(0) !== 0xffd8) return { file, error: 'Không phải JPEG' };
    let p = 2;
    while (p < view.byteLength) {
      if (view.getUint8(p++) !== 0xff) break;
      while (view.getUint8(p) === 0xff) p++;
      const marker = view.getUint8(p++);
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(p);
      if (length < 2 || p + length > view.byteLength) throw Error();
      if (marker === 0xe1 && length >= 16 && view.getUint32(p + 2) === 0x45786966 && view.getUint16(p + 6) === 0) {
        const rtkSigma = rtkAccuracy(data);
        return { file, ...metadata(new DataView(data, p + 8, length - 8)), ...(rtkSigma ? { rtkSigma } : {}) };
      }
      p += length;
    }
    return { file };
  } catch {
    return { file, error: 'Không đọc được EXIF' };
  }
}

export function photoPoints(photos: Photo[]) {
  return {
    type: 'FeatureCollection',
    features: photos.flatMap(({ file, name, camera, captured, position, duplicateOf }) =>
      position && duplicateOf == null
        ? [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [position.longitude, position.latitude] },
              // EXIF height is not necessarily relative to the WGS84 ellipsoid.
              properties: { name: name || file.name, camera, captured, altitude_m: position.altitude },
            },
          ]
        : [],
    ),
  };
}

export const photoName = (p: Saved) => p.name || p.file!.name;
export const photoStatus = (p: Photo) =>
  p.duplicateOf != null ? 'Bản trùng' : p.error || p.unreadable ? 'Lỗi' : p.position ? 'GPS' : 'Thiếu GPS';

// SPEC 116 FR-1168: the 35 mm equivalent spans the 43.27 mm full-frame diagonal.
export const exifFocal = (focal35: number, width: number, height: number) =>
  (focal35 * Math.hypot(width, height)) / 43.27;

// The extractor emits rows in scan order. Keep the `limit` largest features across the whole
// frame, ties in scan order, never just the top scan lines. In place: a saved batch holds the
// kept features. SPEC 116 FR-1166: plain loops and a native sort; the comparator sort and
// per-row copies ran interpreted on the first photo of a batch and held the page 50 to 100 ms.
export function strongest(f: Features, limit: number) {
  const n = f.count,
    { keypoints: kp, descriptors: desc, colors: rgb } = f;
  if (n <= limit) return f;
  const scale = new Float64Array(n);
  for (let i = 0; i < n; i++) scale[i] = Math.hypot(kp[6 * i + 2], kp[6 * i + 4]);
  const cut = scale.slice().sort()[n - limit];
  let ties = limit;
  for (let i = 0; i < n; i++) if (scale[i] > cut) ties--;
  const keypoints = new Float32Array(6 * limit),
    descriptors = new Uint8Array(128 * limit),
    colors = new Uint8Array(3 * limit);
  for (let src = 0, dst = 0; src < n; src++) {
    if (scale[src] < cut || (scale[src] === cut && ties-- <= 0)) continue;
    for (let k = 0; k < 6; k++) keypoints[6 * dst + k] = kp[6 * src + k];
    for (let k = 0; k < 3; k++) colors[3 * dst + k] = rgb[3 * src + k];
    descriptors.set(desc.subarray(128 * src, 128 * src + 128), 128 * dst);
    dst++;
  }
  Object.assign(f, { count: limit, keypoints, descriptors, colors });
  return f;
}

// SPEC 116 FR-1168: with GPS on at least 80% of the photos, match each photo with its
// k nearest by ground distance and the next two in flight order. Otherwise undefined.
export function gpsPairs(photos: Photo[], k = 10): [number, number][] | undefined {
  const n = photos.length,
    fixes = photos.map((p) => p.position);
  const known = fixes.filter((p): p is NonNullable<Photo['position']> => !!p);
  if (!n || known.length < 0.8 * n) return;
  const cos = Math.cos((known.reduce((s, p) => s + p.latitude, 0) / known.length) * (Math.PI / 180));
  const keys = new Set<number>();
  const add = (a: number, b: number) => keys.add(Math.min(a, b) * n + Math.max(a, b));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j <= Math.min(n - 1, i + 2); j++) add(i, j);
    const p = fixes[i];
    if (!p) continue;
    if (n > 256) continue;
    const near = fixes
      .flatMap((q, j) =>
        q && j !== i ? [{ j, d: Math.hypot((q.longitude - p.longitude) * cos, q.latitude - p.latitude) }] : [],
      )
      .sort((x, y) => x.d - y.d || x.j - y.j);
    for (const { j } of near.slice(0, k)) add(i, j);
  }
  if (n > 256) {
    const ids = fixes.flatMap((p, i) => (p ? [i] : []));
    regionNeighbors(
      ids.map((i) => [fixes[i]!.longitude * cos, fixes[i]!.latitude]),
      k,
      (a, b) => add(ids[a], ids[b]),
    );
  }
  return [...keys].sort((x, y) => x - y).map((key) => [Math.floor(key / n), key % n]);
}

// Workers pass whole = 1 GiB: WebCrypto reads the file at once and is ten times faster.
export async function hash(file: Blob, signal?: AbortSignal, whole = 32 * 1024 * 1024) {
  signal?.throwIfAborted();
  // A dense cloud can exceed the maximum size of a single ArrayBuffer.
  if (file.size >= whole) {
    const digest = sha256.create();
    const block = 8 * 1024 * 1024;
    for (let i = 0; i < file.size; i += block) {
      const chunk = await file.slice(i, i + block).arrayBuffer();
      signal?.throwIfAborted();
      digest.update(new Uint8Array(chunk));
    }
    return bytesToHex(digest.digest());
  }
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
}

// SPEC 116 FR-1169: the import decode, kept as a small JPEG. Undefined when the photo does not
// decode; no thumb when this context cannot encode (no OffscreenCanvas).
export async function thumbnail(file: Blob): Promise<{ thumb?: Blob } | undefined> {
  const bitmap = await createImageBitmap(file, { resizeWidth: 128 }).catch(() => undefined);
  if (!bitmap) return;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return { thumb: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 }) };
  } catch {
    return {};
  } finally {
    bitmap.close();
  }
}

// Read and release one image at a time, including when adding a second flight. Without `seen`
// (photos.worker.ts) every photo is decoded and inspectPhotos marks the copies afterwards.
export async function inspectPhoto(file: File, seen: Map<string, number> | undefined, index: number): Promise<Photo> {
  const photo = await readPhoto(file);
  const sha256 = await hash(file);
  const duplicateOf = seen?.get(sha256);
  if (duplicateOf == null) seen?.set(sha256, index);
  // Do not discard photos solely because location or EXIF metadata is missing.
  let unreadable = photo.error === 'Không phải JPEG',
    thumb: Blob | undefined;
  if (!unreadable && duplicateOf == null && typeof createImageBitmap === 'function') {
    const shown = await thumbnail(file);
    unreadable = !shown;
    thumb = shown?.thumb;
  }
  return { ...photo, sha256, duplicateOf, unreadable, thumb };
}

// One request at a time per worker (photos.worker.ts): a file to inspect, or `only` its thumbnail.
function ask<T>(worker: Worker, file: Blob, only = false) {
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = ({ data }) => (data?.failed ? reject(Error(data.failed)) : resolve(data));
    worker.onerror = (e) => {
      e.preventDefault();
      reject(Error(e.message));
    };
    worker.postMessage({ file, only });
  });
}

// SPEC 116 FR-1169: inspect a batch in 2 to 4 workers. Results keep file order and the first copy
// of the same bytes wins, as with inspectPhoto one by one. A file the worker fails on is inspected
// on the page, so errors stay the same, and so is the rest of that lane. `spawn` lives with the
// caller: Vite rejects a worker whose own bundle (this module) starts it again. Undefined once
// `live` turns false.
export async function inspectPhotos(
  files: File[],
  seen: Map<string, number>,
  offset: number,
  spawn: (() => Worker) | undefined,
  step: (done: number) => void = () => {},
  live = () => true,
) {
  const out: Photo[] = [];
  let next = 0,
    done = 0,
    failed = false;
  async function lane() {
    let worker: Worker | undefined;
    try {
      worker = spawn?.();
    } catch {
      // Inspect on the page, as when the worker fails later.
    }
    try {
      while (next < files.length && !failed && live()) {
        const i = next++,
          file = files[i];
        const page = () => inspectPhoto(file, undefined, 0);
        // A worker that failed to load fires `error` once and then never answers: drop it.
        const drop = () => (worker?.terminate(), (worker = undefined), page());
        const photo = worker ? await ask<Photo>(worker, file).catch(drop) : await page();
        // No progress once the caller has shown an error or started another batch.
        if (failed || !live()) break;
        out[i] = { ...photo, file };
        step(++done);
      }
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      worker?.terminate();
    }
  }
  const lanes = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
  await Promise.all(Array.from({ length: Math.min(lanes, files.length) }, lane));
  if (!live()) return;
  return out.map((p, i) => {
    const duplicateOf = seen.get(p.sha256!);
    if (duplicateOf == null) seen.set(p.sha256!, offset + i);
    // inspectPhoto does not decode a copy, so only "not a JPEG" makes it unreadable.
    return duplicateOf == null ? p : { ...p, duplicateOf, unreadable: p.error === 'Không phải JPEG' };
  });
}

let painter: Worker | undefined,
  queue: Promise<unknown> = Promise.resolve(),
  waiting = 0;
// SPEC 116 FR-1169: a photo saved without a thumbnail (an autosave from before) gets one from a
// single worker, one 12 MP decode at a time, kept on the photo. The photo itself on failure.
export function thumbOf(photo: Photo, spawn: () => Worker): Promise<Blob> {
  if (photo.thumb) return Promise.resolve(photo.thumb);
  waiting++;
  const job = queue.then(async () => {
    try {
      const thumb = await ask<Blob | undefined>((painter ??= spawn()), photo.file, true);
      if (thumb) photo.thumb = thumb;
      return thumb ?? photo.file;
    } catch {
      // As in inspectPhotos: the next photo gets a new painter.
      painter?.terminate();
      painter = undefined;
      return photo.file;
    } finally {
      if (!--waiting) {
        painter?.terminate();
        painter = undefined;
      }
    }
  });
  queue = job;
  return job;
}

export function readiness(photos: Photo[]) {
  let valid = 0,
    duplicates = 0,
    broken = 0,
    gps = false;
  type Fix = NonNullable<Photo['position']>;
  let first: Fix | undefined, second: Fix | undefined;
  for (const p of photos) {
    if (p.duplicateOf != null) {
      duplicates++;
      continue;
    }
    if (p.unreadable) {
      broken++;
      continue;
    }
    valid++;
    const q = p.position;
    if (!q || q.altitude == null || q.latitude < -80 || q.latitude > 84) continue;
    if (!first) first = q;
    else if (!second) {
      if (first.latitude !== q.latitude || first.longitude !== q.longitude) second = q;
    } else if (
      Math.abs(
        (second.longitude - first.longitude) * (q.latitude - first.latitude) -
          (second.latitude - first.latitude) * (q.longitude - first.longitude),
      ) > 1e-14
    )
      gps = true;
  }
  return { valid, duplicates, broken, missing: Math.max(0, 3 - valid), gps };
}

export function friendlyError(e: unknown) {
  const msg = (e instanceof Error ? e.message : String(e))
    .replace(/^(?:Error: |Error invoking remote method '[^']+': )+/i, '')
    .replace(/(?:py)?colmap/gi, 'bộ xử lý');
  if (/ENOSPC/.test(msg)) return 'Ổ đĩa đã đầy. Chọn nơi lưu khác hoặc giải phóng dung lượng.';
  if (/EPERM|EACCES/.test(msg)) return 'Không có quyền đọc hoặc ghi. Chọn thư mục riêng có quyền ghi.';
  if (/ENOENT/.test(msg)) return 'Không tìm thấy tệp. Kiểm tra thư mục dự án và giải nén đầy đủ ứng dụng.';
  return msg;
}

// Directory enumeration order varies across file systems. Keep manual batches, existing
// photo indices and marker observations intact when another flight is appended.
export function orderedFlight(files: File[], folder: boolean, path = (f: File) => f.webkitRelativePath) {
  if (!folder) return files;
  const collator = new Intl.Collator('vi', { numeric: true });
  return [...files].sort((left, right) => collator.compare(path(left), path(right)));
}

// Median splits in metres. Each station owns one core, the surrounding
// stations provide shared tie points. Stable input IDs break equal distances.
export function blocks(xy: number[][], limit = 160, halo = 32) {
  const groups: number[][] = [];
  const split = (ids: number[]) => {
    if (ids.length <= limit) {
      groups.push(ids);
      return;
    }
    const extent = (k: number) => {
      let a = Infinity,
        b = -Infinity;
      for (const i of ids) {
        a = Math.min(a, xy[i][k]);
        b = Math.max(b, xy[i][k]);
      }
      return b - a;
    };
    const k = extent(0) >= extent(1) ? 0 : 1;
    ids.sort((a, b) => xy[a][k] - xy[b][k] || a - b);
    const mid = ids.length >> 1;
    split(ids.slice(0, mid));
    split(ids.slice(mid));
  };
  if (limit < 1 || halo < 0) throw Error('Kích thước vùng không hợp lệ');
  if (xy.length) split(xy.map((_, i) => i));
  return groups.map((core) => {
    const min = [0, 1].map((k) => Math.min(...core.map((i) => xy[i][k])));
    const max = [0, 1].map((k) => Math.max(...core.map((i) => xy[i][k])));
    const owner = new Set(core);
    const extra = xy.flatMap((p, i) =>
      owner.has(i)
        ? []
        : [{ i, d: Math.max(min[0] - p[0], p[0] - max[0], 0) ** 2 + Math.max(min[1] - p[1], p[1] - max[1], 0) ** 2 }],
    );
    extra.sort((a, b) => a.d - b.d || a.i - b.i);
    return { core, ids: core.concat(extra.slice(0, halo).map((a) => a.i)) };
  });
}

// Preserve capture-order links in gpsPairs as well, including missing fixes.
export function regionNeighbors(xy: number[][], k: number, add: (a: number, b: number) => void) {
  for (const { core, ids } of blocks(xy, 160, Math.max(32, k))) {
    for (const a of core) {
      const [x, y] = xy[a];
      const near = ids.filter((b) => a !== b).map((b) => ({ b, d: (xy[b][0] - x) ** 2 + (xy[b][1] - y) ** 2 }));
      near.sort((l, r) => l.d - r.d || l.b - r.b);
      for (const { b } of near.slice(0, k)) add(a, b);
    }
  }
}
