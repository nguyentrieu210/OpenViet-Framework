// LAS 1.4 with point data record format 7 (36 bytes: PDRF 6 plus 16-bit RGB), written from
// cloud.ply chunks. Coordinates are int32 at 0.001 m around a whole-kilometre offset.
// Same as ply.ts STRIDE, repeated so node --test can load this file without a bundler.
const STRIDE = 27;
export const RECORD = 36;
export const SCALE = 0.001;
const HEADER = 375;

/** OGC WKT 1 for WGS 84 / UTM, the only system web results use; undefined for any other EPSG. */
export function utmWkt(epsg?: number) {
  if (!epsg || !((epsg > 32600 && epsg <= 32660) || (epsg > 32700 && epsg <= 32760))) return undefined;
  const zone = epsg % 100,
    south = epsg > 32700;
  return (
    `PROJCS["WGS 84 / UTM zone ${zone}${south ? 'S' : 'N'}",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],` +
    `PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]],` +
    `PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",${zone * 6 - 183}],PARAMETER["scale_factor",0.9996],` +
    `PARAMETER["false_easting",500000],PARAMETER["false_northing",${south ? 10000000 : 0}],UNIT["metre",1,AUTHORITY["EPSG","9001"]],` +
    `AXIS["Easting",EAST],AXIS["Northing",NORTH],AUTHORITY["EPSG","${epsg}"]]`
  );
}

/** Integer bounds of the stored records, updated chunk by chunk. */
export type Bounds = { min: number[]; max: number[] };
export const emptyBounds = (): Bounds => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });

/** PLY chunk (27-byte points) to PDRF 7 records: one return, never classified, RGB scaled to 16 bits. */
export function lasChunk(ply: ArrayBuffer, offset: number[], bounds: Bounds) {
  const n = Math.floor(ply.byteLength / STRIDE),
    src = new DataView(ply),
    u8 = new Uint8Array(ply);
  const out = new ArrayBuffer(n * RECORD),
    dst = new DataView(out);
  for (let i = 0; i < n; i++) {
    const s = i * STRIDE,
      d = i * RECORD;
    for (let k = 0; k < 3; k++) {
      const v = Math.round((src.getFloat64(s + 8 * k, true) - offset[k]) / SCALE);
      if (!(Math.abs(v) < 2 ** 31)) throw Error('Điểm nằm quá xa gốc LAS hoặc không phải số.');
      dst.setInt32(d + 4 * k, v, true);
      if (v < bounds.min[k]) bounds.min[k] = v;
      if (v > bounds.max[k]) bounds.max[k] = v;
    }
    dst.setUint8(d + 14, 0x11);
    for (let k = 0; k < 3; k++) dst.setUint16(d + 30 + 2 * k, u8[s + 24 + k] * 257, true);
  }
  return out;
}

/** Public header block plus the WKT VLR when the system is known. */
export function lasHeader(count: number, offset: number[], bounds: Bounds, wkt?: string, now = new Date()) {
  const text = wkt ? new TextEncoder().encode(wkt + '\0') : undefined;
  const vlr = text ? 54 + text.length : 0;
  const buf = new ArrayBuffer(HEADER + vlr),
    d = new DataView(buf),
    u8 = new Uint8Array(buf);
  const ascii = (at: number, s: string) => u8.set(new TextEncoder().encode(s), at);
  ascii(0, 'LASF');
  // Global encoding bit 4: the CRS, if any, is WKT (required for PDRF 6 to 10).
  d.setUint16(6, 16, true);
  u8[24] = 1;
  u8[25] = 4;
  ascii(26, 'OTHER');
  ascii(58, 'OpenViet Flycam');
  const year = now.getUTCFullYear();
  d.setUint16(90, Math.floor((+now - Date.UTC(year, 0, 1)) / 864e5) + 1, true);
  d.setUint16(92, year, true);
  d.setUint16(94, HEADER, true);
  d.setUint32(96, HEADER + vlr, true);
  d.setUint32(100, text ? 1 : 0, true);
  u8[104] = 7;
  d.setUint16(105, RECORD, true);
  // Legacy point counts (107 to 130) stay zero for PDRF 6 and above.
  for (let k = 0; k < 3; k++) {
    d.setFloat64(131 + 8 * k, SCALE, true);
    d.setFloat64(155 + 8 * k, offset[k], true);
    const lo = count ? offset[k] + bounds.min[k] * SCALE : 0,
      hi = count ? offset[k] + bounds.max[k] * SCALE : 0;
    d.setFloat64(179 + 16 * k, hi, true);
    d.setFloat64(187 + 16 * k, lo, true);
  }
  d.setBigUint64(247, BigInt(count), true);
  d.setBigUint64(255, BigInt(count), true);
  if (text) {
    ascii(HEADER + 2, 'LASF_Projection');
    d.setUint16(HEADER + 18, 2112, true);
    d.setUint16(HEADER + 20, text.length, true);
    ascii(HEADER + 22, 'OGC WKT');
    u8.set(text, HEADER + 54);
  }
  return buf;
}
