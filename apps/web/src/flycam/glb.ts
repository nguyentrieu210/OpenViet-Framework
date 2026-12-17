// Textured scene GLB of a Flycam 3D model (OpenVietGis model3d scene.glb), read as
// strictly as the GIS cloud reader: one mesh with POSITION, TEXCOORD_0 and indices,
// one embedded JPEG, no external URI, every accessor inside the binary chunk.
export const MAX_TRIANGLES = 400_000;
export const MAX_TEXTURE = 4096;
export type Scene = {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  jpeg: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
};
function check(ok: unknown, why = 'Tệp GLB không đúng định dạng mô hình 3D.'): asserts ok {
  if (!ok) throw Error(why);
}
/** Width and height from the JPEG start-of-frame segment, without decoding. */
export function jpegSize(b: Uint8Array): [number, number] {
  check(b[0] === 0xff && b[1] === 0xd8, 'Ảnh vân bề mặt phải là JPEG.');
  for (let p = 2; p + 9 <= b.length; ) {
    check(b[p] === 0xff, 'Ảnh vân bề mặt phải là JPEG.');
    const m = b[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return [(b[p + 7] << 8) | b[p + 8], (b[p + 5] << 8) | b[p + 6]];
    p += 2 + ((b[p + 2] << 8) | b[p + 3]);
  }
  throw Error('Ảnh vân bề mặt thiếu kích thước.');
}
export function parseScene(buffer: ArrayBuffer): Scene {
  const v = new DataView(buffer);
  check(
    v.byteLength >= 28 &&
      v.getUint32(0) === 0x676c5446 &&
      v.getUint32(4, true) === 2 &&
      v.getUint32(8, true) === v.byteLength &&
      v.getUint32(16) === 0x4a534f4e,
  );
  const json = v.getUint32(12, true),
    bin = 28 + json;
  check(
    json <= 2097152 &&
      bin <= v.byteLength &&
      v.getUint32(bin - 4) === 0x42494e00 &&
      bin + v.getUint32(bin - 8, true) === v.byteLength,
  );
  const size = v.byteLength - bin;
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, json)));
  const primitive = doc.meshes?.[0]?.primitives?.[0];
  check(doc.meshes?.length === 1 && doc.meshes[0].primitives?.length === 1 && (primitive.mode ?? 4) === 4);
  check(
    doc.buffers?.length === 1 && doc.buffers[0].uri === undefined && doc.buffers[0].byteLength <= size,
    'Mô hình không được trỏ tới tệp ngoài.',
  );
  check(
    doc.images?.length === 1 && doc.images[0].uri === undefined && doc.images[0].mimeType === 'image/jpeg',
    'Mô hình cần đúng một ảnh JPEG nhúng, không trỏ tới tệp ngoài.',
  );
  const outside = 'Dữ liệu GLB vượt ra ngoài bộ đệm.';
  const view = (i: number) => {
    const b = doc.bufferViews?.[i],
      start = b?.byteOffset ?? 0;
    check(b && b.buffer === 0 && Number.isSafeInteger(b.byteLength) && Number.isSafeInteger(start), outside);
    check(start >= 0 && start + b.byteLength <= size, outside);
    return { start, end: start + b.byteLength, stride: b.byteStride };
  };
  // Tightly packed accessors only, as the OpenVietGis writer emits them.
  const read = (index: number, type: string, width: number, components: number[]) => {
    const a = doc.accessors?.[index];
    check(a && !a.sparse && a.type === type && components.includes(a.componentType));
    check(Number.isSafeInteger(a.count) && a.count > 0);
    const b = view(a.bufferView),
      bytes = width * (a.componentType === 5123 ? 2 : 4),
      at = b.start + (a.byteOffset ?? 0);
    check((b.stride ?? bytes) === bytes && Number.isSafeInteger(at), outside);
    check(at >= b.start && at + a.count * bytes <= b.end, outside);
    return { count: a.count as number, at: bin + at, bytes: a.count * bytes, short: a.componentType === 5123 };
  };
  const position = read(primitive.attributes?.POSITION, 'VEC3', 3, [5126]);
  const uv = read(primitive.attributes?.TEXCOORD_0, 'VEC2', 2, [5126]);
  const index = read(primitive.indices, 'SCALAR', 1, [5123, 5125]);
  check(uv.count === position.count && index.count % 3 === 0);
  check(
    index.count / 3 <= MAX_TRIANGLES,
    `Xem 3D tối đa ${MAX_TRIANGLES.toLocaleString('vi-VN')} tam giác; hãy giảm số mặt.`,
  );
  const slice = (r: { at: number; bytes: number }) => buffer.slice(r.at, r.at + r.bytes);
  const positions = new Float32Array(slice(position)),
    uvs = new Float32Array(slice(uv));
  const indices = Uint32Array.from(index.short ? new Uint16Array(slice(index)) : new Uint32Array(slice(index)));
  check(positions.every(Number.isFinite) && uvs.every(Number.isFinite) && indices.every((i) => i < position.count));
  const image = view(doc.images[0].bufferView);
  const jpeg = new Uint8Array(buffer.slice(bin + image.start, bin + image.end));
  const [width, height] = jpegSize(jpeg);
  check(
    width > 0 && height > 0 && width <= MAX_TEXTURE && height <= MAX_TEXTURE,
    `Ảnh vân bề mặt tối đa ${MAX_TEXTURE} px mỗi cạnh.`,
  );
  return { positions, uvs, indices, jpeg, width, height };
}
