import createLaz from 'laz-perf/lib/worker/laz-perf.js';
import wasm from 'laz-perf/lib/worker/laz-perf.wasm?url';
import { lasCloud, guard } from '../gis/cloudLoad';
const cap = 500000,
  Mi = 1024 ** 2;
// Strided reads of complete records. Keep coordinates double until rebasing.
async function records(
  f: File,
  start: number,
  stride: number,
  n: number,
  read: (v: DataView, k: number) => number[],
) {
  guard(Number.isSafeInteger(n) && n > 0 && stride >= 12 && stride <= 1024 && start + n * stride <= f.size);
  const step = Math.ceil(n / cap),
    points = new Float64Array(Math.ceil(n / step) * 3);
  const chunk = Math.max(1, Math.floor((4 * Mi) / stride));
  for (let a = 0; a < n; a += chunk) {
    const b = Math.min(a + chunk, n),
      v = new DataView(await f.slice(start + a * stride, start + b * stride).arrayBuffer());
    for (let i = Math.ceil(a / step) * step; i < b; i += step)
      points.set(read(v, (i - a) * stride), (3 * i) / step);
  }
  return { points, total: n };
}
async function decode(f: File) {
  guard(f.size > 0 && f.size <= 4 * 1024 * Mi, 'Tệp trống hoặc vượt 4 GiB.');
  if (/\.tiff?$/i.test(f.name)) {
    const { fromBlob } = await import('geotiff');
    const t = await (await fromBlob(f)).getImage(),
      width = t.getWidth(),
      height = t.getHeight();
    guard(
      t.getSamplesPerPixel() === 1 && width * height <= 4e6 && width > 1 && height > 1,
      'DEM cần một kênh, tối đa 4 triệu ô.',
    );
    const [x, y] = t.getOrigin(),
      [gsd, dy] = t.getResolution(),
      keys = t.getGeoKeys();
    guard(
      gsd > 0 && Math.abs(dy + gsd) < gsd * 1e-6 && !t.getFileDirectory().hasTag('ModelTransformation'),
      'DEM cần ô vuông hướng Bắc.',
    );
    const z = Float32Array.from(await t.readRasters({ interleave: true })),
      nd = t.getGDALNoData();
    for (let i = 0; i < z.length; i++) if (!Number.isFinite(z[i]) || z[i] === nd) z[i] = NaN;
    return {
      grid: { x, y, z, width, height, gsd, x0: 0, y0: 0 },
      epsg: keys?.ProjectedCSTypeGeoKey || keys?.GeographicTypeGeoKey,
    };
  }
  if (/\.las$/i.test(f.name) && f.size > 64 * Mi) {
    const h = new DataView(await f.slice(0, 375).arrayBuffer());
    guard(h.getUint32(0) === 0x4c415346 && h.getUint8(104) <= 10 && h.getUint32(96, true) >= 227);
    const n = (h.getUint8(25) === 4 ? Number(h.getBigUint64(247, true)) : 0) || h.getUint32(107, true);
    const scale = [0, 1, 2].map((i) => h.getFloat64(131 + i * 8, true)),
      offset = scale.map((_, i) => h.getFloat64(155 + i * 8, true));
    guard(scale.every((s) => s > 0 && Number.isFinite(s)));
    return records(f, h.getUint32(96, true), h.getUint16(105, true), n, (v, k) =>
      scale.map((s, i) => v.getInt32(k + 4 * i, true) * s + offset[i]),
    );
  }
  if (/\.ply$/i.test(f.name)) {
    const header = new TextDecoder('latin1')
      .decode(await f.slice(0, 65536).arrayBuffer())
      .split(/end_header\r?\n/)[0];
    const n = Number(header.match(/element vertex (\d+)/)?.[1]);
    if (
      n > 0 &&
      !/element face [1-9]/.test(header) &&
      (n > cap || (/format binary_little_endian/.test(header) && !header.includes(' red')))
    ) {
      const body = header.split(/element vertex \d+\r?\n/)[1]?.split(/element /)[0] || '';
      const props = [...body.matchAll(/property (\w+) (\w+)/g)];
      guard(
        props
          .slice(0, 3)
          .map((p) => p[2])
          .join() === 'x,y,z' && !body.includes('list'),
      );
      const start = header.length + 'end_header'.length + (header.includes('\r\n') ? 2 : 1);
      if (header.includes('binary_little_endian')) {
        const size: Record<string, number> = {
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
        const stride = props.reduce((s, p) => s + size[p[1]], 0);
        guard(props.slice(0, 3).every((p) => /^(float|float32|double|float64)$/.test(p[1])));
        const rgb = props.findIndex((p) => p[2] === 'red');
        const color =
          rgb >= 0 &&
          props
            .slice(rgb, rgb + 3)
            .map((p) => p[2])
            .join() === 'red,green,blue' &&
          props.slice(rgb, rgb + 3).every((p) => size[p[1]] === 1);
        const offset = props.slice(0, rgb).reduce((s, p) => s + size[p[1]], 0);
        const colors = color ? new Float32Array(3 * Math.ceil(n / Math.ceil(n / cap))) : undefined;
        const lut = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
        const axes = props.slice(0, 3);
        let j = 0;
        const out = await records(f, start, stride, n, (v, k) => {
          if (colors) for (let h = 0; h < 3; h++) colors[j++] = lut[v.getUint8(k + offset + h)];
          return axes.map((p) => {
            const a = k;
            k += size[p[1]];
            return k - a === 4 ? v.getFloat32(a, true) : v.getFloat64(a, true);
          });
        });
        return { ...out, colors };
      }
      guard(header.includes('format ascii') && n <= f.size);
      const step = Math.ceil(n / cap),
        points = new Float64Array(3 * Math.ceil(n / step)),
        reader = f.slice(start).stream().pipeThrough(new TextDecoderStream()).getReader();
      let tail = '',
        i = 0;
      while (i < n) {
        const { value, done } = await reader.read(),
          rows = (tail + (value || '') + (done ? '\n' : '')).split('\n');
        tail = rows.pop()!;
        guard(tail.length < 65536);
        for (const line of rows) {
          if (i >= n) break;
          if (!(i % step)) {
            const p = line.trim().split(/\s+/, 3).map(Number);
            guard(p.length === 3);
            points.set(p, (3 * i) / step);
          }
          i++;
        }
        if (done) break;
      }
      guard(i === n);
      return { points, total: n };
    }
  }
  guard(f.size <= 256 * Mi, 'Lưới PLY tối đa 256 MiB. Dùng STL nhị phân hoặc 3D Tiles cho mô hình lớn.');
  const data = await f.arrayBuffer();
  if (/\.la[sz]$/i.test(f.name)) {
    const c = await lasCloud(data, 100000, '', undefined, () => createLaz({ locateFile: () => wasm }));
    return { points: c.points, epsg: c.epsg, total: c.count };
  }
  const stl = /\.stl$/i.test(f.name);
  const g = stl
    ? new (await import('three/addons/loaders/STLLoader.js')).STLLoader().parse(data)
    : new (await import('three/addons/loaders/PLYLoader.js')).PLYLoader().parse(data);
  return {
    points: g.attributes.position.array,
    colors: g.attributes.color?.array,
    index: g.index?.array,
    mesh: stl || !!g.index,
  };
}
self.onmessage = async ({ data }) => {
  try {
    const result = await decode(data);
    const buffers = Object.values(result)
      .filter(ArrayBuffer.isView)
      .map((a) => a.buffer);
    self.postMessage(result, { transfer: buffers as ArrayBuffer[] });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
