import test from 'node:test';
import assert from 'node:assert/strict';
import { metrics, parseResult } from '../src/flycam/results.ts';
import { parseMarks, checkMarkers, similarityCrs, validReference } from '../src/flycam/survey.ts';

test('Flycam metre grid uses open distances and closed polygon area at UTM offset', () => {
  const base = [500000, 1200000];
  assert.equal(metrics([base, [500003, 1200004]]).distance, 5);
  assert.equal(metrics([base, [500003, 1200000], [500003, 1200004], [500000, 1200004]]).area, 12);
});
test('Flycam role and observation validation is atomic', () => {
  const a = parseMarks('id,role,x,y,z\r\nP1,control,500000,1200000,20\r\nP2,check,1,2,3');
  assert.equal(a[1].role, 'check');
  for (const s of ['A,check,0,0,1\nA,control,1,1,1', 'P,other,1,1,1', 'P,check,1,,3', 'P,check,NaN,2,3'])
    assert.throws(() => parseMarks(s));
  a[0].observations = [
    [0, 20, 30],
    [1, 30, 40],
  ];
  checkMarkers(a, 2);
  assert.throws(() => checkMarkers(a, 1));
  a[0].observations.push([1, 10, 5]);
  assert.throws(() => checkMarkers(a, 2));
});
test('Flycam run cannot cross project, revision, job or file scope', () => {
  const v = {
    version: 1,
    id: 'run',
    project: 'p',
    source: 'hash',
    status: 'complete',
    fit: {},
    config: {},
    files: {},
    warnings: [],
    unregistered: [],
    cameras: [],
    points: [],
    error: 0,
    seconds: 2,
  };
  const ok = { id: 'p', source: 'hash' };
  assert.equal(parseResult(JSON.stringify(v), ok, 'run').id, 'run');
  for (const patch of [
    { id: 'other' },
    { project: 'q' },
    { source: 'changed' },
    { files: { '../other': 'x' } },
    { points: [[NaN]] },
  ])
    assert.throws(() => parseResult(JSON.stringify({ ...v, ...patch }), ok, 'run'));
});

test('Flycam result maps require a declared digest, accepted positioning and a usable grid', () => {
  const project = { id: 'p', source: 'hash' };
  const grid = { left: 500000, top: 1200000, width: 200, height: 250, gsd: 0.1 };
  const files = { 'ortho.png': 'a'.repeat(64) };
  const parse = (changes) =>
    parseResult(
      JSON.stringify({
        version: 1,
        id: 'run',
        project: project.id,
        source: project.source,
        status: 'complete',
        config: {},
        fit: { epsg: 32648 },
        files,
        grid,
        ties: 42,
        warnings: [],
        unregistered: [],
        cameras: [],
        points: [],
        error: 0.1,
        seconds: 1,
        ...changes,
      }),
      project,
    );
  assert.deepEqual(parse({}).grid, grid);
  for (const patch of [
    { status: 'rejected' },
    { fit: { mode: 'relative' } },
    { grid: undefined },
    { grid: { ...grid, gsd: 0 } },
    { grid: { ...grid, top: null } },
    { grid: { ...grid, width: 0.5 } },
    { files: { 'ortho.png': 'unverified' } },
    { files: [] },
  ])
    assert.throws(() => parse(patch));
  assert.equal(parse({ status: 'rejected', files: {}, grid: undefined }).status, 'rejected');
});

test('Flycam hashes large products in bounded chunks, including a short tail and cancellation', async () => {
  const { createHash } = await import('node:crypto');
  const { hash } = await import('../src/flycam/photos.ts');
  const block = new Uint8Array(8 * 1024 * 1024).fill(93);
  const data = [block, block, block, block, new Uint8Array([17, 36, 255])];
  const reference = createHash('sha256');
  for (const row of data) reference.update(row);
  let reads = 0;
  class Product extends Blob {
    arrayBuffer() {
      throw Error('Unexpected whole product read');
    }
    slice(start, end) {
      assert.ok(end - start <= block.length);
      reads++;
      return super.slice(start, end);
    }
  }
  const product = new Product(data);
  assert.equal(await hash(product), reference.digest('hex'));
  assert.equal(reads, 5);
  await assert.rejects(hash(product, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(reads, 5);
});

test('Flycam independent dense intrinsics, grid alignment, partial edges and checkpoint dependencies', async () => {
  const { sampleColor, cameraFor, changedParts, validQuality, standard, elevations, scaledGrid } =
    await import('../src/flycam/quality.ts');
  const cam = { width: 800, height: 600, cx: 400, cy: 300, focal: 720 };
  assert.deepEqual(cameraFor(cam, 3200, 1600), { width: 1600, height: 1200, cx: 800, cy: 600, focal: 1440 });
  assert.equal(cameraFor(cam, 0, 2000), cam);
  assert.deepEqual(standard, { dense: 1800, dem: 1, ortho: 1 });
  const low = { width: 960, height: 640, cx: 480, cy: 320, focal: 900 };
  assert.equal(cameraFor(low, 3200, 5472).focal, 3000);
  const texture = new Uint8ClampedArray([
    0, 20, 40, 255, 40, 60, 80, 255, 80, 100, 120, 255, 120, 140, 160, 255,
  ]);
  const target = new Uint8ClampedArray(12);
  sampleColor(texture, 2, 2, 1, 1, target, 0);
  sampleColor(texture, 2, 2, 1.99, 1.99, target, 4);
  sampleColor(texture, 2, 2, 0.1, 0.1, target, 8);
  assert.deepEqual([...target], [60, 80, 100, 0, 120, 140, 160, 0, 0, 20, 40, 0]);
  assert.ok(!validQuality({ ...standard, dem: 0 }));
  assert.ok(!validQuality({ ...standard, dense: -1 }));
  const grid = { left: 100, top: 200, width: 3, height: 3, gsd: 0.1 };
  assert.deepEqual(scaledGrid(grid, 2), { ...grid, width: 2, height: 2, gsd: 0.2 });
  assert.deepEqual(
    [...elevations(new Float32Array([3, -9999, 6, 5, 4, 8, -9999, -9999, 9]), grid, 2)],
    [4, 7, -9999, 9],
  );
  assert.deepEqual(changedParts(standard, { ...standard, ortho: 2 }), ['ortho:']);
  assert.deepEqual(changedParts(standard, { ...standard, dem: 4 }), ['ortho:', 'result']);
  assert.deepEqual(changedParts(standard, { ...standard, dense: 640 }), [
    'pair:',
    'dense',
    'ortho:',
    'result',
  ]);
});

test('Flycam GCP table maps headers, separators and CRS and names the bad line (OpenVietGis 096 T005)', () => {
  const vn = parseMarks('N;E;H;id;role\r\n2323049,8;583174,6;0,7;G1;control\n\n2323100;583200;1,5;G2;check', 5897);
  assert.deepEqual(
    vn.map((m) => [m.id, m.role, m.xyz]),
    [
      ['G1', 'control', [583174.6, 2323049.8, 0.7]],
      ['G2', 'check', [583200, 2323100, 1.5]],
    ],
  );
  const tab = parseMarks('id\trole\tx\ty\tz\tsigma\nP1\tcontrol\t500000\t1200000\t20\t0,02', 32648);
  assert.equal(tab[0].sigma, 0.02);
  assert.equal(parseMarks('P1,control,500000,1200000,20,0.03')[0].sigma, 0.03);
  for (const epsg of [4326, 4756]) {
    assert.deepEqual(parseMarks('id,role,lat,lon,h\nG1,control,21.0285,105.8542,12.5', epsg)[0].xyz, [
      105.8542, 21.0285, 12.5,
    ]);
    assert.deepEqual(parseMarks('G1,control,105.8542,21.0285,12.5', epsg)[0].xyz, [105.8542, 21.0285, 12.5]);
    assert.throws(() => parseMarks('G1,control,21.0285,105.8542,12.5', epsg), /dòng 1:.*kinh độ/);
  }
  assert.throws(() => parseMarks('id,role,x,y,z\nP1,control,1,2,3\n\nP2,check,1,,3', 32648), /dòng 4:/);
  assert.throws(() => parseMarks('id,role,x,y,z\nP1,control,1,2,3\nP1,check,4,5,6', 32648), /dòng 3:/);
  assert.throws(() => parseMarks('id,role,x,y\nP1,control,1,2', 32648), /Thiếu cột z ở dòng 1/);
  assert.throws(() => parseMarks('P1,control,1,2,3,0', 32648), /dòng 1:.*σ/);
  assert.throws(() => parseMarks('P1,control,1,2,3', 3857), /4326, 4756/);
  similarityCrs(32648, 'Hòn Dấu');
  assert.throws(() => similarityCrs(5897, 'Hòn Dấu'), /Tối ưu camera/);
  assert.throws(() => similarityCrs(3857, 'Hòn Dấu'), /WGS84\/UTM/);
  // A project saved before the CRS and height kind fields reopens unchanged.
  const v2 = { mode: 'gcp', epsg: 32648, height: 'Hòn Dấu', focal: 0 };
  const saved = structuredClone(v2);
  assert.ok(validReference(v2));
  assert.deepEqual(v2, saved);
  assert.ok(validReference({ ...v2, epsg: 5897, heightKind: 'orthometric' }));
  assert.ok(!validReference({ ...v2, heightKind: 'geoid' }));
  assert.throws(() => checkMarkers([{ id: 'P', role: 'check', xyz: [1, 2, 3], observations: [], sigma: 0 }], 0));
});

test('Flycam textured scene GLB is read strictly (OpenVietGis 098 T002)', async () => {
  const { parseScene, MAX_TRIANGLES } = await import('../src/flycam/glb.ts');
  // SOI and a baseline SOF0 header: height 2, width 3, three components.
  const jpeg = (w = 3, h = 2) =>
    Uint8Array.of(255, 216, 255, 192, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1, 255, 217);
  const pad = (b) => Uint8Array.from({ length: Math.ceil(b.length / 4) * 4 }, (_, i) => b[i] ?? 0);
  const build = ({ triangles = 1, mime = 'image/jpeg', image = jpeg(), uvCount = 3, uri, edit = (d) => d } = {}) => {
    const parts = [
      new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, -1]),
      new Float32Array([0, 0, 1, 0, 0, 1]),
      Uint32Array.from({ length: triangles * 3 }, (_, i) => i % 3),
      image,
    ].map((a) => pad(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)));
    let offset = 0;
    const views = parts.map((p, i) => {
      const v = { buffer: 0, byteOffset: offset, byteLength: i === 3 ? image.length : p.length };
      offset += p.length;
      return v;
    });
    const doc = edit({
      asset: { version: '2.0' },
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, mode: 4, material: 0 }] }],
      buffers: [{ byteLength: offset }],
      bufferViews: views,
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5126, count: uvCount, type: 'VEC2' },
        { bufferView: 2, componentType: 5125, count: triangles * 3, type: 'SCALAR' },
      ],
      images: [{ bufferView: 3, mimeType: mime, ...(uri ? { uri } : {}) }],
    });
    const json = new TextEncoder().encode(JSON.stringify(doc));
    const head = pad(json).map((b, i) => (i < json.length ? b : 32));
    const bin = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => (bin.set(p, at), at + p.length), 0);
    const out = new Uint8Array(28 + head.length + bin.length);
    const v = new DataView(out.buffer);
    out.set(new TextEncoder().encode('glTF'), 0);
    v.setUint32(4, 2, true);
    v.setUint32(8, out.length, true);
    v.setUint32(12, head.length, true);
    out.set(new TextEncoder().encode('JSON'), 16);
    out.set(head, 20);
    v.setUint32(20 + head.length, bin.length, true);
    out.set(new TextEncoder().encode('BIN\0'), 24 + head.length);
    out.set(bin, 28 + head.length);
    return out.buffer;
  };
  const scene = parseScene(build());
  assert.deepEqual([...scene.indices], [0, 1, 2]);
  assert.deepEqual([scene.positions.length, scene.uvs.length, scene.width, scene.height], [9, 6, 3, 2]);
  assert.deepEqual([...scene.jpeg.slice(0, 2)], [255, 216]);
  assert.throws(() => parseScene(build({ uri: 'texture.jpg' })), /tệp ngoài/);
  assert.throws(
    () => parseScene(build({ edit: (d) => ({ ...d, buffers: [{ ...d.buffers[0], uri: 'data.bin' }] }) })),
    /tệp ngoài/,
  );
  assert.throws(() => parseScene(build({ uvCount: 4 })), /vượt ra ngoài bộ đệm/);
  assert.throws(() => parseScene(build({ mime: 'image/png' })), /JPEG/);
  assert.throws(() => parseScene(build({ image: Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10) })), /JPEG/);
  assert.throws(() => parseScene(build({ image: jpeg(4097, 2) })), /4096 px/);
  assert.equal(parseScene(build({ triangles: MAX_TRIANGLES })).indices.length, MAX_TRIANGLES * 3);
  assert.throws(() => parseScene(build({ triangles: MAX_TRIANGLES + 1 })), /tam giác/);
});

test('Flycam GeoTIFF is tiled with overviews and reads back, also from a single strip (SPEC 116 T026)', async () => {
  const { tiff, readTiff } = await import('../src/flycam/quality.ts');
  const grid = { left: 500000, top: 1200000, width: 700, height: 300, gsd: 0.05 };
  const z = Float32Array.from({ length: 700 * 300 }, (_, i) => (i % 7 === 3 ? -9999 : 40 + (i % 1013) / 10));
  const file = await tiff(grid, 32648, z, 'dsm.tif');
  const d = new DataView(await file.arrayBuffer());
  const levels = [];
  for (let ifd = d.getUint32(4, true); ifd; ifd = d.getUint32(ifd + 2 + 12 * d.getUint16(ifd, true), true)) {
    const tags = {};
    for (let k = 0; k < d.getUint16(ifd, true); k++) {
      const e = ifd + 2 + 12 * k;
      tags[d.getUint16(e, true)] = [d.getUint16(e + 2, true), d.getUint32(e + 4, true), d.getUint32(e + 8, true)];
    }
    levels.push(tags);
  }
  // 700 x 300, then 350 x 150; NewSubfileType marks the overview; geokeys and NoData on the first.
  assert.deepEqual(
    levels.map((t) => [t[254][2], t[256][2], t[257][2], t[322][2], t[323][2], t[324][1]]),
    [
      [0, 700, 300, 256, 256, 6],
      [1, 350, 150, 256, 256, 2],
    ],
  );
  assert.ok(levels[0][34735] && levels[0][33550] && levels[0][33922] && !levels[1][34735]);
  const text = (t) => new TextDecoder().decode(new Uint8Array(d.buffer, t[42113][2], 5));
  assert.equal(text(levels[0]), '-9999');
  assert.deepEqual((await readTiff(file)).z, z);
  // The second overview cell averages cells 2 and 702; 3 and 703 are NoData.
  const second = new Float32Array(d.buffer, d.getUint32(levels[1][324][2], true), 2)[1];
  assert.deepEqual([3, 703].map((i) => z[i]), [-9999, -9999]);
  assert.ok(Math.abs(second - (z[2] + z[702]) / 2) < 1e-4);
  // A colour ortho below 512 px has no overview.
  const rgba = await tiff({ ...grid, width: 300, height: 20 }, 32648, new Uint8ClampedArray(300 * 20 * 4).fill(9), 'o.tif');
  const o = new DataView(await rgba.arrayBuffer());
  assert.equal(o.getUint32(o.getUint32(4, true) + 2 + 12 * o.getUint16(o.getUint32(4, true), true), true), 0);
  // GeoTIFF of a project saved before SPEC 116: one strip at byte 512.
  const head = new DataView(new ArrayBuffer(512));
  const tags = [
    [256, 4, 3],
    [257, 4, 2],
    [258, 3, 32],
    [259, 3, 1],
    [273, 4, 512],
    [277, 3, 1],
    [278, 4, 2],
    [279, 4, 24],
    [339, 3, 3],
  ];
  head.setUint16(0, 0x4949, true);
  head.setUint16(2, 42, true);
  head.setUint32(4, 8, true);
  head.setUint16(8, tags.length, true);
  tags.forEach(([id, type, value], k) => {
    head.setUint16(10 + 12 * k, id, true);
    head.setUint16(12 + 12 * k, type, true);
    head.setUint32(14 + 12 * k, 1, true);
    if (type === 3) head.setUint16(18 + 12 * k, value, true);
    else head.setUint32(18 + 12 * k, value, true);
  });
  const old = new Float32Array([1, 2, 3, 4, -9999, 6]);
  assert.deepEqual(await readTiff(new Blob([head.buffer, old])), { width: 3, height: 2, z: old });
  await assert.rejects(readTiff(rgba), /DEM/);
});

test('Flycam fills DEM holes within 8 cells only, never at the edge (SPEC 116 T026)', async () => {
  const { fillHoles } = await import('../src/flycam/quality.ts');
  const plane = (w, h) => Float32Array.from({ length: w * h }, (_, i) => 50 + 0.3 * (i % w) + 0.2 * Math.floor(i / w));
  const hole = (z, w, x0, y0, size) => {
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) z[y * w + x] = -9999;
  };
  const small = plane(40, 40),
    truth = small.slice();
  hole(small, 40, 10, 20, 5);
  assert.equal(fillHoles(small, 40, 40), 25);
  assert.ok(small.every((v, i) => Math.abs(v - truth[i]) <= 0.01));
  const large = plane(60, 60);
  hole(large, 60, 15, 15, 30);
  assert.equal(fillHoles(large, 60, 60), 0);
  assert.equal(large.filter((v) => v === -9999).length, 900);
  // The border ring and a small notch touching it are outside the covered area.
  const edge = plane(20, 20);
  for (let i = 0; i < 20; i++) edge[i] = edge[i * 20] = edge[i * 20 + 19] = edge[380 + i] = -9999;
  hole(edge, 20, 1, 5, 3);
  const corner = edge.slice();
  hole(edge, 20, 8, 8, 2);
  assert.equal(fillHoles(edge, 20, 20), 4);
  assert.deepEqual(
    [...edge].map((v, i) => (v === -9999) === (corner[i] === -9999)),
    Array(400).fill(true),
  );
});

test('Flycam dense pairs follow camera geometry, not sparse track counts (SPEC 116 T024)', async () => {
  const { densePairs } = await import('../src/flycam/dense.ts');
  // Three strips of six nadir cameras: 10 m apart along a strip, 14 m across, 100 m above ground.
  const r = [1, 0, 0, 0, -1, 0, 0, 0, -1];
  const views = Array.from({ length: 18 }, (_, i) => ({ index: i, center: [10 * (i % 6), 14 * Math.floor(i / 6), 100], r }));
  const pairs = [];
  for (let a = 0; a < 18; a++) for (let b = a + 1; b < 18; b++) pairs.push([a, b, 50]);
  const cam = { focal: 3600, width: 4000, height: 3000 };
  const chosen = densePairs(views, pairs, 100, cam);
  // GPS matching finds far more tracks across strips; the dense pairs must not move.
  const across = pairs.map(([a, b]) => [a, b, Math.floor(a / 6) === Math.floor(b / 6) ? 9 : 900]);
  assert.deepEqual(densePairs(views, across, 100, cam), chosen);
  // Flat ground lets bundle adjustment scale focal and depth together; the pairs must not move.
  assert.deepEqual(densePairs(views, pairs, 190, { focal: 6840, width: 4000, height: 3000 }), chosen);
  // A 20 m baseline is 0.2 of the depth with 82% overlap: two photos apart on a strip always pair.
  for (let i = 0; i < 18; i++) if (i % 6 < 4) assert.ok(chosen.has(i + '-' + (i + 2)), 'pair ' + i);
  // Fewer than 8 shared tracks is no overlap.
  assert.equal(densePairs(views, pairs.map(([a, b]) => [a, b, 7]), 100, cam).size, 0);
});

test('Flycam voxel fusion: one point per voxel, mean of float32 sums, across table growth (SPEC 116 T029)', async () => {
  const { Voxels } = await import('../src/flycam/stereo.ts');
  let seed = 11;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const edge = 0.05,
    origin = [10, 20, 30];
  const voxels = new Voxels(edge, origin);
  const reference = new Map();
  // 60000 voxels, more than 0.7 of the first table, so the records move when it grows.
  for (let i = 0; i < 150000; i++) {
    const x = 10 + 12 * next(),
      y = 20 + 12 * next() - 3,
      z = 30 + 0.2 * next(),
      r = 256 * next(),
      g = 256 * next(),
      b = 256 * next();
    voxels.add(x, y, z, r, g, b);
    const f = [(x - origin[0]) / edge, (y - origin[1]) / edge, (z - origin[2]) / edge];
    const key = f.map(Math.floor);
    const sums = reference.get(key.join()) ?? { key, n: 0, s: [0, 0, 0, 0, 0, 0] };
    [f[0] - key[0], f[1] - key[1], f[2] - key[2], r, g, b].forEach((v, k) => (sums.s[k] = Math.fround(sums.s[k] + v)));
    sums.n++;
    reference.set(key.join(), sums);
  }
  assert.ok(voxels.size > 45875 && voxels.size === reference.size);
  const want = [...reference.values()].map(({ key, n, s }) => [
    ...key.map((v, k) => origin[k] + (v + s[k] / n) * edge),
    ...s.slice(3).map((v) => Math.round(v / n)),
  ]);
  const got = [];
  voxels.forEach((...p) => got.push(p));
  const order = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  assert.deepEqual(got.sort(order), want.sort(order));
});

test('Flycam rectification matches the per-sample luminance and full-window census it replaced (SPEC 116 T029)', async () => {
  const { rectify } = await import('../src/flycam/stereo.ts');
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // T046: average coverage over real cells only, including transparent cells.
  function before(data, v, cam, axes, w, h) {
    const t = [0, 3, 6].flatMap((i) => axes.map((a) => dot(v.r.slice(i, i + 3), a)));
    const gray = new Uint8Array(w * h),
      color = new Uint32Array(w * h);
    const f = cam.focal;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const u = x + 0.5 - w / 2,
          b = y + 0.5 - h / 2,
          z = t[6] * u + t[7] * b + t[8] * f;
        if (z <= 0) continue;
        const px = ((t[0] * u + t[1] * b + t[2] * f) * f) / z + cam.cx - 0.5;
        const py = ((t[3] * u + t[4] * b + t[5] * f) * f) / z + cam.cy - 0.5;
        if (px < 0 || px >= cam.width - 1 || py < 0 || py >= cam.height - 1) continue;
        const i = (Math.floor(py) * cam.width + Math.floor(px)) * 4,
          j = i + 4 * cam.width;
        const a = px - Math.floor(px),
          c = py - Math.floor(py);
        const lum = (k) => (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) / 256;
        gray[y * w + x] =
          1 + Math.round(((lum(i) * (1 - a) + lum(i + 4) * a) * (1 - c) + (lum(j) * (1 - a) + lum(j + 4) * a) * c) * 0.995);
        color[y * w + x] = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16);
      }
    const packed = new Uint32Array(gray.length);
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x,
          m = gray[i];
        if (!m) continue;
        let code = 0,
          min = 255,
          max = 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const a = gray[i + dy * w + dx];
            code = (code << 1) | Number(a < m);
            min = Math.min(min, a);
            max = Math.max(max, a);
          }
        if (min > 0 && max - min >= 6) packed[i] = ((((code >>> 13) << 12) | (code & 4095)) << 8) | m;
      }
    return { packed, color };
  }
  let seed = 7;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const cam = { width: 240, height: 180, focal: 216, cx: 120.3, cy: 89.6 };
  const data = new Uint8ClampedArray(4 * cam.width * cam.height);
  for (let p = 0; p < cam.width * cam.height; p++) {
    const x = p % cam.width,
      y = Math.floor(p / cam.width);
    // Texture, flat patches below the census threshold and a black border outside the photo.
    const g = x < 6 || y > 172 ? 0 : (x >> 4) % 3 ? 120 + 70 * Math.sin(x / 3) * Math.cos(y / 4) + 30 * next() : 90;
    data.set([g, g * 0.8 + 25 * next(), g * 0.6, 255], 4 * p);
  }
  const s = Math.sin(0.04),
    c = Math.cos(0.04);
  const view = { r: [c, -s, 0.02, s, c, -0.03, -0.02, 0.03, 1] };
  for (const [axes, w, h] of [
    [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], 240, 180],
    [[[0.999, 0.03, 0.01], [-0.03, 0.999, 0.02], [-0.01, -0.02, 1]], 180, 240],
  ]) {
    const want = before(data, view, cam, axes, w, h),
      got = rectify(data, view, cam, axes, w, h);
    assert.ok(want.packed.some((v) => v) && want.packed.some((v, i) => !v && want.color[i]));
    assert.deepEqual(got.packed, want.packed);
    assert.deepEqual(got.color, want.color);
  }
});

test('Flycam pair lanes share each decoded photo and never wait while holding one (SPEC 116 T029)', async () => {
  const { sharedPhotos } = await import('../src/flycam/dense.ts');
  const photo = (v) => Uint8ClampedArray.from({ length: 8 }, (_, i) => v * 10 + i);
  const photos = sharedPhotos([[0, 1], [1, 0], [1, 2], [2, 3]], 10);
  // Lane A reserves 0 and 1; lane B needs both and waits instead of reserving 1 and waiting for 0.
  assert.deepEqual(await photos.take(0, 1), [null, null]);
  let b;
  const waiting = photos.take(1, 0).then((p) => (b = p));
  await Promise.resolve();
  assert.equal(b, undefined);
  const one = photo(1);
  photos.put(0, photo(0));
  photos.put(1, one);
  await waiting;
  assert.deepEqual(b, [photo(1), photo(0)]);
  assert.notEqual(b[0], one, 'each pair gets its own copy to transfer');
  // Photo 0 has no pairs left and is released; photo 1 is still kept for pair [1, 2].
  assert.deepEqual([...photos.kept.keys()], [1]);
  const [kept, two] = await photos.take(1, 2);
  assert.deepEqual(kept, photo(1));
  assert.equal(two, null);
  photos.put(2, photo(2));
  assert.deepEqual(await photos.take(2, 3), [photo(2), null]);
  photos.put(3, photo(3));
  assert.equal(photos.kept.size, 0);
  // No room: nothing is kept and the next pair decodes again.
  const none = sharedPhotos([[0, 1], [0, 2]], 0);
  await none.take(0, 1);
  none.put(0, photo(0));
  assert.deepEqual(await none.take(0, 2), [null, null]);
});

test('Flycam overview halving matches the generic 2x2 mean it replaced (SPEC 116 T029)', async () => {
  const { half } = await import('../src/flycam/quality.ts');
  // T046: average coverage over real cells only, including transparent cells.
  function reference(src, width, height) {
    const bands = src instanceof Float32Array ? 1 : 4;
    const w = Math.ceil(width / 2),
      h = Math.ceil(height / 2);
    const dst = bands === 1 ? new Float32Array(w * h).fill(-9999) : new Uint8ClampedArray(w * h * 4);
    const sum = [0, 0, 0, 0];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let count = 0;
        sum.fill(0);
        for (let i = 2 * y; i < Math.min(2 * y + 2, height); i++)
          for (let j = 2 * x; j < Math.min(2 * x + 2, width); j++) {
            const k = (i * width + j) * bands;
            if (bands === 1 ? src[k] === -9999 : !src[k + 3]) continue;
            for (let b = 0; b < bands; b++) sum[b] += src[k + b];
            count++;
          }
        if (!count) continue;
        for (let b = 0; b < bands; b++) dst[(y * w + x) * bands + b] = sum[b] / count;
        if (bands === 4) dst[(y * w + x) * 4 + 3] = sum[3] / (Math.min(2, height - 2 * y) * Math.min(2, width - 2 * x));
      }
    return { pixels: dst, width: w, height: h };
  }
  let seed = 11;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (const [width, height] of [[1, 1], [2, 2], [3, 5], [8, 7], [33, 20]]) {
    // Thirds and halves round in float32 and in the clamped bytes; NoData and transparent cells skip.
    const z = Float32Array.from({ length: width * height }, () => (next() < 0.3 ? -9999 : 100 + next() / 3));
    const rgba = Uint8ClampedArray.from({ length: 4 * width * height }, (_, i) =>
      i % 4 === 3 ? (next() < 0.3 ? 0 : 255) : Math.floor(256 * next()),
    );
    for (const src of [z, rgba]) {
      const a = half(src, width, height),
        b = reference(src, width, height);
      assert.equal(a.width, b.width);
      assert.equal(a.height, b.height);
      assert.deepEqual([...a.pixels], [...b.pixels]);
    }
  }
});

test('Flycam keeps the largest features like the stable sort it replaced (SPEC 116 T023)', async () => {
  const { strongest } = await import('../src/flycam/photos.ts');
  let seed = 3;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (const [count, limit] of [[500, 120], [64, 64], [40, 80], [300, 1]]) {
    // Few distinct scales, so many features tie at the cut.
    const keypoints = Float32Array.from({ length: 6 * count }, (_, i) =>
      i % 6 === 2 || i % 6 === 4 ? Math.floor(8 * next()) : next(),
    );
    const descriptors = Uint8Array.from({ length: 128 * count }, () => 256 * next());
    const colors = Uint8Array.from({ length: 3 * count }, () => 256 * next());
    const scale = Array.from({ length: count }, (_, i) => Math.hypot(keypoints[6 * i + 2], keypoints[6 * i + 4]));
    const order = scale
      .map((_, i) => i)
      .sort((a, b) => scale[b] - scale[a])
      .slice(0, limit)
      .sort((a, b) => a - b);
    const pick = (data, stride) => order.flatMap((i) => [...data.subarray(i * stride, (i + 1) * stride)]);
    const copy = { count, keypoints: keypoints.slice(), descriptors: descriptors.slice(), colors: colors.slice() };
    const kept = strongest(copy, limit);
    assert.equal(kept.count, Math.min(count, limit));
    assert.deepEqual([...kept.keypoints], pick(keypoints, 6));
    assert.deepEqual([...kept.descriptors], pick(descriptors, 128));
    assert.deepEqual([...kept.colors], pick(colors, 3));
  }
});

test('Flycam GPS pairs, EXIF 35 mm focal and sequence fallback (SPEC 116 T021)', async () => {
  const { gpsPairs, exifFocal, readPhoto } = await import('../src/flycam/photos.ts');
  const { fixture } = await import('../../../e2e/spatial-jpeg.mjs');
  // A two-line snake: lines are 0.0005 deg apart, photos 0.001 deg along a line.
  const at = [0, 1, 2, 3, 3, 2, 1, 0].map((x, i) => ({
    position: { longitude: 105 + 0.001 * x, latitude: i < 4 ? 0 : 0.0005 },
  }));
  const sequence = [];
  for (let i = 0; i < 8; i++) for (let j = i + 1; j <= Math.min(7, i + 2); j++) sequence.push([i, j]);
  const expected = [...sequence, [0, 7], [1, 6], [2, 5]].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  assert.deepEqual(gpsPairs(at, 1), expected);
  assert.equal(gpsPairs([...at.slice(0, 6), {}, {}], 1), undefined);
  assert.equal(gpsPairs([]), undefined);
  // 24 mm equivalent on a 5472 x 3648 sensor of 13.2 mm width at 8.8 mm: 3648 px.
  assert.ok(Math.abs(exifFocal(24, 5472, 3648) - 3648) < 1);
  const tagged = await readPhoto(
    fixture(true, ({ u16, entry }) => {
      u16(52, 2);
      entry(66, 0xa405, 3, 1, 24);
    }),
  );
  assert.equal(tagged.focal35, 24);
  assert.equal((await readPhoto(fixture())).focal35, undefined);
});


test('SPEC 118 T046: sparse colour fades across overviews without a black fringe', async () => {
  const { half } = await import('../src/flycam/quality.ts');
  const src = new Uint8ClampedArray(64);
  src.set([180, 30, 90, 255]);
  const first = half(src, 4, 4);
  assert.deepEqual([...first.pixels.slice(0, 4)], [180, 30, 90, 64]);
  assert.deepEqual([...half(first.pixels, 2, 2).pixels], [180, 30, 90, 16]);
  first.pixels.set([20, 30, 90, 192], 4);
  assert.deepEqual([...half(first.pixels, 2, 2).pixels], [60, 30, 90, 64]);
});
