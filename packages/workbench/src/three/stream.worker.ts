import {visibility} from '../visibility';
import { guard, declared } from '../gis/cloudLoad';
import { local, type XYZ } from '../gis/pointCloud';
const Mi = 1048576,
  preview = 120000,
  limit = 320000;
type Block = { at: number; n: number; size: number };
type Codec = {
  memory: WebAssembly.Memory;
  input: (n: number) => number;
  table: (variable: number) => number;
  decode: (header: number, n: number, stride: number) => number;
};
const slice = async (f: File, start: number, n: number) => {
  guard(start >= 0 && n > 0 && n <= 32 * Mi && start + n <= f.size);
  return new DataView(await f.slice(start, start + n).arrayBuffer());
};
async function chunks(f: File, offset: number, n: number, stride: number, vlr: Uint8Array) {
  const url = new URL('./laz.wasm', import.meta.url);
  const { instance } = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer());
  const wasm = instance.exports as unknown as Codec;
  const put = (v: DataView, head?: Uint8Array) => {
    const prefix = head?.byteLength || 0,
      p = wasm.input(v.byteLength + prefix);
    guard(p > 0);
    const bytes = new Uint8Array(wasm.memory.buffer);
    if (head) bytes.set(head, p);
    bytes.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), p + prefix);
  };
  const fixed = new DataView(vlr.buffer, vlr.byteOffset).getUint32(12, true);
  const variable = fixed === 4294967295 || !fixed;
  let table = Number((await slice(f, offset, 8)).getBigInt64(0, true));
  if (table === -1) table = Number((await slice(f, f.size - 8, 8)).getBigInt64(0, true));
  guard(table > offset + 8 && table + 8 <= f.size, 'Thiếu bảng khối LAZ.');
  const raw = await slice(f, table, Math.min(16 * Mi, f.size - table));
  const len = raw.getUint32(4, true);
  guard(len > 0 && len <= 500000 && raw.getUint32(0, true) === 0);
  put(raw);
  const ptr = wasm.table(+variable);
  guard(ptr > 0, 'Không đọc được bảng LAZ.');
  const t = new Uint32Array(wasm.memory.buffer, ptr, len * 2),
    blocks: Block[] = [];
  let at = offset + 8,
    remaining = n;
  for (let i = 0; i < len; i++) {
    const size = t[2 * i],
      count = variable ? t[2 * i + 1] : Math.min(fixed, remaining);
    guard(
      count > 0 &&
        count <= remaining &&
        size &&
        size + vlr.length <= 32 * Mi &&
        count * stride <= 32 * Mi &&
        at + size <= table,
    );
    blocks.push({ at, n: count, size });
    at += size;
    remaining -= count;
  }
  guard(remaining === 0);
  return {
    blocks,
    read: async (b: Block) => {
      put(await slice(f, b.at, b.size), vlr);
      const p = wasm.decode(vlr.byteLength, b.n, stride);
      guard(p > 0, 'Khối LAZ bị lỗi.');
      return new DataView(wasm.memory.buffer, p, b.n * stride);
    },
  };
}
async function source(f: File) {
  const h = await slice(f, 0, Math.min(65536, f.size));
  let n = 0,
    stride = 0,
    start = 0,
    epsg = 0,
    rgb = -1,
    vlr: Uint8Array | undefined;
  let axis: (v: DataView, k: number, a: number) => number;
  const ply = /\.ply$/i.test(f.name);
  const mesh = /[.]stl$/i.test(f.name);
  if (mesh) {
    start = 84;
    stride = 50;
    n = h.getUint32(80, true);
    guard(start + n * stride === f.size, 'STL lớn cần dạng nhị phân.');
    axis = (v, k, a) => v.getFloat32(k + 12 + a * 4, true);
  } else if (ply) {
    const text = new TextDecoder('latin1').decode(h);
    const head = text.match(/^ply\r?\nformat binary_little_endian[^]*?end_header\r?\n/)?.[0];
    guard(head && !/element face [1-9]/.test(head));
    n = Number(head.match(/element vertex (\d+)/)?.[1]);
    start = head.length;
    const props = [
      ...head
        .split(/element vertex \d+\r?\n/)[1]
        .split('element ')[0]
        .matchAll(/property (\w+) (\w+)/g),
    ];
    const sizes: Record<string, number> = {
      float: 4,
      float32: 4,
      double: 8,
      float64: 8,
      int: 4,
      uint: 4,
      uchar: 1,
      uint8: 1,
      char: 1,
      short: 2,
      ushort: 2,
    };
    guard(
      props
        .slice(0, 3)
        .map((p) => p[2])
        .join() === 'x,y,z' && props.slice(0, 3).every((p) => /^(double|float|float32|float64)$/.test(p[1])),
    );
    const offsets = props.map((p) => {
      const a = stride;
      stride += sizes[p[1]];
      return a;
    });
    const red = props.findIndex((p) => p[2] === 'red');
    if (
      red >= 0 &&
      props
        .slice(red, red + 3)
        .map((p) => p[2])
        .join() === 'red,green,blue' &&
      props.slice(red, red + 3).every((p) => sizes[p[1]] === 1)
    )
      rgb = offsets[red];
    axis = (v, k, a) =>
      sizes[props[a][1]] === 4 ? v.getFloat32(k + offsets[a], true) : v.getFloat64(k + offsets[a], true);
  } else {
    guard(h.getUint32(0) === 0x4c415346 && h.getUint8(24) === 1 && h.getUint8(25) <= 4);
    n = (h.getUint8(25) === 4 ? Number(h.getBigUint64(247, true)) : 0) || h.getUint32(107, true);
    start = h.getUint32(96, true);
    stride = h.getUint16(105, true);
    const raw = h.getUint8(104),
      type = raw & 63;
    guard(start >= 227 && start <= 16 * Mi && stride >= [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67][type]);
    rgb = type === 2 ? 20 : [3, 5].includes(type) ? 28 : [7, 8, 10].includes(type) ? 30 : -1;
    const scale = [0, 1, 2].map((i) => h.getFloat64(131 + 8 * i, true)),
      offset = scale.map((_, i) => h.getFloat64(155 + 8 * i, true));
    guard(scale.every((x) => Number.isFinite(x) && x > 0));
    axis = (v, k, a) => v.getInt32(k + a * 4, true) * scale[a] + offset[a];
    const header = await slice(f, 0, start);
    let pos = h.getUint16(94, true);
    for (let i = 0; i < h.getUint32(100, true); i++) {
      guard(pos + 54 <= start);
      const id = header.getUint16(pos + 18, true),
        len = header.getUint16(pos + 20, true);
      const user = new TextDecoder()
        .decode(new Uint8Array(header.buffer, pos + 2, 16))
        .split('\0')[0]
        .trim();
      pos += 54;
      guard(pos + len <= start);
      if (user === 'laszip encoded' && id === 22204) vlr = new Uint8Array(header.buffer, pos, len);
      if (user === 'LASF_Projection') epsg ||= declared(header, pos, len, id) || 0;
      pos += len;
    }
    guard(!!(raw & 128) === !!vlr);
  }
  guard(n > 0 && n <= 1e9 && stride >= 12 && stride <= 1024);
  const width = Math.floor((2 * Mi) / stride);
  if (!vlr) guard(start + n * stride <= f.size);
  const reader = vlr
    ? await chunks(f, start, n, stride, vlr)
    : {
        blocks: Array.from({ length: Math.ceil(n / width) }, (_, i) => {
          const m = Math.min(width, n - i * width);
          return { at: start + i * width * stride, n: m, size: m * stride };
        }),
        read: (b: Block) => slice(f, b.at, b.size),
      };
  const color = (v: DataView, k: number) =>
    rgb < 0
      ? 0xced85b
      : ply
        ? v.getUint8(k + rgb) | (v.getUint8(k + rgb + 1) << 8) | (v.getUint8(k + rgb + 2) << 16)
        : v.getUint8(k + rgb + 1) | (v.getUint8(k + rgb + 3) << 8) | (v.getUint8(k + rgb + 5) << 16);
  return { ...reader, n, epsg, axis, color, stride, compressed: !!vlr, mesh };
}
type Box = {
  x: number;
  y: number;
  X: number;
  Y: number;
  z: number;
  Z: number;
  block: Block;
  start: number;
  n: number;
};
const pages: Box[] = [];
let select:ReturnType<typeof visibility>|undefined,threads=1,gpu=false;
let revision = 0,
  disposed = false;
let src: Awaited<ReturnType<typeof source>>;
let transform: (x: number, y: number, z: number) => XYZ;
let offset: XYZ;
let geo = false;
let packedFile: File | undefined;
// Optional LAZ acceleration. Data is regenerated from the original if quota runs out.
async function temporary(key: string) {
  const dir = await navigator.storage.getDirectory();
  const file = await dir.getFileHandle(key, { create: true });
  return { file, out: await file.createWritable() };
}
function send(data: Record<string, unknown>, a?: Float32Array) {
  self.postMessage(data, { transfer: a ? [a.buffer as ArrayBuffer] : [] });
}
async function index(file: File, anchor: XYZ | undefined, code: number, key: string) {
  const { n, epsg, axis, color, stride, blocks, read, compressed } = (src = await source(file));
  if (code && epsg && code !== epsg) throw Error('EPSG không khớp tệp.');
  const crs = epsg || code;
  const vertices = src.mesh ? 3 : 1;
  guard(!src.mesh || ![4326, 3857].includes(crs), 'STL cần tọa độ phẳng.');
  const overview = new Float32Array(preview * 4 * vertices),
    bits = new Uint32Array(overview.buffer);
  let m = 0;
  const count = Math.min(blocks.length, compressed ? 10 : 40);
  let to: ReturnType<typeof local> | undefined;
  for (let j = 0; j < count; j++) {
    const block = blocks[Math.floor(((blocks.length - 1) * j) / Math.max(1, count - 1))];
    const samples = Math.min(block.n, Math.floor(preview / count));
    const v = await read(compressed ? block : { ...block, size: samples * stride });
    const transform = (to ??= local(crs, (anchor ??= [axis(v, 0, 0), axis(v, 0, 1), axis(v, 0, 2)])));
    for (let i = 0; i < samples; i++) {
      const k = (compressed ? Math.floor((i * block.n) / samples) : i) * stride;
      for (let a = 0; a < vertices * 3; a += 3) {
        const [x, y, z] = transform([axis(v, k, a), axis(v, k, a + 1), axis(v, k, a + 2)]);
        guard(Number.isFinite(x + y + z));

        overview.set([x, y, z], 4 * m);
        bits[4 * m + 3] = color(v, k);
        m++;
      }
    }
  }
  const initial = overview.slice(0, m * 4);
  send({ kind: 'preview', points: initial, n: n * vertices, anchor, crs }, initial);

  offset = anchor!;
  geo = crs === 4326 || crs === 3857;
  transform = (x, y, z) => to!([x, y, z]);
  let seen = 0,
    progress = 0;
  let temp = compressed && n > 1e6 && n <= 120e6 ? await temporary(key).catch(() => undefined) : undefined;
  let position = 0;
  const step = Math.ceil(n / preview),
    uniform = new Float32Array(Math.ceil(n / step) * 4 * vertices),
    rgba = new Uint32Array(uniform.buffer);
  let next = 0,
    j = 0;
  // LAS/PLY leaves refer to original byte ranges. LAZ retains the source chunk as fallback.
  for (const block of blocks) {
    const v = await read(block);
    if (disposed) return;
    const packed = temp ? new Float32Array(block.n * 4) : undefined;
    const bits = packed ? new Uint32Array(packed.buffer) : undefined;
    for (let a = 0; a < block.n; a += 1024) {
      const stop = Math.min(a + 1024, block.n);
      let x0 = Infinity,
        y0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity,
        z1 = -Infinity;
      for (let k = a * stride; k < stop * stride; k += stride) {
        let x = axis(v, k, 0),
          y = axis(v, k, 1),
          z = axis(v, k, 2);
        if (geo) [x, y, z] = transform(x, y, z);
        else {
          x -= offset[0];
          y -= offset[1];
          z -= offset[2];
        }
        if (!Number.isFinite(x + y + z)) throw Error('Tọa độ không hợp lệ');
        if (packed && bits) {
          const ix = (k / stride) * 4;
          packed[ix] = x;
          packed[ix + 1] = y;
          packed[ix + 2] = z;
          bits[ix + 3] = color(v, k);
        }
        const sample = seen + k / stride === next;
        if (sample) {
          uniform[j] = x;
          uniform[j + 1] = y;
          uniform[j + 2] = z;
          rgba[j + 3] = color(v, k);
          j += 4;
          next += step;
        }
        if (src.mesh)
          for (let t = 3; t < 9; t += 3) {
            const px = axis(v, k, t) - offset[0],
              py = axis(v, k, t + 1) - offset[1],
              pz = axis(v, k, t + 2) - offset[2];
            guard(Number.isFinite(px + py + pz));
            x0 = Math.min(x0, px);
            y0 = Math.min(y0, py);
            z0 = Math.min(z0, pz);
            x1 = Math.max(x1, px);
            y1 = Math.max(y1, py);
            z1 = Math.max(z1, pz);
            if (sample) {
              uniform[j] = px;
              uniform[j + 1] = py;
              uniform[j + 2] = pz;
              rgba[j + 3] = color(v, k);
              j += 4;
            }
          }
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        z0 = Math.min(z0, z);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
        z1 = Math.max(z1, z);
      }
      pages.push({ x: x0, y: y0, z: z0, X: x1, Y: y1, Z: z1, block, start: a, n: stop - a });
    }
    if (temp && packed) {
      try {
        await temp.out.write(packed);
      } catch {
        await temp.out.abort().catch(() => {});
        temp = undefined;
      }
    }
    seen += block.n;
    if (seen / n >= progress + 0.05) {
      progress = seen / n;
      send({ kind: 'progress', percent: Math.floor(100 * progress) });
    }
  }
  if (temp)
    try {
      await temp.out.close();
      const saved = await temp.file.getFile();
      if (saved.size === n * 16) {
        packedFile = saved;
        for (const b of blocks) {
          b.at = position;
          b.size = b.n * 16;
          position += b.size;
        }
      }
    } catch {
      /* use original LAZ blocks */
    }
  send({ kind: 'ready', cells: pages.length, bytes: position, uniform }, uniform);
}
type Query = { planes: number[][]; revision: number };
const lru = new Map<number, DataView>();
let used = 0;
async function query(q: Query) {
  revision = q.revision;
  const stride = packedFile ? 16 : src.stride,
    compressed = src.compressed && !packedFile;
  const axis = packedFile ? (v: DataView, k: number, i: number) => v.getFloat32(k + i * 4, true) : src.axis;
  const color = packedFile ? (v: DataView, k: number) => v.getUint32(k + 12, true) : src.color;
  const ranges: { block: Block; spans: [number, number][] }[] = [];
  const ids=await (select??=visibility(pages,threads,gpu))(q.planes);
  if(disposed||revision!==q.revision)return;
  for(const id of ids){
    const c=pages[id];
    if (
      q.planes.some(
        ([a, b, d, w]) => a * (a > 0 ? c.X : c.x) + b * (b > 0 ? c.Y : c.y) + d * (d > 0 ? c.Z : c.z) + w < 0,
      )
    )
      continue;
    const last = ranges.at(-1);
    if (compressed) {
      if (last?.block === c.block) last.spans.push([c.start, c.n]);
      else ranges.push({ block: c.block, spans: [[c.start, c.n]] });
    } else {
      const at = c.block.at + c.start * stride;
      if (last && last.block.at + last.block.size === at && last.block.size < 2 * Mi) {
        last.block.size += c.n * stride;
        last.spans[0][1] += c.n;
        last.block.n += c.n;
      } else ranges.push({ block: { at, size: c.n * stride, n: c.n }, spans: [[0, c.n]] });
    }
  }
  const vertices = src.mesh ? 3 : 1,
    budget = Math.floor(limit / vertices);
  const out = new Float32Array(limit * 4),
    packed = new Uint32Array(out.buffer);
  let n = 0,
    read = 0,
    seed = 35;
  for (let i = 0; i < ranges.length; i++) {
    if (i % 128 === 0) await new Promise((r) => setTimeout(r, 0));
    if (disposed || revision !== q.revision) return;
    const { block, spans } = ranges[i];
    let v = lru.get(block.at);
    if (v && v.byteLength === block.n * stride) {
      lru.delete(block.at);
      lru.set(block.at, v);
    } else {
      if (v) {
        lru.delete(block.at);
        used -= v.byteLength;
      }
      v = packedFile ? await slice(packedFile, block.at, block.size) : await src.read(block);
      if (disposed || revision !== q.revision) return;
      read += block.size;
      if (compressed) v = new DataView(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
      used += v.byteLength;
      lru.set(block.at, v);
      while (used > 48 * Mi) {
        const key = lru.keys().next().value!;
        used -= lru.get(key)!.byteLength;
        lru.delete(key);
      }
    }
    for (const [a, length] of spans)
      for (let k = a * stride; k < (a + length) * stride; k += stride) {
        let x = axis(v, k, 0),
          y = axis(v, k, 1),
          z = axis(v, k, 2);
        if (!packedFile) {
          if (geo) [x, y, z] = transform(x, y, z);
          else {
            x -= offset[0];
            y -= offset[1];
            z -= offset[2];
          }
        }
        let visible = true;
        for (const p of q.planes)
          if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) {
            if (src.mesh) {
              const side = (t: number) =>
                p[0] * (axis(v!, k, t) - offset[0]) +
                p[1] * (axis(v!, k, t + 1) - offset[1]) +
                p[2] * (axis(v!, k, t + 2) - offset[2]) +
                p[3];
              if (side(3) >= 0 || side(6) >= 0) continue;
            }
            visible = false;
            break;
          }
        if (!visible) continue;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const slot = n < budget ? n : Math.floor((seed / 4294967296) * (n + 1));
        n++;
        if (slot >= budget) continue;
        const j = 4 * slot * vertices;
        out[j] = x;
        out[j + 1] = y;
        out[j + 2] = z;
        packed[j + 3] = color(v, k);
        if (src.mesh)
          for (let t = 1; t <= 2; t++) {
            for (let u = 0; u < 3; u++) out[j + t * 4 + u] = axis(v, k, t * 3 + u) - offset[u];
            packed[j + t * 4 + 3] = packed[j + 3];
          }
      }
  }
  const points = out.slice(0, 4 * vertices * Math.min(n, budget));
  send({ kind: 'detail', revision, points, n: n * vertices, read, cache: used }, points);
}
self.onmessage = async ({ data }) => {
  try {
    if (data.kind === 'close') {
      disposed = true;
      send({ kind: 'closed' });
      return;
    }
    if (data.kind === 'cancel') {
      revision = data.revision;
      return;
    }
    if (data.kind === 'query') return await query(data);
    threads=data.threads||1;gpu=!!data.gpu;
    await index(data.file, data.anchor, data.code, data.key);
  } catch (e) {
    if (!disposed) {
      send({ kind: 'error', message: String(e) });
      send({ kind: 'closed' });
    }
  }
};
