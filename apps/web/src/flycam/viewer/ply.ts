// Binary cloud.ply as written by dense.worker.ts and tools/flycam/products.py:
// x, y, z float64 then red, green, blue uint8, 27 bytes per point, little-endian.
export const STRIDE = 27;
const PROPERTIES = 'double x,double y,double z,uchar red,uchar green,uchar blue';

/** Check the header against the file size before any point is read. Throws a Vietnamese reason. */
export function plyHeader(head: Uint8Array, size: number) {
  const text = new TextDecoder('latin1').decode(head);
  const end = text.indexOf('end_header\n');
  if (!text.startsWith('ply\n') || end < 0) throw Error('Không phải tệp PLY hoặc thiếu end_header.');
  const lines = text
    .slice(4, end)
    .split('\n')
    .filter((l) => l && !/^(comment|obj_info)\b/.test(l));
  if (lines[0] !== 'format binary_little_endian 1.0')
    throw Error(/^format ascii/.test(lines[0] ?? '') ? 'PLY dạng văn bản của bản cũ.' : 'PLY không phải nhị phân little-endian.');
  const vertex = /^element vertex (\d+)$/.exec(lines[1] ?? '');
  const count = Number(vertex?.[1]);
  if (!vertex || !Number.isSafeInteger(count) || count < 1) throw Error('PLY thiếu số đỉnh.');
  const properties = lines.slice(2).map((l) => l.replace(/^property /, '')).join();
  if (properties !== PROPERTIES) throw Error('PLY có thuộc tính lạ: ' + properties.slice(0, 120));
  const offset = end + 'end_header\n'.length,
    expected = offset + count * STRIDE;
  if (size !== expected)
    throw Error(`PLY ${size < expected ? 'thiếu' : 'thừa'} ${Math.abs(size - expected)} byte so với ${count} điểm khai báo.`);
  return { count, offset };
}

/**
 * Even sample of `keep` out of `count` points across the file. `state.acc` carries the running
 * remainder between chunks so the chunks together keep exactly `keep` points.
 * Positions are float32 relative to `origin` (float64 maths before narrowing), colours uint8.
 */
export function readChunk(
  bytes: ArrayBuffer,
  count: number,
  keep: number,
  origin: number[],
  pos: Float32Array,
  rgb: Uint8Array,
  state: { acc: number; at: number },
) {
  const view = new DataView(bytes),
    u8 = new Uint8Array(bytes);
  const [ox, oy, oz] = origin;
  for (let b = 0; b + STRIDE <= bytes.byteLength; b += STRIDE) {
    state.acc += keep;
    if (state.acc < count) continue;
    state.acc -= count;
    const j = 3 * state.at++;
    pos[j] = view.getFloat64(b, true) - ox;
    pos[j + 1] = view.getFloat64(b + 8, true) - oy;
    pos[j + 2] = view.getFloat64(b + 16, true) - oz;
    rgb[j] = u8[b + 24];
    rgb[j + 1] = u8[b + 25];
    rgb[j + 2] = u8[b + 26];
  }
}

/** Points the viewer keeps for this device: 625000 per GB of navigator.deviceMemory, 5000000 by default. */
export const pointBudget = (deviceMemory?: number) => Math.round(Math.min(8, deviceMemory || 8) * 625000);
