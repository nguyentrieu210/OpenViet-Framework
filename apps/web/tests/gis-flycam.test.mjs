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
  assert.deepEqual(standard, { dense: 1800, dem: 1, ortho: 0 });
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
