export type Photo = {
  file: File;
  name?: string;
  sha256?: string;
  duplicateOf?: number;
  camera?: string;
  captured?: string;
  position?: { longitude: number; latitude: number; altitude?: number };
  error?: string;
};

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
    error:
      error ||
      ((gps.has(2) || gps.has(4)) && (latitude === undefined || longitude === undefined)
        ? 'Tọa độ không hợp lệ'
        : undefined),
    position:
      error || latitude === undefined || longitude === undefined
        ? undefined
        : { longitude, latitude, altitude },
  };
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
      if (
        marker === 0xe1 &&
        length >= 16 &&
        view.getUint32(p + 2) === 0x45786966 &&
        view.getUint16(p + 6) === 0
      ) {
        return { file, ...metadata(new DataView(data, p + 8, length - 8)) };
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

export const photoName = (p: Photo) => p.name || p.file.name;
export const photoStatus = (p: Photo) =>
  p.duplicateOf != null ? 'Bản trùng' : p.error ? 'Lỗi' : p.position ? 'GPS' : 'Thiếu GPS';

export async function hash(file: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
}

// Read and release one image at a time, including when adding a second flight.
export async function inspectPhoto(file: File, seen: Map<string, number>, index: number) {
  const photo = await readPhoto(file);
  const sha256 = await hash(file);
  const duplicateOf = seen.get(sha256);
  if (duplicateOf == null) seen.set(sha256, index);
  return { ...photo, sha256, duplicateOf };
}
