// SPEC 116 viewer: cloud.ply checks, LAS 1.4 export, DEM measurements, tile helpers, point view maths
// and the optional report tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { STRIDE, plyHeader, pointBudget, readChunk } from '../src/flycam/viewer/ply.ts';
import { RECORD, SCALE, emptyBounds, lasChunk, lasHeader, utmWkt } from '../src/flycam/viewer/las.ts';
import { profile, sample, surfaceLength, volume } from '../src/flycam/viewer/measure.ts';
import { RAMPS, colorize, evict, fit, halve, halvings, levelFor, tileRect, visibleTiles, zoomAt } from '../src/flycam/viewer/tiles.ts';
import { HOME, adapt, orbitMatrix, toScreen } from '../src/flycam/viewer/points.ts';
import { parseResult } from '../src/flycam/results.ts';

const PROPS = ['double x', 'double y', 'double z', 'uchar red', 'uchar green', 'uchar blue'];
/** Binary PLY bytes; `declared` and `props` let a test break the header. */
function ply(points, { declared = points.length, props = PROPS, format = 'binary_little_endian 1.0' } = {}) {
  const head = new TextEncoder().encode(
    `ply\nformat ${format}\ncomment test\nelement vertex ${declared}\n${props.map((p) => 'property ' + p).join('\n')}\nend_header\n`,
  );
  const out = new Uint8Array(head.length + points.length * STRIDE),
    d = new DataView(out.buffer);
  out.set(head);
  points.forEach(([x, y, z, r, g, b], i) => {
    const o = head.length + i * STRIDE;
    [x, y, z].forEach((v, k) => d.setFloat64(o + 8 * k, v, true));
    out.set([r, g, b], o + 24);
  });
  return { bytes: out, offset: head.length };
}
const pts = (n) => Array.from({ length: n }, (_, i) => [500000 + i * 1.5, 1200000 - i * 0.25, 30 + i * 0.001, i, 2 * i, 255 - i]);

test('cloud.ply header is checked against format, properties, vertex count and byte length', () => {
  const good = ply(pts(5));
  assert.deepEqual(plyHeader(good.bytes, good.bytes.length), { count: 5, offset: good.offset });
  const broken = [
    [good.bytes, good.bytes.length - 1, /thiếu 1 byte/],
    [ply(pts(5), { declared: 6 }).bytes, ply(pts(5), { declared: 6 }).bytes.length, /thiếu 27 byte so với 6 điểm/],
    [ply(pts(5), { props: [...PROPS.slice(0, 5), 'uchar alpha'] }).bytes, 0, /thuộc tính lạ/],
    [ply(pts(5), { props: ['float x', ...PROPS.slice(1)] }).bytes, 0, /thuộc tính lạ/],
    [ply([], { format: 'ascii 1.0' }).bytes, 0, /văn bản/],
    [ply([], { declared: 0 }).bytes, 0, /thiếu số đỉnh/],
    [new TextEncoder().encode('ply\nformat binary_little_endian 1.0\n'), 0, /end_header/],
  ];
  for (const [bytes, size, reason] of broken) assert.throws(() => plyHeader(bytes, size || bytes.length), reason);
});

test('cloud.ply chunks keep an even sample relative to a float64 origin', () => {
  const all = pts(10),
    { bytes, offset } = ply(all),
    body = bytes.slice(offset).buffer;
  const origin = [500000, 1200000, 30];
  const run = (keep) => {
    const pos = new Float32Array(3 * keep),
      rgb = new Uint8Array(3 * keep),
      state = { acc: 0, at: 0 };
    // Two chunks split on a record boundary, as the worker reads them.
    readChunk(body.slice(0, 4 * STRIDE), 10, keep, origin, pos, rgb, state);
    readChunk(body.slice(4 * STRIDE), 10, keep, origin, pos, rgb, state);
    return { pos, rgb, kept: state.at };
  };
  const full = run(10);
  assert.equal(full.kept, 10);
  assert.ok(Math.abs(full.pos[3 * 7] - 10.5) < 1e-6 && Math.abs(full.pos[3 * 7 + 2] - 0.007) < 1e-6);
  assert.deepEqual([...full.rgb.slice(21, 24)], [7, 14, 248]);
  const half = run(4);
  assert.equal(half.kept, 4);
  // Every 2.5th point: indices 2, 4, 7, 9.
  assert.deepEqual([...half.rgb].filter((_, i) => i % 3 === 0), [2, 4, 7, 9]);
  assert.equal(pointBudget(), 5000000);
  assert.equal(pointBudget(4), 2500000);
  assert.equal(pointBudget(32), 5000000);
});

test('LAS 1.4 PDRF 7 keeps count, millimetre coordinates, RGB and the UTM WKT', () => {
  const all = pts(3),
    { bytes, offset } = ply(all);
  const origin = [500000, 1200000, 0],
    bounds = emptyBounds();
  const records = new DataView(lasChunk(bytes.slice(offset).buffer, origin, bounds));
  const wkt = utmWkt(32648);
  const head = new DataView(lasHeader(3, origin, bounds, wkt, new Date(Date.UTC(2026, 11, 17))));
  const u8 = new Uint8Array(head.buffer);
  const text = (a, n) => new TextDecoder().decode(u8.slice(a, a + n)).replace(/\0+$/, '');
  assert.equal(text(0, 4), 'LASF');
  assert.deepEqual([u8[24], u8[25], u8[104]], [1, 4, 7]);
  assert.equal(head.getUint16(6, true) & 16, 16);
  assert.equal(head.getUint16(94, true), 375);
  assert.equal(head.getUint16(105, true), RECORD);
  assert.equal(head.getUint32(96, true), head.byteLength);
  assert.equal(head.getUint32(100, true), 1);
  assert.equal(head.getBigUint64(247, true), 3n);
  assert.equal(head.getUint32(107, true), 0);
  assert.equal(head.getFloat64(131, true), SCALE);
  for (let k = 0; k < 3; k++) {
    const values = all.map((p) => p[k]);
    assert.ok(Math.abs(head.getFloat64(179 + 16 * k, true) - Math.max(...values)) <= 0.0005);
    assert.ok(Math.abs(head.getFloat64(187 + 16 * k, true) - Math.min(...values)) <= 0.0005);
  }
  all.forEach((p, i) => {
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(origin[k] + records.getInt32(i * RECORD + 4 * k, true) * SCALE - p[k]) <= 0.0005);
    assert.equal(records.getUint8(i * RECORD + 14), 0x11);
    assert.equal(records.getUint16(i * RECORD + 30, true), p[3] * 257);
  });
  assert.equal(text(375 + 2, 16), 'LASF_Projection');
  assert.equal(head.getUint16(375 + 18, true), 2112);
  assert.ok(text(375 + 54, head.getUint16(375 + 20, true)).endsWith('AUTHORITY["EPSG","32648"]]'));
  assert.match(utmWkt(32748), /UTM zone 48S.*"false_northing",10000000/);
  assert.equal(utmWkt(3405), undefined);
  assert.equal(utmWkt(undefined), undefined);
  assert.equal(new DataView(lasHeader(0, origin, emptyBounds())).getUint32(100, true), 0);
  assert.throws(() => lasChunk(ply([[1e9, 0, 0, 0, 0, 0]]).bytes.slice(ply([]).offset).buffer, origin, emptyBounds()), /quá xa/);
});

/** Grid of w x h cells (gsd metres) with z(i, j) at cell centres. */
const grid = (w, h, gsd, z, noData) => {
  const g = { z: new Float32Array(w * h), width: w, height: h, x0: 0, y0: 0, gsd, noData };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) g.z[j * w + i] = z(i, j);
  return g;
};

test('surface length on a slope is L·√(1+s²) within 0.1% and the profile samples every half cell', () => {
  const gsd = 0.5,
    s = 0.3,
    g = grid(240, 40, gsd, (i) => 100 + s * (i + 0.5) * gsd);
  const line = [
    [20, 20],
    [220, 20],
  ];
  const L = 200 * gsd,
    { length, skipped } = surfaceLength(g, line);
  assert.equal(skipped, 0);
  assert.ok(Math.abs(length / (L * Math.sqrt(1 + s * s)) - 1) <= 0.001, String(length));
  const p = profile(g, line);
  assert.ok(p.length >= 2 * 200 + 1);
  assert.ok(Math.abs(p.at(-1).d - L) < 1e-9);
  assert.ok(Math.abs(sample(g, 100, 20) - (100 + s * 100 * gsd)) < 1e-4);
});

test('box volume on a plane is within 0.5% for the lowest, mean and given base; NoData cells are counted', () => {
  const gsd = 0.5,
    h = 2,
    inBox = (i, j) => i >= 50 && i < 100 && j >= 20 && j < 40;
  const g = grid(150, 60, gsd, (i, j) => 10 + (inBox(i, j) ? h : 0));
  const poly = [
    [40, 10],
    [110, 10],
    [110, 50],
    [40, 50],
  ];
  const expected = 50 * 20 * gsd * gsd * h;
  for (const base of ['min', 'mean', 10]) {
    const v = volume(g, poly, base);
    assert.equal(v.base, 10);
    assert.ok(Math.abs(v.cut / expected - 1) <= 0.005, base + ' ' + v.cut);
    assert.equal(v.fill, 0);
    assert.equal(v.area, 70 * 40 * gsd * gsd);
    assert.equal(v.skipped, 0);
  }
  assert.equal(volume(g, poly, 13).fill, 70 * 40 * gsd * gsd * 3 - expected);
  g.noData = -9999;
  g.z[30 * 150 + 60] = -9999;
  const holed = volume(g, poly, 'min');
  assert.equal(holed.skipped, 1);
  assert.ok(Math.abs(holed.cut - (expected - gsd * gsd * h)) < 1e-6);
});

test('tile pyramid helpers pick the level, the visible tiles and keep the cursor point on zoom', () => {
  const levels = halvings(8192, 8192);
  assert.deepEqual(levels.map((l) => l.width), [8192, 4096, 2048, 1024, 512, 256]);
  assert.equal(levelFor(1, levels), 0);
  assert.equal(levelFor(0.1, levels), 3);
  assert.equal(levelFor(0.001, levels), 5);
  const view = fit(levels[0], 1440, 800);
  assert.equal(view.scale, 800 / 8192);
  assert.equal(visibleTiles(view, 1440, 800, levels, 3).length, 16);
  const odd = halvings(10000, 9000);
  assert.deepEqual(tileRect('0/39/35', odd), { level: 0, tx: 39, ty: 35, w: 16, h: 40, x: 9984, y: 8960, width: 16, height: 40 });
  const z = zoomAt(view, 2, 300, 200, view.scale, 8);
  assert.ok(Math.abs(view.x + 300 / view.scale - (z.x + 300 / z.scale)) < 1e-9);
  assert.equal(zoomAt(view, 1e6, 0, 0, view.scale, 8).scale, 8);
  const h = halve(new Float32Array([1, 3, -9999, 5]), 2, 2, 1, -9999);
  assert.deepEqual([...h.data], [3]);
});

test('the tile cache drops the oldest tiles off screen but never one on screen', () => {
  const sizes = [['a', 4], ['b', 4], ['c', 4], ['d', 4]];
  assert.deepEqual(evict(sizes, 16, 8, new Set()), ['a', 'b']);
  assert.deepEqual(evict(sizes, 16, 8, new Set(['a', 'c'])), ['b', 'd']);
  // More tiles on screen than the cap holds (DPR 2): nothing is dropped, so nothing is asked for again.
  assert.deepEqual(evict(sizes, 16, 8, new Set(['a', 'b', 'c', 'd'])), []);
  assert.deepEqual(evict(sizes, 8, 8, new Set()), []);
});

/** Little-endian single-strip uncompressed float32 TIFF: the layout surface.ts writes for dsm.tif. */
function floatStrip(w, h, values) {
  const tags = [[256, 4, w], [257, 4, h], [258, 3, 32], [259, 3, 1], [262, 3, 1], [273, 4, 256], [277, 3, 1], [278, 4, h], [279, 4, values.byteLength], [284, 3, 1], [339, 3, 3]];
  const head = Buffer.alloc(256);
  head.write('II', 0, 'latin1');
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(8, 4);
  head.writeUInt16LE(tags.length, 8);
  tags.forEach(([id, type, v], i) => {
    head.writeUInt16LE(id, 10 + 12 * i);
    head.writeUInt16LE(type, 12 + 12 * i);
    head.writeUInt32LE(1, 14 + 12 * i);
    head.writeUInt32LE(v, 18 + 12 * i);
  });
  return new Blob([head, values]);
}

test('a PNG preview replaces a single-strip 8-bit GeoTIFF without reading the strip; float strips are read', async () => {
  // tiles.worker.ts imports its siblings without an extension (Vite style), assigns onmessage and
  // reads blobs through geotiff's FileReader source.
  register('data:text/javascript,' + encodeURIComponent('export async function resolve(s, c, next) { try { return await next(s, c); } catch (e) { if (/^[.][.]?[/]/.test(s)) return next(s + ".ts", c); throw e; } }'));
  globalThis.onmessage = null;
  globalThis.FileReader ??= class {
    readAsArrayBuffer(b) {
      b.arrayBuffer().then((r) => ((this.result = r), this.onload()));
    }
  };
  const { tiff } = await import('../src/flycam/viewer/tiles.worker.ts');
  const { writeArrayBuffer } = await import('geotiff');
  const w = 600,
    h = 400,
    ends = [];
  class Counted extends Blob {
    slice(a, b) {
      ends.push(b);
      return super.slice(a, b);
    }
  }
  // Single strip, uncompressed, 4 x 8-bit samples: the layout surface.ts writes for ortho.tif.
  const rgba = new Counted([writeArrayBuffer(new Uint8Array(w * h * 4).fill(7), { width: w, height: h })]);
  assert.equal(await tiff(rgba, undefined, true), undefined);
  assert.ok(Math.max(...ends) < w * h, 'only the header is read, not the ' + w * h * 4 + ' byte strip: ' + Math.max(...ends));
  assert.equal((await tiff(rgba)).label, 'GeoTIFF một dải');
  assert.ok(Math.max(...ends) >= w * h * 4);
  // geotiff's writer is big-endian (geotiff reads it); surface.ts writes little-endian (bytes taken as is).
  const z = Float32Array.from({ length: w * h }, (_, i) => 20 + i * 0.25);
  for (const blob of [new Blob([writeArrayBuffer(z, { width: w, height: h })]), floatStrip(w, h, z)]) {
    const dem = await tiff(blob, undefined, true);
    assert.equal(dem.float, true);
    assert.deepEqual([...(await dem.read(0, 597, 398, 600, 400))], [...z.subarray(398 * w + 597, 398 * w + 600), ...z.subarray(399 * w + 597, 399 * w + 600)]);
  }
});

test('colour ramps, hillshade on a flat tile and NoData transparency', () => {
  const z = new Float32Array(9).fill(5);
  z[4] = -9999;
  const style = { ramp: 'Xám', shade: true, range: [0, 10] };
  const out = colorize(z, 3, 3, 0, 0, 3, 3, style, 1, -9999);
  const mid = RAMPS['Xám'][0].map((v, k) => Math.round((v + RAMPS['Xám'][1][k]) / 2));
  assert.deepEqual([...out.slice(0, 4)], [...mid, 255]);
  assert.equal(out[4 * 4 + 3], 0);
  assert.ok(Object.keys(RAMPS).length >= 3);
  // Same height at the centre; rising to the south (rows go south) the slope faces north, towards
  // the north-west light, so it is brighter than the slope facing south.
  const tilt = (sign) => colorize(new Float32Array([5 - sign, 5 - sign, 5 - sign, 5, 5, 5, 5 + sign, 5 + sign, 5 + sign]), 3, 3, 1, 1, 1, 1, style, 1)[0];
  assert.ok(tilt(1) > tilt(-1) + 50, tilt(1) + ' ' + tilt(-1));
});

test('orbit matrix puts the centre mid-canvas and the point budget adapts within bounds', () => {
  const m = orbitMatrix(HOME, 800, 600, 100);
  assert.deepEqual(toScreen(m, [0, 0, 0], 800, 600), [400, 300]);
  const [x] = toScreen(orbitMatrix({ yaw: 0, pitch: 0, zoom: 1 }, 800, 600, 100), [100, 0, 0], 800, 600);
  assert.ok(Math.abs(x - (400 + 600 * 0.45)) < 1e-3);
  assert.equal(adapt(100000, 10, 2e6), 130000);
  assert.equal(adapt(100000, 60, 2e6), 70000);
  assert.equal(adapt(100000, 30, 2e6), 100000);
  assert.equal(adapt(1.9e6, 10, 2e6), 2e6);
  assert.equal(adapt(21000, 60, 2e6), 20000);
});

test('report stages, marker and camera residuals and run settings are optional but checked', () => {
  const base = {
    version: 1, id: 'run', project: 'p', source: 'hash', status: 'complete', fit: {}, config: {},
    files: {}, warnings: [], unregistered: [], cameras: [], points: [], error: 0, seconds: 2,
  };
  const ok = { id: 'p', source: 'hash' };
  const parse = (v) => parseResult(JSON.stringify(v), ok, 'run');
  assert.equal(parse(base).stages, undefined);
  const full = {
    ...base,
    stages: [
      { name: 'match', seconds: 1.2 },
      { name: 'dense', seconds: 0.8 },
    ],
    fit: {
      markers: [
        { id: 'GCP1', role: 'control', dx: 0.01, dy: -0.02, dz: 0.03, rays: 4 },
        { id: 'CP1', role: 'check', dx: 0.05, dy: 0, dz: -0.04, rays: 3 },
      ],
      cameras: [{ index: 0, dx: 0.5, dy: -0.2, dz: 1.1 }],
    },
    config: { focalSource: 'exif', pairing: 'gps', freeMiB: 9000 },
  };
  assert.equal(parse(full).fit.markers[1].role, 'check');
  for (const bad of [
    { stages: [{ name: '', seconds: 1 }] },
    { stages: [{ name: 'match', seconds: -1 }] },
    { stages: { match: 1 } },
    { fit: { markers: [{ id: 'A', role: 'tie', dx: 0, dy: 0, dz: 0, rays: 2 }] } },
    { fit: { markers: [{ id: 'A', role: 'check', dx: 0, dy: 0, dz: 0, rays: 1.5 }] } },
    { fit: { cameras: [{ index: -1, dx: 0, dy: 0, dz: 0 }] } },
    { fit: { cameras: [{ index: 0, dx: 0, dy: 0 }] } },
    { config: { focalSource: 'guess' } },
    { config: { pairing: 'nearest' } },
    { config: { freeMiB: -1 } },
  ])
    assert.throws(() => parse({ ...full, ...bad }), /Bảng báo cáo/);
});
