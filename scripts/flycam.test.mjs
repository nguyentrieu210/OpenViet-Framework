import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { photoPoints, readPhoto } from '../apps/web/src/flycam/photos.ts';

// Flycam modules import siblings without an extension, as Vite resolves them. `?web` (SPEC 117)
// loads a second copy of a module and its siblings, without the Windows bridge.
registerHooks({
  resolve: (s, c, next) => {
    const parent = /\/flycam\/[\w.-]+\.ts(\?web)?$/.exec(c.parentURL ?? '');
    return next(parent && /^\.\/[\w-]+$/.test(s) ? s + '.ts' + (parent[1] ?? '') : s, c);
  },
});
// desktop.ts reads the Windows bridge at import: a stand-in that records saved images and project.json and returns `links`.
const bridge = { images: [], links: undefined, json: '' };
globalThis.window = {
  flycamNative: {
    activate: async (manifest) => (JSON.parse(await manifest.text()).version === 2 ? bridge.links : undefined),
    begin: async () => true,
    image: async (...args) => void bridge.images.push(args),
    finish: async (json) => {
      bridge.json = json;
      return '';
    },
  },
};

import { fixture } from '../e2e/spatial-jpeg.mjs';
const jpeg = (data) => new File([data], 'ảnh-01.jpg', { type: 'image/jpeg' });

test('reads JPEG EXIF after other APP segments and exports only GPS points, longitude first', async () => {
  const photo = await readPhoto(fixture());
  assert.equal(photo.camera, 'TEST');
  assert.equal(photo.captured, '15/12/2026 06:00:00');
  const missing = await readPhoto(jpeg(Uint8Array.of(255, 216, 255, 217)));
  assert.equal(missing.error, undefined);
  assert.deepEqual(photoPoints([missing, photo]), {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [105.25, 10.5] },
        properties: {
          name: 'ảnh-01.jpg',
          camera: 'TEST',
          captured: '15/12/2026 06:00:00',
          altitude_m: 135.5,
        },
      },
    ],
  });
});

test('big endian, negative hemispheres and below sea level', async () => {
  const file = fixture(false, ({ text, view }) => {
    text(90, 'S');
    text(114, 'W');
    view.setUint8(138, 1);
  });
  assert.deepEqual((await readPhoto(file)).position, {
    latitude: -10.5,
    longitude: -105.25,
    altitude: -135.5,
  });
});

test('zero degrees are valid and missing altitude is not assumed to be zero', async () => {
  const file = fixture(true, ({ u32, u16 }) => {
    u32(208, 0);
    u32(216, 0);
    u16(80, 4);
  });
  const [point] = photoPoints([await readPhoto(file)]).features;
  assert.deepEqual(point.geometry.coordinates, [105.25, 0]);
  assert.equal(point.properties.altitude_m, undefined);
});

test('invalid metadata never creates a GPS feature', async () => {
  const invalid = [
    ({ u32 }) => u32(212, 0),
    ({ u32 }) => u32(208, 90),
    ({ u32 }) => u32(232, 181),
    ({ u32 }) => u32(240, 60),
    ({ text }) => text(90, 'E'),
    ({ u32 }) => u32(102, 0xfffffff8),
    ({ u16 }) => u16(80, 65535),
    ({ u32 }) => u32(42, 0xffffffff),
    ({ u16 }) => u16(2, 43),
  ];
  for (const change of invalid) {
    const photo = await readPhoto(fixture(true, change));
    assert.deepEqual(photoPoints([photo]).features, [], String(change));
  }
});

test('non-JPEG, truncated and oversized headers stay local and fail safely', async () => {
  for (const data of [[], [0, 0], [255, 216, 255, 225, 255, 255], [255, 216, 255, 224, 0, 0]]) {
    assert.ok((await readPhoto(jpeg(Uint8Array.from(data)))).error);
  }
  const photo = await readPhoto({
    slice(start, end) {
      assert.equal(start, 0);
      assert.equal(end, 512 * 1024);
      return fixture();
    },
  });
  assert.equal(photo.position?.latitude, 10.5);
});

test('respects void GPS fixes and explicit datum metadata before exporting WGS84', async () => {
  const make = (status, datum) =>
    fixture(true, ({ entry, text, u16 }) => {
      u16(80, 8);
      entry(154, 9, 2, 2, status);
      entry(166, 18, 2, datum.length + 1, 264);
      text(264, datum);
    });
  const photos = await Promise.all(
    [make('A', 'WGS-84'), make('V', 'WGS-84'), make('A', 'NAD27')].map(readPhoto),
  );
  assert.equal(photoPoints(photos).features.length, 1);
  assert.ok(photos[0].position);
  assert.match(photos[1].error, /GPS/);
  assert.match(photos[2].error, /WGS84/);
});

test('deduplicate bytes across batches, preserving distinct exposures at the same position', async () => {
  const { inspectPhoto, photoStatus } = await import('../apps/web/src/flycam/photos.ts');
  const seen = new Map();
  const first = await inspectPhoto(fixture(), seen, 0);
  const second = await inspectPhoto(
    fixture(true, ({ text }) => text(188, '2026:12:15 06:00:01')),
    seen,
    1,
  );
  const copy = await inspectPhoto(new File([fixture()], 'copy.jpg'), seen, 2);
  assert.equal(copy.duplicateOf, 0);
  assert.equal(photoStatus(copy), 'Bản trùng');
  assert.equal(photoPoints([first, second, copy]).features.length, 2);
});
test('malformed datum and status tags are not equivalent to absent metadata', async () => {
  for (const tag of [9, 18]) {
    const photo = await readPhoto(
      fixture(true, ({ entry, u16 }) => {
        u16(80, 7);
        entry(154, tag, 2, 8, 0xfffffff8);
      }),
    );
    assert.ok(photo.error);
    assert.equal(photo.position, undefined);
  }
});

test('desktop counts decodable distinct photos, independent of missing GPS or EXIF', async () => {
  const { readiness, friendlyError } = await import('../apps/web/src/flycam/photos.ts');
  const rows = [{ error: 'EXIF' }, {}, { duplicateOf: 0 }, { unreadable: true }];
  assert.deepEqual(readiness(rows), { valid: 2, duplicates: 1, broken: 1, missing: 1, gps: false });
  const pos = (longitude, latitude) => ({ position: { longitude, latitude, altitude: 55 } });
  const line = [pos(1, 1), pos(2, 2), pos(3, 3)];
  assert.equal(readiness(line).gps, false);
  assert.equal(readiness([...line, pos(1, 2)]).gps, true);
  assert.equal(readiness([...rows, {}]).missing, 0);
  assert.equal(
    friendlyError(new Error("Error invoking remote method 'run': Error: Cần thêm 1 ảnh.")),
    'Cần thêm 1 ảnh.',
  );
});

test('folder import orders numeric camera names by path without reordering manual selections', async () => {
  const { orderedFlight } = await import('../apps/web/src/flycam/photos.ts');
  const paths = ['Đợt 2/MAX_89.JPG', 'Đợt 2/MAX_10.JPG', 'Đợt 1/MAX_100.JPG', 'Đợt 2/MAX_2.JPG'];
  const files = paths.map((webkitRelativePath) => ({ webkitRelativePath }));
  assert.deepEqual(
    orderedFlight(files, true).map((f) => f.webkitRelativePath),
    [paths[2], paths[3], paths[1], paths[0]],
  );
  assert.deepEqual(
    orderedFlight(files, false).map((f) => f.webkitRelativePath),
    paths,
  );
});

// SPEC 116 FR-1169: a stand-in for photos.worker.ts that answers in reverse order (or fails to
// load), with a decoder that rejects files named broken*.
async function decoding(run) {
  const saved = [globalThis.createImageBitmap, globalThis.OffscreenCanvas];
  globalThis.createImageBitmap = async (file) => {
    if (file.name?.startsWith('broken')) throw Error('decode');
    return { width: 128, height: 96, close() {} };
  };
  globalThis.OffscreenCanvas = class {
    getContext = () => ({ drawImage() {} });
    convertToBlob = async () => new Blob(['thumb'], { type: 'image/jpeg' });
  };
  try {
    await run();
  } finally {
    [globalThis.createImageBitmap, globalThis.OffscreenCanvas] = saved;
  }
}
function workers(order, broken = () => false) {
  const made = [];
  const spawn = () => {
    const fail = broken(made.length);
    const w = {
      postMessage({ file, only }) {
        const reply = (data) => setTimeout(() => w.onmessage({ data }), 5 * (order.length - order.indexOf(file)));
        // A worker whose script fails to load fires `error` once and then never answers (Chromium 160).
        if (fail) return w.dead || ((w.dead = true), setTimeout(() => w.onerror({ preventDefault() {}, message: 'load' })));
        photos.then((m) => (only ? m.thumbnail(file).then((r) => r?.thumb) : m.inspectPhoto(file, undefined, 0))).then(reply, (e) => reply({ failed: String(e) }));
      },
      terminate: () => (w.closed = true),
    };
    made.push(w);
    return w;
  };
  return { made, spawn };
}
const photos = import('../apps/web/src/flycam/photos.ts');

test('SPEC 116 FR-1169: inspectPhotos keeps file order, first copy wins, same flags and errors as one by one', async () => {
  const { inspectPhoto, inspectPhotos, photoStatus } = await photos;
  const other = (s) => fixture(true, ({ text }) => text(188, '2026:12:15 06:00:0' + s));
  await decoding(async () => {
    const old = new File([other(9)], 'old.jpg');
    const files = [
      new File([fixture()], 'a.jpg'),
      new File([other(1)], 'b.jpg'),
      new File([fixture()], 'broken-copy-of-a.jpg'),
      new File([other(9)], 'copy-of-old.jpg'),
      new File([other(2)], 'broken.jpg'),
      new File([Uint8Array.of(1, 2, 3)], 'not.jpg'),
    ];
    const one = new Map(),
      expected = [await inspectPhoto(old, one, 0)];
    for (const [i, f] of files.entries()) expected.push(await inspectPhoto(f, one, 1 + i));
    const strip = ({ file, thumb, ...rest }) => ({ name: file.name, ...rest });
    // One worker fails to load: its lane inspects on the page.
    for (const broken of [() => false, (n) => n === 0, () => true]) {
      const seen = new Map([[expected[0].sha256, 0]]);
      const { made, spawn } = workers(files, broken);
      const got = await inspectPhotos(files, seen, 1, spawn);
      assert.deepEqual(got.map(strip), expected.slice(1).map(strip));
      assert.ok(got.every((p, i) => p.file === files[i]));
      assert.deepEqual(seen, one);
      assert.ok(made.length >= 2 && made.length <= 4 && made.every((w) => w.closed));
    }
    const got = await inspectPhotos(files, new Map([[expected[0].sha256, 0]]), 1, workers(files).spawn);
    assert.deepEqual(got.map((p) => p.duplicateOf), [undefined, undefined, 1, 0, undefined, undefined]);
    assert.deepEqual(got.map(photoStatus), ['GPS', 'GPS', 'Bản trùng', 'Bản trùng', 'Lỗi', 'Lỗi']);
    assert.deepEqual(got.map((p) => !!p.thumb), [true, true, false, true, false, false]);
    assert.ok(expected[1].thumb instanceof Blob);
    // Without workers, or when starting one throws, the lanes run on the page.
    for (const spawn of [undefined, () => { throw Error('blocked'); }])
      assert.deepEqual((await inspectPhotos(files, new Map([[expected[0].sha256, 0]]), 1, spawn)).map(strip), expected.slice(1).map(strip));
    // A stale batch stops and returns nothing.
    assert.equal(await inspectPhotos(files, new Map(), 0, workers(files).spawn, () => {}, () => false), undefined);
  });
  class Gone extends File {
    arrayBuffer = () => Promise.reject(Error('gone'));
  }
  const gone = [new Gone([fixture()], 'gone.jpg')];
  await assert.rejects(inspectPhoto(gone[0], new Map(), 0), /gone/);
  await assert.rejects(inspectPhotos(gone, new Map(), 0, workers(gone).spawn), /gone/);
  // A lane still busy when another fails or the batch goes stale reports no more progress.
  const slow = [new File([fixture()], 'slow.jpg'), ...gone, new File([fixture()], 'fast.jpg')];
  const steps = [];
  // Answers after 35 (slow), 10 (gone) and 5 ms (fast).
  const order = [slow[0], {}, {}, {}, {}, ...slow.slice(1)];
  await assert.rejects(inspectPhotos(slow, new Map(), 0, workers(order).spawn, (n) => steps.push(n)), /gone/);
  const shown = steps.length;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(steps.length, shown);
  const late = [];
  const files = [0, 1, 2].map((i) => new File([fixture(true, ({ text }) => text(188, '2026:12:15 06:00:0' + i))], i + '.jpg'));
  assert.equal(await inspectPhotos(files, new Map(), 0, workers(files).spawn, (n) => late.push(n), () => !late.length), undefined);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(late, [1]);
});

test('SPEC 116 FR-1169: a photo saved without a thumbnail gets one from a single worker, else shows itself', async () => {
  const { thumbOf } = await photos;
  await decoding(async () => {
    const list = ['a', 'b'].map((n) => ({ file: new File([fixture()], n + '.jpg') }));
    const { made, spawn } = workers(list.map((p) => p.file));
    const thumbs = await Promise.all(list.map((p) => thumbOf(p, spawn)));
    assert.equal(made.length, 1);
    assert.ok(made[0].closed);
    assert.ok(thumbs.every((t, i) => t instanceof Blob && t !== list[i].file && list[i].thumb === t));
    assert.equal(await thumbOf(list[0], spawn), thumbs[0]);
    assert.equal(made.length, 1);
    const lost = [{ file: new File([fixture()], 'broken.jpg') }, ...['c', 'd', 'e'].map((n) => ({ file: new File([fixture()], n + '.jpg') }))];
    const failing = workers(lost.map((p) => p.file), () => true);
    assert.equal(await thumbOf(lost[0], workers([lost[0].file]).spawn), lost[0].file);
    // A painter that fails to load is dropped, so the photos queued behind it still settle.
    assert.deepEqual(await Promise.all(lost.slice(1).map((p) => thumbOf(p, failing.spawn))), lost.slice(1).map((p) => p.file));
    assert.ok(failing.made.length === 3 && failing.made.every((w) => w.closed));
    assert.ok(lost.every((p) => !p.thumb));
  });
});

const project = import('../apps/web/src/flycam/project.ts');
// A file picked inside a chosen a.ovfly folder.
const picked = (path, data, name = path) =>
  Object.defineProperty(new File([data], name), 'webkitRelativePath', { value: 'a.ovfly/' + path });

test('SPEC 116 FR-1169: reopening a web .ovfly inspects in workers with the same order, copies and errors as one by one', async () => {
  const { inspectPhoto } = await photos;
  const { openProject, defaults } = await project;
  const other = (s) => fixture(true, ({ text }) => text(188, '2026:12:15 06:00:0' + s));
  const names = ['a.jpg', 'b.jpg', 'copy-of-a.jpg', 'broken.jpg', 'not.jpg'];
  const data = [fixture(), other(1), fixture(), other(2), Uint8Array.of(1, 2, 3)];
  const image = (i, d = data[i]) => picked('images/' + i + '.jpg', d, names[i]);
  await decoding(async () => {
    // Before T051: inspectPhoto one by one on the page.
    const seen = new Map(),
      expected = [];
    for (const i of names.keys()) expected.push({ ...(await inspectPhoto(image(i), seen, i)), name: names[i] });
    const rows = expected.map(({ sha256, name }) => ({ sha256, name }));
    const manifest = picked('project.json', JSON.stringify({ ...defaults, id: crypto.randomUUID(), version: 1, photos: rows }));
    const strip = ({ file, thumb, ...rest }) => rest;
    const images = names.map((_, i) => image(i));
    const { made, spawn } = workers(images);
    const steps = [];
    const got = await openProject([manifest, ...images], (n) => steps.push(n), spawn);
    assert.deepEqual(got.photos.map(strip), expected.map(strip));
    assert.ok(got.photos.every((p, i) => p.file === images[i]));
    assert.deepEqual(got.photos.map((p) => p.duplicateOf), [undefined, undefined, 0, undefined, undefined]);
    assert.ok(made.length >= 2 && made.length <= 4 && made.every((w) => w.closed));
    assert.ok(got.photos[0].thumb instanceof Blob && steps.length === names.length + 1 && Math.max(...steps) < names.length);
    // Without workers the page inspects, as before.
    assert.deepEqual((await openProject([manifest, ...images], () => {})).photos.map(strip), expected.map(strip));
    // The first missing or changed photo in order is reported, whatever the workers finish first.
    const changed = (i) => (k) => (k === i ? image(k, other(7)) : undefined);
    const missing = (i) => (k) => (k === i ? false : undefined);
    const cases = [
      [[changed(1)], 'Ảnh số 2 đã thay đổi.'],
      [[missing(3)], 'Thiếu ảnh số 4'],
      [[changed(1), missing(3)], 'Ảnh số 2 đã thay đổi.'],
      [[missing(1), changed(3)], 'Thiếu ảnh số 2'],
      [[missing(0)], 'Thiếu ảnh số 1'],
      [[changed(4)], 'Ảnh số 5 đã thay đổi.'],
    ];
    for (const [edits, message] of cases) {
      const list = names.map((_, k) => edits.map((e) => e(k)).find((v) => v !== undefined) ?? image(k)).filter(Boolean);
      await assert.rejects(openProject([manifest, ...list], () => {}, workers(list).spawn), { message });
    }
  });
});

test('SPEC 116 FR-1169: a Windows project saves its thumbnails into the .ovfly and reads them back', async () => {
  const { openProject, saveProject, defaults } = await project;
  const photos = [
    { sha256: 'a'.repeat(64), name: 'a.jpg' },
    { sha256: 'a'.repeat(64), name: 'copy.jpg' },
    { sha256: 'b'.repeat(64), name: 'b.jpg' },
  ];
  const manifest = picked('project.json', JSON.stringify({ ...defaults, id: crypto.randomUUID(), version: 2, photos }));
  bridge.links = [
    { url: 'file:///a.jpg', size: 9, thumb: Uint8Array.of(255, 216, 7) },
    { url: 'file:///copy.jpg', size: 9 },
    { url: 'file:///b.jpg', size: 8, thumb: Uint8Array.of(255, 216, 8) },
  ];
  const opened = await openProject([manifest], () => {});
  const [a, copy, b] = opened.photos;
  assert.deepEqual(a.link, { url: 'file:///a.jpg', size: 9, index: 0 });
  assert.deepEqual([a.thumb.type, [...new Uint8Array(await a.thumb.arrayBuffer())]], ['image/jpeg', [255, 216, 7]]);
  assert.deepEqual([copy.thumb, copy.duplicateOf, b.duplicateOf], [undefined, 0, undefined]);
  // Saving the reopened project hands each linked photo's thumbnail to the bridge, none when absent.
  bridge.images = [];
  await saveProject(opened.params, opened.photos, () => {});
  assert.deepEqual(
    bridge.images.map(([i, , prior, thumb]) => [i, prior, thumb && [...thumb]]),
    [[0, 0, [255, 216, 7]], [1, 1, undefined], [2, 2, [255, 216, 8]]],
  );
});

// SPEC 117: project.ts and handles.ts as the web build loads them, without the Windows bridge.
async function web() {
  const bridge = globalThis.window.flycamNative;
  delete globalThis.window.flycamNative;
  try {
    const project = await import('../apps/web/src/flycam/project.ts?web');
    return { project, handles: await import('../apps/web/src/flycam/handles.ts?web') };
  } finally {
    globalThis.window.flycamNative = bridge;
  }
}
// File System Access stand-ins. `tree` maps names to Files or sub-trees and reads see later edits;
// `perm.state` answers queryPermission and reads fail unless granted; requestPermission sets
// `perm.grant` (default granted). getFile returns a new File each time, as Chromium does.
const denied = () => new DOMException('denied', 'NotAllowedError');
function fileHandle(name, tree, perm) {
  return {
    kind: 'file',
    name,
    async getFile() {
      if (perm.state !== 'granted') throw denied();
      const f = tree[name];
      if (!(f instanceof File)) throw new DOMException(name, 'NotFoundError');
      return new File([f], name, { lastModified: f.lastModified });
    },
    queryPermission: async () => perm.state,
    requestPermission: async () => (perm.asked++, (perm.state = perm.grant ?? 'granted')),
  };
}
function folder(tree, perm = { state: 'granted', asked: 0 }, name = 'flight') {
  const entry = (k) => {
    if (perm.state !== 'granted') throw denied();
    if (!(k in tree)) throw new DOMException(k, 'NotFoundError');
    return tree[k];
  };
  return {
    kind: 'directory',
    name,
    async *values() {
      if (perm.state !== 'granted') throw denied();
      for (const k of Object.keys(tree)) yield tree[k] instanceof File ? fileHandle(k, tree, perm) : folder(tree[k], perm, k);
    },
    getDirectoryHandle: async (k) => folder(entry(k), perm, k),
    getFileHandle: async (k) => (entry(k), fileHandle(k, tree, perm)),
    queryPermission: async () => perm.state,
    requestPermission: async () => (perm.asked++, (perm.state = perm.grant ?? 'granted')),
  };
}
// A folder for showDirectoryPicker({ mode: 'readwrite' }); `tree` holds what was written.
function writable(tree = {}) {
  return {
    tree,
    getDirectoryHandle: async (k) => writable((tree[k] ??= {})),
    getFileHandle: async (k) => ({
      createWritable: async () => {
        const parts = [];
        return { write: async (b) => void parts.push(b), close: async () => void (tree[k] = new Blob(parts)), abort: async () => {} };
      },
    }),
  };
}
const shot = (s) => fixture(true, ({ text }) => text(188, '2026:12:15 06:00:0' + s));
const jpg = (data, name, lastModified = 1) => new File([data], name, { lastModified });

test('SPEC 117 FR-1171: a picked folder walks in the order of the folder input, picked files keep their order, copies stay', async () => {
  const { handles } = await web();
  const { inspectPhotos, orderedFlight } = await photos;
  const tree = {
    'Đợt 2': { 'MAX_89.JPG': jpg(shot(1), 'MAX_89.JPG'), 'MAX_10.JPG': jpg(shot(2), 'MAX_10.JPG'), 'MAX_2.JPG': jpg(shot(1), 'MAX_2.JPG') },
    'Đợt 1': { 'MAX_100.JPG': jpg(shot(3), 'MAX_100.JPG', 7) },
    'ghi chú.txt': jpg('x', 'ghi chú.txt'),
  };
  const root = folder(tree);
  const got = await handles.collect([root]);
  const paths = ['Đợt 2/MAX_89.JPG', 'Đợt 2/MAX_10.JPG', 'Đợt 1/MAX_100.JPG', 'Đợt 2/MAX_2.JPG', 'ghi chú.txt'];
  const input = paths.map((path) => ({ webkitRelativePath: 'flight/' + path }));
  assert.deepEqual(
    got.files.map((f) => got.refs.get(f).path),
    orderedFlight(input, true).map((f) => f.webkitRelativePath.slice(7)),
  );
  for (const f of got.files) assert.deepEqual(got.refs.get(f), { root, path: got.refs.get(f).path, size: f.size, modified: f.lastModified });
  assert.equal(got.refs.get(got.files[0]).modified, 7);
  // The same bytes in two places stay two photos; inspectPhotos marks the later one.
  await decoding(async () => {
    const found = await inspectPhotos(got.files.filter((f) => f.name.endsWith('.JPG')), new Map(), 0);
    assert.deepEqual(found.map((p) => p.duplicateOf), [undefined, undefined, undefined, 1]);
  });
  // Picked files keep the picked order; each is its own reference.
  const perm = { state: 'granted', asked: 0 },
    loose = { 'b.jpg': jpg(shot(4), 'b.jpg'), 'a.jpg': jpg(shot(5), 'a.jpg') };
  const picks = ['b.jpg', 'a.jpg'].map((n) => fileHandle(n, loose, perm));
  const one = await handles.collect(picks);
  assert.deepEqual(one.files.map((f) => [f.name, one.refs.get(f).path, one.refs.get(f).root]), [['b.jpg', 'b.jpg', picks[0]], ['a.jpg', 'a.jpg', picks[1]]]);
  // Dropped items: folders walked as above; an item without a handle drops back to the plain files.
  const drop = await handles.dropped([Promise.resolve(picks[1]), Promise.resolve(root)]);
  assert.deepEqual(drop.files.map((f) => f.name), ['a.jpg', ...got.files.map((f) => f.name)]);
  assert.equal(await handles.dropped([Promise.resolve(root), Promise.resolve(null)]), undefined);
  assert.equal(await handles.dropped([Promise.reject(Error('gone'))]), undefined);
  // Cancelling a picker is not an error; other failures are.
  try {
    window.showDirectoryPicker = async () => {
      throw new DOMException('', 'AbortError');
    };
    window.showOpenFilePicker = async () => {
      throw new DOMException('', 'SecurityError');
    };
    assert.ok(handles.canChoose(true) && handles.canChoose(false));
    assert.equal(await handles.choose(true), undefined);
    await assert.rejects(handles.choose(false), { name: 'SecurityError' });
    window.showDirectoryPicker = async (o) => (assert.equal(o.mode, 'read'), root);
    assert.deepEqual((await handles.choose(true)).files.map((f) => f.name), got.files.map((f) => f.name));
  } finally {
    delete window.showDirectoryPicker;
    delete window.showOpenFilePicker;
  }
  assert.ok(!handles.canChoose(true) && !handles.canChoose(false));
});

test('SPEC 117 FR-1172, FR-1173: saved photos keep references, read again with permission, size, time and SHA-256 checks', async () => {
  const { handles } = await web();
  const { hash } = await photos;
  const { bare, linked, grant, match, changedDuring, Missing } = handles;
  const tree = { 'a.jpg': jpg(fixture(), 'a.jpg', 10), sub: { 'b.jpg': jpg(shot(1), 'b.jpg', 20) } },
    perm = { state: 'granted', asked: 0 },
    root = folder(tree, perm);
  const picked = await handles.collect([root]);
  const list = await Promise.all(picked.files.map(async (f) => ({ file: f, sha256: await hash(f), ref: picked.refs.get(f), thumb: new Blob(['t']) })));
  // FR-1172: no bytes, only name, reference, size, time and what was read.
  const rows = list.map(bare);
  assert.ok(rows.every((r, i) => !('file' in r) && r.name === list[i].file.name && r.ref === list[i].ref && r.thumb === list[i].thumb));
  const plain = Object.defineProperty(jpg('xyz', 'c.jpg', 30), 'webkitRelativePath', { value: 'bay/sub/c.jpg' });
  assert.deepEqual(bare({ file: plain, sha256: 'c' }), { sha256: 'c', name: 'c.jpg', ref: { path: 'sub/c.jpg', size: 3, modified: 30 } });
  let sums = 0;
  const sum = (f) => (sums++, hash(f));
  const sha = async (found) => Promise.all(found.map((x) => hash(x.file)));
  // Granted: read through the references, nothing hashed.
  assert.deepEqual(await sha(await linked(rows, [], sum)), rows.map((r) => r.sha256));
  assert.equal(sums, 0);
  // Prompt: one question for the folder, asked by the click, then it reads.
  perm.state = 'prompt';
  const ask = await linked(rows, [], sum).catch((e) => e);
  assert.ok(ask instanceof Missing && ask.rows === rows && ask.ask.length === 1 && ask.ask[0] === root, String(ask));
  await grant(ask.ask);
  assert.equal(perm.asked, 1);
  assert.equal((await linked(rows, [], sum)).length, 2);
  // Denied: every photo named, the folder is picked again.
  perm.state = 'prompt';
  perm.grant = 'denied';
  await grant((await linked(rows, [], sum).catch((e) => e)).ask);
  const no = await linked(rows, [], sum).catch((e) => e);
  assert.ok(no instanceof Missing && !no.ask.length);
  assert.equal(no.message, 'Không đọc được ảnh: a.jpg, b.jpg. Chọn lại thư mục ảnh gốc.');
  perm.state = 'granted';
  // Same bytes, new time: hashed once and used.
  tree['a.jpg'] = jpg(fixture(), 'a.jpg', 11);
  assert.equal((await linked(rows, [], sum)).length, 2);
  assert.equal(sums, 1);
  // A read error while hashing is a changed photo, not a crash.
  await assert.rejects(linked(rows, [], () => Promise.reject(new DOMException('', 'NotReadableError'))), {
    message: 'Ảnh đã thay đổi: a.jpg. Chọn lại thư mục ảnh gốc.',
  });
  // A handle on a removed drive rejects queryPermission: its photos are named, still a Missing.
  const gone = { kind: 'directory', queryPermission: async () => { throw new DOMException('', 'NotFoundError'); } };
  const away = await linked(rows.map((r) => ({ ...r, ref: { ...r.ref, root: gone } })), [], sum).catch((e) => e);
  assert.ok(away instanceof Missing && !away.ask.length, String(away));
  assert.equal(away.message, 'Không đọc được ảnh: a.jpg, b.jpg. Chọn lại thư mục ảnh gốc.');
  // Same size, other bytes; then another size, which needs no hash; then a missing photo.
  tree['a.jpg'] = jpg(shot(7), 'a.jpg', 12);
  assert.equal(tree['a.jpg'].size, list[0].file.size);
  await assert.rejects(linked(rows, [], sum), { message: 'Ảnh đã thay đổi: a.jpg. Chọn lại thư mục ảnh gốc.' });
  sums = 0;
  tree['a.jpg'] = jpg(new Blob([fixture(), 'x']), 'a.jpg', 10);
  await assert.rejects(linked(rows, [], sum), { message: 'Ảnh đã thay đổi: a.jpg. Chọn lại thư mục ảnh gốc.' });
  assert.equal(sums, 0);
  delete tree.sub['b.jpg'];
  await assert.rejects(linked(rows, [], sum), { message: 'Ảnh đã thay đổi: a.jpg. Không đọc được ảnh: b.jpg. Chọn lại thư mục ảnh gốc.' });
  // A photo from the file input with bytes not copied has no reference: picked again.
  await assert.rejects(linked([bare({ file: plain })], [], sum), { message: 'Không đọc được ảnh: c.jpg. Chọn lại thư mục ảnh gốc.' });
  // An autosave from before SPEC 117 (or with bytes copied) carries its photos: used as they are.
  const old = [{ file: list[0].file, sha256: rows[0].sha256, name: 'a.jpg' }];
  sums = 0;
  assert.equal((await linked(old, [], sum))[0].file, list[0].file);
  assert.equal(sums, 0);
  // Picked again: moved photos match by relative path, then by name, only with the same SHA-256.
  const moved = folder({ other: { 'a.jpg': list[0].file }, sub: { 'b.jpg': list[1].file } }, undefined, 'moved');
  const chosen = await match(rows, await handles.collect([moved]), sum);
  assert.deepEqual(chosen.map((c) => [c.file.name, c.ref.path, c.ref.root.name]), [['a.jpg', 'other/a.jpg', 'moved'], ['b.jpg', 'sub/b.jpg', 'moved']]);
  assert.deepEqual((await linked(rows, chosen, sum)).map((x) => x.file), chosen.map((c) => c.file));
  const wrong = folder({ 'a.jpg': list[0].file, sub: { 'b.jpg': jpg(shot(8), 'b.jpg') } });
  await assert.rejects(match(rows, await handles.collect([wrong]), sum), { message: 'Thư mục đã chọn thiếu ảnh hoặc có ảnh khác: b.jpg.' });
  // DJI names restart in every flight folder: the folder above both flights matches each row by
  // SHA-256, and each file is hashed once.
  const one = jpg(fixture(), 'DJI_0001.JPG'),
    two = jpg(shot(9), 'DJI_0001.JPG');
  const twins = await Promise.all(
    [two, one].map(async (f) => ({ name: f.name, sha256: await hash(f), ref: { path: f.name, size: f.size, modified: 1 } })),
  );
  sums = 0;
  const dcim = folder({ F1: { 'DJI_0001.JPG': one }, F2: { 'DJI_0001.JPG': two } }, undefined, 'DCIM');
  assert.deepEqual((await match(twins, await handles.collect([dcim]), sum)).map((c) => c.ref.path), ['F2/DJI_0001.JPG', 'F1/DJI_0001.JPG']);
  assert.equal(sums, 2);
  // Photos picked one by one are one root each: an answer that grants them all (Chrome's restore
  // prompt) is asked once; once the click's activation lapses, the rest wait for the next click.
  const each = { state: 'prompt', asked: 0 };
  await grant(['a.jpg', 'b.jpg', 'c.jpg'].map((n) => fileHandle(n, {}, each)));
  assert.equal(each.asked, 1);
  const lapsed = { state: 'prompt', asked: 0 };
  const late = ['a.jpg', 'b.jpg'].map((n) => ({
    ...fileHandle(n, {}, lapsed),
    requestPermission: async () => {
      lapsed.asked++;
      throw new DOMException('', 'SecurityError');
    },
  }));
  await grant(late);
  assert.equal(lapsed.asked, 1);
  // The file input of other browsers: relative paths come from webkitRelativePath.
  const inputs = [['a.jpg', list[0].file], ['sub/b.jpg', list[1].file]].map(([path, f]) =>
    Object.defineProperty(new File([f], f.name), 'webkitRelativePath', { value: 'bay/' + path }),
  );
  assert.deepEqual((await match(rows, { files: inputs, refs: new Map() }, sum)).map((c) => [c.file, c.ref]), inputs.map((f) => [f, undefined]));
  // Rows with their bytes need no match: they go on as they are.
  sums = 0;
  assert.deepEqual((await match(old, { files: [], refs: new Map() }, sum)).map((c) => c.file), [list[0].file]);
  assert.equal(sums, 0);
  // A photo changed on disk during a run fails to read: it is named.
  class Changed extends File {
    slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('', 'NotReadableError')) });
  }
  const during = await changedDuring([list[1], { ...list[0], file: new Changed(['x'], 'a.jpg') }]);
  assert.ok(during instanceof Missing && during.rows[0].file === list[1].file && !('file' in during.rows[1]));
  assert.equal(during.message, 'Ảnh đã thay đổi trong lúc chạy: a.jpg. Chọn lại thư mục ảnh để chạy tiếp.');
  // Only the changed photo is looked up again: b.jpg, still readable or copied, is not in the folder.
  sums = 0;
  const again = await match(during.rows, await handles.collect([folder({ 'a.jpg': list[0].file })]), sum);
  assert.ok(again[0].file === list[1].file && again[1].ref.path === 'a.jpg' && sums === 1);
  // File-input photos, Tự lưu on, copy off: the autosave rows have no bytes and no root. Picked again,
  // only the changed photo is found; the rows still readable in the tab pass through, so it runs on.
  const loose = [list[1], list[0]].map((p) => ({ ...bare(p), ref: { ...p.ref, root: undefined } }));
  assert.deepEqual(await sha(await linked(loose, again, sum)), loose.map((r) => r.sha256));
  assert.equal(await changedDuring(list), undefined);
});

test('SPEC 117 FR-1174: the web saves version 3 without images, opens it through the photo folder, copying writes version 1', async () => {
  const { project: webProject, handles } = await web();
  const { inspectPhotos, hash, photoName } = await photos;
  const tree = { 'a.jpg': jpg(fixture(), 'a.jpg'), 'b.jpg': jpg(shot(1), 'b.jpg'), 'copy.jpg': jpg(fixture(), 'copy.jpg') };
  const strip = ({ file, thumb, ref, ...rest }) => rest;
  const ovfly = (dir) =>
    Object.entries(dir).flatMap(([k, v]) =>
      v instanceof Blob ? [picked(k, v, k.split('/').at(-1))] : ovfly(Object.fromEntries(Object.entries(v).map(([n, f]) => [k + '/' + n, f]))),
    );
  await decoding(async () => {
    const got = await handles.collect([folder(tree)]);
    const list = (await inspectPhotos(got.files, new Map(), 0)).map((p) => ({ ...p, ref: got.refs.get(p.file) }));
    const params = { ...webProject.defaults, name: 'Bay' };
    const save = async (copy, photos = list) => {
      const out = writable();
      window.showDirectoryPicker = async (o) => (assert.equal(o.mode, 'readwrite'), out);
      try {
        await webProject.saveProject(params, photos, () => {}, copy);
      } finally {
        delete window.showDirectoryPicker;
      }
      const [name, dir] = Object.entries(out.tree)[0];
      assert.match(name, /^[a-f0-9-]{36}\.ovfly$/);
      return { dir, json: JSON.parse(await dir['project.json'].text()) };
    };
    const v3 = await save(false);
    // project.json and the thumbnails, no images/.
    assert.deepEqual(Object.keys(v3.dir).sort(), ['project.json', 'thumbs']);
    assert.deepEqual(Object.keys(v3.dir.thumbs), list.flatMap((p, i) => (p.thumb ? [i + '.jpg'] : [])));
    assert.equal(v3.json.version, 3);
    assert.deepEqual(
      v3.json.photos.map((p) => [p.name, p.path, p.size, p.sha256, p.camera, p.unreadable]),
      list.map((p) => [p.file.name, p.file.name, p.file.size, p.sha256, 'TEST', false]),
    );
    // No references in this profile (no IndexedDB here): the photo folder is picked again.
    const files = ovfly(v3.dir);
    const missing = await webProject.openProject(files, () => {}).catch((e) => e);
    assert.ok(missing instanceof handles.Missing, String(missing));
    assert.deepEqual(missing.rows.map((r) => [r.name, r.ref.path, r.sha256]), list.map((p) => [p.file.name, p.file.name, p.sha256]));
    const again = folder(tree, undefined, 'again');
    const chosen = await handles.match(missing.rows, await handles.collect([again]), hash);
    const opened = await webProject.openProject(files, () => {}, undefined, (rows) => handles.linked(rows, chosen, hash));
    // Same order, copies and SHA-256 as the photos saved; the photos keep the new references.
    assert.deepEqual(opened.photos.map(strip), list.map((p) => ({ ...strip(p), name: p.file.name })));
    assert.deepEqual(opened.photos.map((p) => p.duplicateOf), [undefined, undefined, 0]);
    assert.ok(opened.photos.every((p) => p.ref.root.name === 'again'));
    assert.equal(opened.params.name, 'Bay');
    // A photo changed after saving is named by the reference check.
    const refs = (rows) => rows.map((r, i) => ({ ...r, ref: list[i].ref }));
    assert.equal((await webProject.openProject(files, () => {}, undefined, (rows) => handles.linked(refs(rows), [], hash))).photos.length, 3);
    tree['b.jpg'] = jpg(shot(2), 'b.jpg', 9);
    await assert.rejects(webProject.openProject(files, () => {}, undefined, (rows) => handles.linked(refs(rows), [], hash)), {
      message: 'Ảnh đã thay đổi: b.jpg. Chọn lại thư mục ảnh gốc.',
    });
    tree['b.jpg'] = list[1].file;
    // Version 3 entries are checked.
    const manifest = (photos) => picked('project.json', JSON.stringify({ ...v3.json, photos }));
    for (const bad of [{ path: 1 }, { path: undefined }, { size: -1 }, { size: 1.5 }, { size: '9' }])
      await assert.rejects(webProject.openProject([manifest(v3.json.photos.map((p) => ({ ...p, ...bad })))], () => {}), {
        message: 'Dữ liệu ảnh không hợp lệ.',
      });
    // Chép ảnh vào dự án: version 1 as before SPEC 117, images/ and the same project.json except the id.
    const v1 = await save(true);
    assert.deepEqual(Object.keys(v1.dir).sort(), ['images', 'project.json']);
    const { id, ...rest } = v1.json;
    assert.deepEqual(rest, JSON.parse(JSON.stringify({ ...params, version: 1, photos: list.map((p) => ({ sha256: p.sha256, name: photoName(p), position: p.position })) })));
    assert.deepEqual(
      await Promise.all(Object.values(v1.dir.images).map((b) => b.arrayBuffer().then((x) => Buffer.from(x).toString('base64')))),
      await Promise.all(list.map((p) => p.file.arrayBuffer().then((x) => Buffer.from(x).toString('base64')))),
    );
    // The version 1 opens as before, with the same photos as the version 3.
    assert.deepEqual((await webProject.openProject(ovfly(v1.dir), () => {})).photos.map(strip), opened.photos.map(strip));
    // Photos without a reference also write version 1.
    assert.equal((await save(false, list.map(({ ref, ...p }) => p))).json.version, 1);
  });
  // Windows refuses a version 3 with the FR-1174 message; the web still refuses a version 2.
  const { openProject, defaults } = await project;
  const v3 = (version) => picked('project.json', JSON.stringify({ ...defaults, id: crypto.randomUUID(), version, photos: [{ sha256: 'a'.repeat(64), name: 'a.jpg', path: 'a.jpg', size: 1 }] }));
  await assert.rejects(openProject([v3(3)], () => {}), {
    message: 'Dự án lưu trên web: mở bằng Chrome hoặc Edge, hoặc lưu lại trên web kèm Chép ảnh vào dự án.',
  });
  await assert.rejects(webProject.openProject([v3(2)], () => {}), { message: 'Mở dự án liên kết bằng bản Windows để đọc ảnh gốc.' });
});

test('SPEC 117 FR-1176: Sau khi thêm ảnh is off by default, kept in project.json, and old projects still open', async () => {
  const { openProject, saveProject, defaults } = await project;
  assert.equal(defaults.profile.after, undefined);
  bridge.links = [{ url: 'file:///a.jpg', size: 9 }];
  const manifest = (json) => picked('project.json', json);
  const photos = [{ sha256: 'a'.repeat(64), name: 'a.jpg' }];
  const open = (profile) =>
    openProject([manifest(JSON.stringify({ ...defaults, profile, id: crypto.randomUUID(), version: 2, photos }))], () => {});
  // A project saved before SPEC 117 has no `after` field.
  assert.equal((await open(defaults.profile)).params.profile.after, undefined);
  for (const after of ['align', 'auto']) {
    const opened = await open({ ...defaults.profile, after });
    assert.equal(opened.params.profile.after, after);
    await saveProject(opened.params, opened.photos, () => {});
    assert.equal(JSON.parse(bridge.json).profile.after, after);
    assert.equal((await openProject([manifest(bridge.json)], () => {})).params.profile.after, after);
  }
  for (const after of ['dense', '', null, 1])
    await assert.rejects(open({ ...defaults.profile, after }), { message: 'Dự án không hợp lệ hoặc sai phiên bản.' });
});

test('SPEC 118 FR-1181, FR-1182: an Ortho band samples bilinearly from the photo part it was sent', async () => {
  const { sampleColor } = await import('../apps/web/src/flycam/quality.ts');
  // ortho.worker.ts as a worker sees it: `self`, postMessage and onmessage on the global. It binds
  // postMessage once, at its first import, so every test reads the one array that stand-in fills.
  const posted = (globalThis.workerPosted = []);
  globalThis.self = globalThis;
  globalThis.postMessage = (message) => globalThis.workerPosted.push(message);
  await import('../apps/web/src/flycam/ortho.worker.ts');
  // Nadir camera 10 m above flat ground at 0 m: 1 m per pixel, so 0.5 m cells fall between pixel centres.
  const cam = { width: 4, height: 4, cx: 2, cy: 2, focal: 10 };
  const photo = Uint8ClampedArray.from({ length: 64 }, (_, i) => [((i >> 2) % 2) * 200, (i >> 4) * 10, 7, 255][i % 4]);
  // The part from column 1: three columns, all rows.
  const part = Uint8ClampedArray.from({ length: 48 }, (_, i) => photo[16 * Math.floor(i / 12) + 4 + (i % 12)]);
  const { port1, port2 } = new MessageChannel();
  // One depth map pixel for the 4 × 4 photo, seeing nothing nearer: no cell is hidden (FR-1184).
  port2.postMessage({ order: 0, colors: part, crop: [1, 0, 3, 4], depth: Float32Array.of(Infinity) });
  await globalThis.onmessage({
    data: {
      kind: 'band',
      rows: [0, 8],
      width: 8,
      left: -2,
      top: 2,
      gsd: 0.5,
      scale: 1,
      base: [8, 8],
      factor: 1,
      demWidth: 8,
      z: new Float32Array(64),
      zRow: 0,
      cam,
      views: [{ order: 0, r: [1, 0, 0, 0, -1, 0, 0, 0, -1], center: [0, 0, 10], box: [3, 8, 0, 8] }],
      // Every block (one cell at 0.5 m) is the photo's (FR-1185).
      labels: new Uint16Array(64).fill(1),
      block: 1,
      columns: 8,
      across: 1,
      done: new Uint8Array(1),
      last: new Int32Array([0]),
      checkpoint: false,
      ports: [port1],
    },
  });
  port1.close();
  const out = posted.find((m) => m.band).band;
  const expected = new Uint8ClampedArray(256);
  for (let row = 0; row < 8; row++)
    for (let col = 3; col < 8; col++) {
      sampleColor(photo, 4, 4, (col + 0.5) / 2, (row + 0.5) / 2, expected, 4 * (row * 8 + col));
      expected[4 * (row * 8 + col) + 3] = 255;
    }
  assert.deepEqual([...out], [...expected]);
  // Cell (3, 0) lies a quarter of the way from column 1 (200) to column 2 (0): 150, not the nearest 200.
  assert.equal(out[4 * 3], 150);
});

test('SPEC 118 FR-1183: the Ortho projection surface keeps an inclined plane and a box, drops a spike and a strip of noise, fills holes inside the footprints only; heights are bilinear', async () => {
  const { projectionSurface, heightAt } = await import('../apps/web/src/flycam/quality.ts');
  // 4 m × 3 m at 5 cm, rising 10 cm per metre east and 5 cm per metre south, at cell centres (column, row).
  const width = 80,
    height = 60,
    gsd = 0.05,
    plane = (x, y) => 50 + 0.1 * x * gsd + 0.05 * y * gsd;
  const z = Float32Array.from({ length: width * height }, (_, i) => plane(i % width, Math.floor(i / width)));
  const everywhere = [[0, width, 0, height]];
  const error = (s, cells) => Math.max(...cells.map((i) => Math.abs(s[i] - z[i])));
  const all = [...z.keys()];
  assert.ok(error(projectionSurface(z, width, height, gsd, everywhere), all) < 0.001);
  // A 2 m spike is dropped and filled from its neighbours, not smeared over them.
  const spike = z.slice();
  spike[30 * width + 40] += 2;
  assert.ok(error(projectionSurface(spike, width, height, gsd, everywhere), all) < 0.001);
  // Two 0.5 m holes; the footprints reach x < 55 cells only: the west one is filled, the east one stays NoData.
  const holes = z.slice(),
    west = [],
    east = [];
  for (let y = 20; y < 30; y++)
    for (let x = 10; x < 20; x++) {
      holes[y * width + x] = holes[y * width + x + 50] = -9999;
      west.push(y * width + x);
      east.push(y * width + x + 50);
    }
  const filled = projectionSurface(holes, width, height, gsd, [[0, 55, 0, height]]);
  assert.ok(error(filled, west) < 0.002, String(error(filled, west)));
  assert.ok(east.every((i) => filled[i] === -9999));
  // Cells of the DSM outside the footprints are kept, and the input is left as it was.
  assert.ok(Math.abs(filled[25 * width + 75] - z[25 * width + 75]) < 0.001 && holes[20 * width + 10] === -9999);
  // A 1 m strip of noise 4-24 m above the ground, like the helenenschacht road, goes whole (no cell of it is
  // near the ground, so its median is noise) and takes the ground from its sides.
  const road = z.slice(),
    strip = [];
  let seed = 7;
  for (let y = 0; y < height; y++)
    for (let x = 30; x < 50; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      road[y * width + x] += 4 + (20 * seed) / 2 ** 32;
      strip.push(y * width + x);
    }
  assert.ok(error(projectionSurface(road, width, height, gsd, everywhere), strip) < 0.05);
  // A 2 m box 1.5 m high, like the car beside it, keeps its top.
  const box = z.slice();
  for (let y = 10; y < 50; y++) for (let x = 20; x < 60; x++) box[y * width + x] += 1.5;
  assert.ok(Math.abs(projectionSurface(box, width, height, gsd, everywhere)[30 * width + 40] - box[30 * width + 40]) < 0.02);
  // Bilinear height between cell centres is exact on a plane; beside NoData there is none.
  for (const [x, y] of [
    [12.3, 7.8],
    [0.5, 0.5],
    [79.5, 59.5],
    [40, 30.25],
  ])
    assert.ok(Math.abs(heightAt(z, width, height, x, y) - plane(x - 0.5, y - 0.5)) < 1e-4, String([x, y]));
  assert.equal(heightAt(holes, width, height, 10.2, 25.5), -9999);
  // At the 3.52 cm DEM of helenenschacht at 8 threads (reach 14, stride 3) the 1 m window takes 10 × 10
  // samples: all of them count, so a 6 m step across the rows drops the same cells as its transpose across
  // the columns. With 9 × 9 slots its southern rows fell off the buffer.
  const side = 60,
    step = (across) => Float32Array.from({ length: side * side }, (_, i) => ((across ? i % side : Math.floor(i / side)) < 27 ? 0 : 6));
  const rows = projectionSurface(step(false), side, side, 0.035215, []),
    columns = projectionSurface(step(true), side, side, 0.035215, []);
  const dropped = (s, transpose) => Array.from({ length: side * side }, (_, i) => s[transpose ? (i % side) * side + Math.floor(i / side) : i] === -9999);
  assert.ok(dropped(rows).some(Boolean));
  assert.deepEqual(dropped(rows), dropped(columns, true));
});

test('SPEC 123: canopy steps limit projection slope without altering DSM elevations or NoData', async () => {
  const { projectionSurface } = await import('../apps/web/src/flycam/quality.ts');
  const w = 260, h = 220, gsd = 0.05;
  const z = Float32Array.from({ length: w * h }, (_, i) =>
    i % w < 3 ? -9999 : i % w > 130 && i / w > 110 ? 478 : 460);
  const original = z.slice();
  const projected = projectionSurface(z, w, h, gsd, [[3, w, 0, h]]);
  assert.deepEqual(z, original);
  assert.equal(projected[0], -9999);
  assert.ok(projected.at(-1) > projected[w - 1]);
  const oblique = projectionSurface(z, w, h, gsd, [[3, w, 0, h]], {
    left: 0, top: 0, views: [{ center: [60, 60, 510], dem: [0, w, 0, h] }],
  });
  assert.ok(oblique.at(-1) - oblique[w - 1] < projected.at(-1) - projected[w - 1]);
  assert.deepEqual(z, original);
  for (let i = 0; i < projected.length; i++) {
    for (const delta of [1, w]) {
      if (i < delta || (delta === 1 && i % w === 0)) continue;
      const a = projected[i], b = projected[i - delta];
      if (a !== -9999 && b !== -9999) assert.ok(Math.abs(a - b) <= 1.2 * gsd + 0.0001);
    }
  }
});

test('SPEC 118 FR-1184, FR-1185: a band blends label photos with weights summing to 1 across a seam; a tall box hides the ground behind it from an oblique photo, another photo fills it, and with none the oblique photo fills it; cells outside every frame stay empty; a steep wall facing a photo does not hide itself', async () => {
  const { depthMap, hidden } = await import('../apps/web/src/flycam/quality.ts');
  const posted = (globalThis.workerPosted = []);
  globalThis.self = globalThis;
  globalThis.postMessage = (message) => globalThis.workerPosted.push(message);
  await import('../apps/web/src/flycam/ortho.worker.ts');
  // 8 m × 8 m at 10 cm with its north-west corner at (0, 8); blocks of 3 cells, 27 to a row.
  const size = 80,
    gsd = 0.1,
    cam = { width: 400, height: 400, cx: 200, cy: 200, focal: 400 },
    nadir = [1, 0, 0, 0, -1, 0, 0, 0, -1];
  // Each view: [r, centre, RGB of its whole photo]; labels by block, 1 for the first view.
  const band = async (z, views, labels) => {
    const { port1, port2 } = new MessageChannel();
    for (const [order, [r, center, rgb]] of views.entries())
      port2.postMessage({
        order,
        colors: new Uint8ClampedArray(4 * cam.width * cam.height).map((_, i) => [...rgb, 255][i % 4]),
        crop: [0, 0, cam.width, cam.height],
        depth: depthMap(z, size, gsd, 0, 8, [0, size, 0, size], r, center, cam),
      });
    posted.length = 0;
    await globalThis.onmessage({
      data: {
        kind: 'band',
        rows: [0, size],
        width: size,
        left: 0,
        top: 8,
        gsd,
        scale: 1,
        base: [size, size],
        factor: 1,
        demWidth: size,
        z,
        zRow: 0,
        cam,
        views: views.map(([r, center], order) => ({ order, r, center, box: [0, size, 0, size] })),
        labels,
        block: 3,
        columns: 27,
        across: 1,
        done: new Uint8Array(1),
        last: new Int32Array([views.length - 1]),
        checkpoint: false,
        ports: [port1],
      },
    });
    port1.close();
    const out = posted.find((m) => m.band).band;
    // [R, alpha] of each cell.
    return Array.from({ length: size * size }, (_, i) => [out[4 * i], out[4 * i + 3]]);
  };
  const flat = new Float32Array(size * size);
  const west = new Uint16Array(27 * 27).map((_, b) => (b % 27 < 13 ? 1 : 2));
  // Two nadir photos 20 m up, both grey 100: every cell is 100, whatever the two weights.
  const left = [nadir, [2, 4, 20]],
    right = [nadir, [6, 4, 20]];
  const same = await band(flat, [[...left, [100, 100, 100]], [...right, [100, 100, 100]]], west);
  assert.ok(same.every(([red, alpha]) => red === 100 && alpha === 255));
  // A 60-level jump now spans seven 30 cm blocks (21 cells), with flat interiors.
  const seam = (await band(flat, [[...left, [100, 100, 100]], [...right, [160, 160, 160]]], west)).slice(40 * size, 41 * size);
  assert.equal(seam[27][0], 100);
  assert.equal(seam[50][0], 160);
  assert.ok(seam.every(([red, alpha], i) => alpha === 255 && (!i || (red >= seam[i - 1][0] && red - seam[i - 1][0] <= 3))));
  // A box 1 m wide and 4 m high at x, y 3.5-4.5 m. Photo A (red) looks east 20° from the vertical from (0, 4,
  // 10 m) and labels every block; the box hides the ground east of it, x 4.5 to about 7.5 m, from A. Photo B
  // (blue), straight down from 30 m, sees it.
  const box = flat.map((_, i) => (i % size >= 35 && i % size < 45 && Math.floor(i / size) >= 35 && Math.floor(i / size) < 45 ? 4 : 0));
  const s = Math.sin((20 * Math.PI) / 180),
    c = Math.cos((20 * Math.PI) / 180);
  const a = [[c, 0, s, 0, -1, 0, s, 0, -c], [0, 4, 10], [255, 0, 0]],
    b = [nadir, [4, 4, 30], [0, 0, 255]],
    all = new Uint16Array(27 * 27).fill(1);
  const both = await band(box, [a, b], all),
    alone = await band(box, [a], all);
  // [column, row]: x = (column + 0.5) / 10 m, y = 8 - (row + 0.5) / 10 m. West of the box, south of its
  // shadow, its top and the far corner are A's; x 5, 6 and 7 m east of it are B's. Without B no photo sees them:
  // A, the only photo covering them, fills them as Agisoft does (FR-1184, owner 19/12/2026), not empty.
  for (const [col, row] of [
    [20, 40],
    [60, 70],
    [40, 40],
    [78, 2],
  ])
    assert.deepEqual([both[row * size + col], alone[row * size + col]], [[255, 255], [255, 255]], String([col, row]));
  for (const col of [50, 60, 70]) {
    assert.deepEqual(both[40 * size + col], [0, 255], String(col));
    assert.deepEqual(alone[40 * size + col], [255, 255], String(col));
  }
  assert.ok(alone.every(([red, alpha]) => red === 255 && alpha === 255));
  // Photo C straight down from 10 m over x = -3 m frames x -8 to 2 m only: on the box scene with every block
  // its label, cells west of x 2 m take its grey 7, cells east of it stay empty, hidden fill or not.
  const edge = await band(box, [[nadir, [-3, 4, 10], [7, 7, 7]]], all);
  assert.ok(edge.every(([red, alpha], i) => (i % size < 20 ? red === 7 && alpha === 255 : red === 0 && alpha === 0)));
  // A ray test hides x 4.55-7.45 m (columns 45-74) from A. The 3 × 3 farthest step shrinks the box by one map
  // pixel, about 0.3 m of ground here: A still colours the far end of the shadow, columns 72-74, and no more.
  assert.deepEqual(both.slice(40 * size + 45, 40 * size + 75).map(([red]) => red), [...Array(27).fill(0), 255, 255, 255]);
  assert.ok(both.slice(40 * size + 75, 41 * size).every(([red, alpha]) => red === 255 && alpha === 255));
  // A wall rising 20 m over x 3.5-4.5 m faces a camera 30 m above x 4 m: its depth changes by metres within
  // one map pixel, yet no cell of it is hidden (880 were with each pixel's nearest depth alone).
  const wall = flat.map((_, i) => Math.min(20, Math.max(0, ((i % size) + 0.5) / 10 - 3.5) * 20)),
    map = depthMap(wall, size, gsd, 0, 8, [0, size, 0, size], nadir, [4, 4, 30], cam);
  for (let i = 0; i < size * size; i++) {
    const dx = ((i % size) + 0.5) * gsd - 4,
      dy = 8 - (Math.floor(i / size) + 0.5) * gsd - 4,
      d = 30 - wall[i];
    const u = cam.cx + (dx * cam.focal) / d,
      v = cam.cy - (dy * cam.focal) / d;
    assert.ok(!hidden(d, map[Math.floor(v / 8) * 50 + Math.floor(u / 8)]), String(i));
  }
});

test('SPEC 118 FR-1185: block labels come out the same every time, every seen block has one, each photo keeps one connected region holding its own nadir point; blocks no photo sees take the best photo covering them', async () => {
  const { orthoLabels } = await import('../apps/web/src/flycam/quality.ts');
  // 36 m × 24 m: surface at 20 cm with bumps of ±0.3 m, Ortho at 10 cm, blocks of 3 cells (120 × 80).
  const width = 180,
    height = 120,
    z = Float32Array.from({ length: width * height }, (_, i) => 0.3 * Math.sin((i % width) * 0.2) * Math.cos(Math.floor(i / width) * 0.14));
  const ortho = { width: 360, height: 240, gsd: 0.1 },
    cam = { width: 400, height: 300, cx: 200, cy: 150, focal: 400 };
  // Six nadir photos 12 m apart, 19.6-20.4 m up, turned -3° to 3°: 20 × 15 m footprints that overlap.
  const views = Array.from({ length: 6 }, (_, k) => {
    const t = (((k * 7) % 6) - 2.5) * (Math.PI / 450);
    return {
      r: [Math.cos(t), Math.sin(t), 0, Math.sin(t), -Math.cos(t), 0, 0, 0, -1],
      center: [6 + 12 * (k % 3) + 0.3 * (k % 2), 6 + 12 * Math.floor(k / 3) - 0.2 * (k % 3), 20 + 0.4 * ((k % 3) - 1)],
      box: [0, ortho.width, 0, ortho.height],
      dem: [0, width, 0, height],
    };
  });
  const labels = orthoLabels(z, width, 0.2, 0, 24, ortho, 3, views, cam);
  assert.deepEqual(orthoLabels(z, width, 0.2, 0, 24, ortho, 3, views, cam), labels);
  assert.equal(labels.length, 120 * 80);
  assert.ok(labels.every((l) => l >= 1 && l <= 6));
  for (const [k, { center }] of views.entries()) {
    const own = Math.floor((24 - center[1]) / 0.3) * 120 + Math.floor(center[0] / 0.3);
    assert.equal(labels[own], k + 1, 'nadir of photo ' + k);
    // One 4-connected region: a flood fill from the nadir block reaches every block of the label.
    const seen = new Set([own]);
    for (const b of seen)
      for (const n of [b % 120 ? b - 1 : -1, (b + 1) % 120 ? b + 1 : -1, b - 120, b + 120])
        if (n >= 0 && n < labels.length && labels[n] === k + 1) seen.add(n);
    assert.equal(seen.size, labels.filter((l) => l === k + 1).length, 'region of photo ' + k);
  }
  // FR-1184 (owner 19/12/2026): 8 m × 8 m at 10 cm, a box 1 m wide and 4 m high at x, y 3.5-4.5 m. Photo A looks
  // east 20° from (0, 4, 10 m) and frames it all; the box hides x 4.5 to about 7.5 m behind it from A. Photo B,
  // straight down from 10 m over x = -1 m, frames x < 4 m only. No photo sees the shadow: its blocks take A, the
  // only photo covering them, instead of none. Same labels every time, every block has one, one region each.
  const size = 80,
    tall = Float32Array.from({ length: size * size }, (_, i) => (i % size >= 35 && i % size < 45 && Math.floor(i / size) >= 35 && Math.floor(i / size) < 45 ? 4 : 0));
  const s = Math.sin((20 * Math.PI) / 180),
    c = Math.cos((20 * Math.PI) / 180),
    square = { width: 400, height: 400, cx: 200, cy: 200, focal: 400 },
    grid = { width: size, height: size, gsd: 0.1 };
  const pair = [
    { r: [c, 0, s, 0, -1, 0, s, 0, -c], center: [0, 4, 10], box: [0, size, 0, size], dem: [0, size, 0, size] },
    { r: [1, 0, 0, 0, -1, 0, 0, 0, -1], center: [-1, 4, 10], box: [0, 40, 0, size], dem: [0, 40, 0, size] },
  ];
  const shadowed = orthoLabels(tall, size, 0.1, 0, 8, grid, 3, pair, square);
  assert.deepEqual(orthoLabels(tall, size, 0.1, 0, 8, grid, 3, pair, square), shadowed);
  // Block (column, row) of x 6 m, y 4 m: in the shadow.
  assert.equal(shadowed[Math.floor(4 / 0.3) * 27 + Math.floor(6 / 0.3)], 1);
  assert.ok(shadowed.every((l) => l === 1 || l === 2), JSON.stringify([...new Set(shadowed)]));
  for (const label of [1, 2]) {
    const start = shadowed.indexOf(label),
      seen = new Set([start]);
    assert.ok(start >= 0, 'label ' + label);
    for (const b of seen)
      for (const n of [b % 27 ? b - 1 : -1, (b + 1) % 27 ? b + 1 : -1, b - 27, b + 27])
        if (n >= 0 && n < shadowed.length && shadowed[n] === label) seen.add(n);
    assert.equal(seen.size, shadowed.filter((l) => l === label).length, 'region of label ' + label);
  }
});

test('SPEC 118 FR-1181: ortho.tif tiles are Deflate (zlib) of the SPEC 116 tiles; readTiff reads Deflate and raw', async () => {
  const { tiff, readTiff } = await import('../apps/web/src/flycam/quality.ts');
  const { inflateSync } = await import('node:zlib');
  const grid = { left: 500000, top: 1200000, width: 700, height: 300, gsd: 0.02 };
  const rgba = Uint8ClampedArray.from({ length: 700 * 300 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7) % 251));
  // [tag]: values of every IFD (level), for the tags read here.
  const ifds = async (file) => {
    const d = new DataView(await file.arrayBuffer()),
      out = [];
    for (let ifd = d.getUint32(4, true); ifd; ifd = d.getUint32(ifd + 2 + 12 * d.getUint16(ifd, true), true)) {
      const tags = {};
      for (let k = 0; k < d.getUint16(ifd, true); k++) {
        const e = ifd + 2 + 12 * k,
          type = d.getUint16(e + 2, true),
          n = d.getUint32(e + 4, true),
          size = { 2: 1, 3: 2, 4: 4, 12: 8 }[type];
        const at = n * size > 4 ? d.getUint32(e + 8, true) : e + 8;
        tags[d.getUint16(e, true)] = type === 3 || type === 4 ? Array.from({ length: n }, (_, i) => (type === 3 ? d.getUint16(at + 2 * i, true) : d.getUint32(at + 4 * i, true))) : [n];
      }
      out.push(tags);
    }
    return { d, out };
  };
  const raw = await ifds(await tiff(grid, 32648, rgba, 'ortho.tif'));
  const packed = await ifds(await tiff(grid, 32648, rgba, 'ortho.tif', true));
  assert.deepEqual(packed.out.map((t) => t[259][0]), [8, 8]);
  assert.deepEqual(raw.out.map((t) => t[259][0]), [1, 1]);
  for (const [level, tags] of packed.out.entries()) {
    const same = raw.out[level];
    for (const id of Object.keys(same)) if (![259, 324, 325].includes(+id)) assert.deepEqual(tags[id], same[id], 'tag ' + id);
    tags[324].forEach((at, t) => {
      const tile = inflateSync(new Uint8Array(packed.d.buffer, at, tags[325][t]));
      assert.deepEqual(tile, Buffer.from(raw.d.buffer, same[324][t], same[325][t]), 'level ' + level + ' tile ' + t);
    });
  }
  // Raw tiles keep the SPEC 116 bytes; a Deflate elevation tile reads back like a raw one.
  const z = Float32Array.from({ length: 700 * 300 }, (_, i) => (i % 7 === 3 ? -9999 : 40 + (i % 1013) / 10));
  for (const deflate of [false, true]) assert.deepEqual((await readTiff(await tiff(grid, 32648, z, 'dsm.tif', deflate))).z, z);
});

test('SPEC 118 FR-1181: the Ortho budget keeps the helenenschacht grids and shrinks the colour source of large photos, not the cells', async () => {
  const { orthoBudget, scaledGrid } = await import('../apps/web/src/flycam/quality.ts');
  // helenenschacht as measured in research.md section 3: 5472×3648 photos, native cell, DEM grid.
  const native = 0.010990946763240115,
    base = { left: 610798.3088560272, top: 5277785.852577451, gsd: 0.03323062601876885, width: 3967, height: 4646 };
  const ortho = (memoryMiB, threads, photo = { width: 5472, height: 3648 }, own = native, frames, surface) => {
    const b = orthoBudget(memoryMiB, threads, photo, own, own, base, frames, surface);
    return { ...b, grid: scaledGrid(base, b.gsd / base.gsd), half: (memoryMiB * 1048576) / 2 };
  };
  const low = ortho(2048, 2);
  assert.deepEqual([low.decoders, low.source, low.cells], [1, 1, (low.half - low.held) / 17]);
  // 8 threads ran as 6 on the i7 (defaultWorkers): 2 decoders either way, the native cell not widened.
  for (const threads of [6, 8]) {
    const high = ortho(8192, threads);
    assert.deepEqual([high.decoders, high.source, high.grid.width, high.grid.height, high.gsd], [2, 1, 11995, 14047, native]);
  }
  // 100 MP at Tiết kiệm and 45 MP at 1024 MiB: 16 bytes per original pixel exceeded the half, which
  // left the old budget its 1e6-cell floor. Now the source shrinks and photos and cells share the half.
  for (const [photo, memoryMiB] of [
    [{ width: 12288, height: 8192 }, 2048],
    [{ width: 8192, height: 5464 }, 1024],
  ]) {
    const own = (native * 5472) / photo.width,
      b = ortho(memoryMiB, 2, photo, own);
    assert.ok(16 * photo.width * photo.height > b.half && b.source < 1 && b.cells > 1e7, JSON.stringify(b));
    assert.ok(b.held <= (b.half / 2) * 1.000001 && b.held + 17 * b.grid.width * b.grid.height <= b.half * 1.001, JSON.stringify(b));
    assert.ok(b.gsd >= own / b.source, JSON.stringify(b));
  }
  assert.equal(Math.round(12288 * ortho(2048, 2, { width: 12288, height: 8192 }).source), 4096);
  // Band parts adding up to less than a frame count as one; at Tiết kiệm there is one band, so one frame.
  assert.deepEqual(ortho(2048, 2, undefined, native, 0.6), low);
  // At 6 threads there are at most 4 bands, so at most 4 frames: the helenenschacht grid stays native.
  for (const frames of [2.5, 4]) {
    const { grid, source } = ortho(8192, 6, undefined, native, frames);
    assert.deepEqual([source, grid.width, grid.height], [1, 11995, 14047]);
  }
  // SPEC 124: trade decoder parallelism for native sampling under pressure.
  const wide=ortho(8192,8,undefined,native,6);
  assert.deepEqual([wide.decoders,wide.source,wide.gsd],[1,1,native]);
  const dem=base.width*base.height;
  const saving=ortho(2048,2,undefined,native,1,dem);
  assert.deepEqual([saving.held-low.held,saving.grid.width,saving.grid.height],[4*dem,5847,6848]);
  assert.deepEqual([ortho(8192,8,undefined,native,1,dem).grid.width,ortho(8192,8,undefined,native,1,dem).held-ortho(8192,8).held],[11995,8*dem]);
  for(const t of [saving,wide,ortho(8192,16,undefined,native,1,1e8),ortho(2048,6,undefined,native,1,70e6),ortho(2048,6,undefined,native,1,2e8)]){
    assert.equal(t.decoders,1);
    assert.ok(t.cells>1e6&&t.held+17*t.cells<=t.half*1.000001&&t.cells*22<=t.half);
  }
  assert.throws(()=>ortho(2048,6,undefined,native,1,3e8),/Không đủ bộ nhớ 2048 MiB cho Ortho/);
  // The 8-thread runs (6 on the i7, so at most 4 frames) on their own DEM, 3671 × 4392 at 3.52 cm, stay native.
  const n8 = 0.011354111381600038,
    b8 = { left: 610800.2478043571, top: 5277786.788214405, gsd: 0.03521516959170764, width: 3671, height: 4392 };
  const eight = orthoBudget(8192, 6, { width: 5472, height: 3648 }, n8, n8, b8, 4, b8.width * b8.height),
    g8 = scaledGrid(b8, eight.gsd / b8.gsd);
  assert.deepEqual([eight.gsd, g8.width, g8.height], [n8, 11386, 13622]);
});

test('SPEC 118 T037: a result that lets its Ortho go keeps a report.json listing only the files left, which opens again', async () => {
  const { dropOrtho, parseResult } = await import('../apps/web/src/flycam/results.ts');
  const { createHash } = await import('node:crypto');
  const sum = async (f) => createHash('sha256').update(Buffer.from(await f.arrayBuffer())).digest('hex');
  const files = new Map(['sparse.zip', 'dsm.tif', 'dsm.png', 'ortho.png', 'ortho.tif'].map((name) => [name, new File([name], name)]));
  const grid = { left: 500000, top: 1200000, gsd: 0.05, width: 4, height: 4 };
  const report = {
    version: 1,
    id: 'run',
    project: 'p',
    source: 's',
    status: 'complete',
    engine: 'WebSfM 1.1.1',
    ties: 100,
    error: 0.5,
    registered: 2,
    total: 2,
    unregistered: [],
    seconds: 1,
    config: { mode: 'web', memoryMiB: 2048, side: 960, threads: 2, stage: 'ortho', pairs: 'auto', orthoPixels: 5472 },
    fit: { mode: 'gps', epsg: 32648 },
    grid,
    orthoGrid: { ...grid, gsd: 0.01, width: 20, height: 20 },
    warnings: [],
    points: [],
    cameras: [],
    files: Object.fromEntries(await Promise.all([...files].map(async ([name, f]) => [name, await sum(f)]))),
  };
  files.set('report.json', new File([JSON.stringify(report)], 'report.json'));
  const kept = dropOrtho({ report, files, local: false, webOrtho: true });
  // The Blobs leave the Map itself, which web() still holds while the new Ortho runs.
  assert.equal(kept.files, files);
  assert.deepEqual([...files.keys()].sort(), ['dsm.png', 'dsm.tif', 'report.json', 'sparse.zip']);
  assert.equal(kept.webOrtho, false);
  // Xuất… downloads this report.json; Mở kết quả (load() in HostedFlycam.tsx) parses it and checks every file it lists.
  const exported = parseResult(await files.get('report.json').text(), { id: 'p', source: 's' });
  assert.deepEqual(exported, JSON.parse(JSON.stringify(kept.report)));
  assert.deepEqual(Object.keys(exported.files).sort(), ['dsm.png', 'dsm.tif', 'sparse.zip']);
  for (const [name, expected] of Object.entries(exported.files)) assert.equal(await sum(files.get(name)), expected, name);
  assert.equal(exported.orthoGrid, undefined);
  assert.equal(exported.config.orthoPixels, undefined);
  // The report the run started from is left whole: a DEM reuse reads it.
  assert.ok(report.orthoGrid && report.files['ortho.tif'] && report.config.orthoPixels);
});

test('SPEC 118 FR-1184, T037, T038: Tạo Ortho transfers every decoder its projection surface copy, so the page keeps none, and lets the shown Ortho go only as its own starts', async () => {
  const { surface } = await import('../apps/web/src/flycam/surface.ts');
  // Stand-in workers: a transferred buffer is detached, as postMessage does; each answer carries what surface() reads.
  const decoded = [],
    order = [];
  globalThis.Worker = class {
    postMessage(m, transfer) {
      order.push(m.kind);
      for (const b of transfer) if (b instanceof ArrayBuffer) structuredClone(b, { transfer: [b] });
      if (m.kind === 'decode') decoded.push(m.z.byteLength);
      const data = {
        raster: () => ({ png: new File([], 'x.png'), tif: new File([], 'x.tif'), low: -1, high: 1, valid: 1 }),
        surface: () => ({ z: new Float32Array(m.width * m.height), labels: new Uint16Array(1) }),
        band: () => ({ band: new Uint8ClampedArray(4 * m.width * (m.rows[1] - m.rows[0])) }),
        decode: () => ({}),
      }[m.kind]();
      setTimeout(() => this.onmessage({ data }));
    }
    terminate() {}
  };
  // 20 m × 20 m of flat ground under one nadir photo from 10 m; 6 threads give 2 decoders.
  const grid = { left: 0, top: 20, gsd: 0.5, width: 40, height: 40 },
    z = new Float32Array(1600);
  const model = {
    dense: { grid, z, ground: z },
    geo: { views: [{ index: 0, center: [10, 10, 10], r: { to1DArray: () => [1, 0, 0, 0, -1, 0, 0, 0, -1] } }] },
    camera: { width: 400, height: 400, cx: 200, cy: 200, focal: 400 },
    originalSide: 400,
    points: [[10, 10, 0]],
    summary: { config: { threads: 6 } },
  };
  const report = { fit: { epsg: 32648 }, warnings: [], config: { memoryMiB: 8192 } },
    files = new Map();
  const run = (ortho) =>
    surface(model, [{ file: new File([], 'a.jpg') }], ortho, new AbortController().signal, () => {}, report, files, undefined, { dense: 0, dem: 1, ortho: 4 }, () => {}, undefined, () => order.push('drop'));
  try {
    await run(false);
    // A DEM alone keeps the shown Ortho.
    assert.deepEqual(order, ['raster', 'raster']);
    order.length = 0;
    await run(true);
  } finally {
    delete globalThis.Worker;
  }
  // On bff5687 the first decoder's copy went as a clone and stayed on the page: [6400, 0].
  assert.deepEqual(decoded, [0, 0]);
  assert.ok(files.has('ortho.tif'));
  // T038: after the DEM, before the projection surface and any tile of the new Ortho.
  assert.deepEqual(order.slice(0, 4), ['raster', 'raster', 'drop', 'surface']);
  assert.equal(order.filter((k) => k === 'drop').length, 1);
});

test('SPEC 118 T038: Chạy tự động that only aligns keeps the shown Ortho', async () => {
  const { processBrowser } = await import('../apps/web/src/flycam/browser.ts');
  // Stand-in hash worker: report.json takes a SHA-256 for every file.
  globalThis.Worker = class {
    postMessage() {
      setTimeout(() => this.onmessage({ data: { sum: '0'.repeat(64) } }));
    }
    terminate() {}
  };
  const fit = { mode: 'gps', epsg: 32648 };
  // An alignment in the session (`previous`) that passed and has a map system: only the stage stops the DEM and Ortho.
  const model = {
    provider: "websfm-192",
    summary: { registered: 3, cameras: [], total: 3, unregistered: [], warnings: [], fit, ties: 1, error: 0.5, config: { mode: 'web', threads: 2, memoryMiB: 2048, side: 960, pairs: 'sequence' } },
    points: [[0, 0, 0, 1, 2, 3]],
    geo: { passed: true, fit, views: [] },
    camera: { width: 400, height: 400, cx: 200, cy: 200, focal: 400 },
    model: new File(['zip'], 'sparse.zip'),
    originalSide: 400,
  };
  let dropped = 0;
  try {
    const params = { profile: { stage: 'align', outputs: ['cloud', 'ortho', 'dsm', 'dtm'] } };
    const { run } = await processBrowser([], params, 'auto', undefined, new AbortController().signal, () => {}, model, undefined, false, undefined, () => dropped++);
    assert.deepEqual([dropped, run.report.dense, [...run.files.keys()].sort()], [0, undefined, ['cloud.ply', 'report.json', 'sparse.zip']]);
  } finally {
    delete globalThis.Worker;
  }
});

test('SPEC 118 T023: growing the voxel index preserves PLY order across page boundaries', async () => {
  const { Voxels } = await import('../apps/web/src/flycam/stereo.ts');
  const { createHash } = await import('node:crypto');
  const v = new Voxels(1, [0, 0, 0]);
  for (let i = 0; i < 140000; i++) {
    const x = i - 70000, y = i % 73, z = -(i % 23);
    v.add(x, y, z, 10, 20, 30);
    v.add(x + 0.5, y + 0.25, z + 0.125, 40, 50, 60);
  }
  assert.equal(v.size, 140000);
  const hash = createHash('sha256');
  v.forEach((...point) => hash.update(JSON.stringify(point)));
  // Reference output from cde83c8, including negative coordinates and two rehashes.
  assert.equal(hash.digest('hex'), 'af187a86e15ccfa7ecf2d401a4f17127b8fa2e864f168c7544a2c02fb1f193bf');
});

test('SPEC 123: independent alignment, CPU and memory limits, no inherited custom override', async () => {
  const { webDefaults, machine } = await import('../apps/web/src/flycam/project.ts?web');
  for (const [cpu, memory, side, threads, ram, dense] of [
    [16, 32, 3200, 14, 20, 3200],
    [32, 64, 3200, 28, 40, 3200],
    [32, 8, 3200, 20, 5, 3200],
    [8, 16, 1800, 8, 8, 3200],
    [6, 8, 1800, 4, 4, 3200],
    [2, 4, 960, 2, 2, 1800],
    [1, 2, 960, 1, 2, 640],
    [undefined, undefined, 960, 2, 2, 1800],
  ]) {
    const hints = { hardwareConcurrency: cpu, deviceMemory: memory };
    const p = webDefaults(hints);
    assert.deepEqual([p.side, p.threads, p.ram, p.quality], [side, threads, ram, { dense, dem: 1, ortho: 1 }]);
    for (const mode of ['low', 'balanced', 'high']) assert.deepEqual(machine({ ...p, mode }, hints), { threads, ram });
  }
  const manual = { mode: 'custom', threads: 12, ram: 6 };
  assert.deepEqual(machine(manual, { hardwareConcurrency: 3 }), { threads: 3, ram: 6 });
  assert.deepEqual(machine(manual, { hardwareConcurrency: 16 }), { threads: 12, ram: 6 });
});

test('FLY-124/132: lens identity, rolling drift and mask invalidation',async()=>{
  const {warp}=await import('../apps/web/src/flycam/stereo.ts');
  const {changedParts,validQuality}=await import('../apps/web/src/flycam/quality.ts');
  const lens={k1:0,k2:0,p1:0,p2:0,skew:0};
  assert.deepEqual(warp(.2,.1,lens),[.2,.1]);
  assert.deepEqual(warp(0,.5,{...lens,skew:.02}),[.01,.5]);
  assert.deepEqual(warp(.5,0,{...lens,k1:.8}),[.6,0]);
  const q={dense:8192,dem:1,ortho:1},edited={...q,edits:[{east:610847,north:5277713,index:0,radius:2}]};
  assert.ok(validQuality(edited));
  assert.deepEqual(changedParts(q,edited),['ortho:']);
  assert.deepEqual(changedParts(q,{...q,detailed:true}),['ortho:']);
  assert.ok(!validQuality({...q,edits:[{index:-1}]}));
});

test('FLY-125: fixed RTK, missing accuracy and float solution',async()=>{
  const {rtkAccuracy}=await import('../apps/web/src/flycam/photos.ts');
  const xmp=(flag,z)=>new TextEncoder().encode('drone:RtkFlag="'+flag+'" drone:RtkStdLon="0.01370" drone:RtkStdLat="0.01439" drone:RtkStdHgt="'+z+'"').buffer;
  assert.equal(rtkAccuracy(xmp(50,.02969)),.02969);
  assert.equal(rtkAccuracy(xmp(50,'')),undefined);
  assert.equal(rtkAccuracy(xmp(34,.012)),undefined);
});

test('FLY-125: constrained adjustment excludes independent checkpoints',async()=>{
  const {locate}=await import('../apps/web/src/flycam/georef.ts');
  const poses=[[0,0],[1,0],[0,1],[1,1]];
  const images=poses.map(([x,y])=>({registered:true,R:[1,0,0,0,1,0,0,0,1],t:[-x,-y,0]}));
  const camera={width:800,height:800,cx:400,cy:400,focal:500};
  const xyz=Array.from({length:12},(_,i)=>[i%4,Math.floor(i/4),10]);
  const uv=([x,y,z],[a,b])=>[400+500*(x-a)/z,400+500*(y-b)/z];
  const features=poses.map(p=>({keypoints:xyz.flatMap(q=>[...uv(q,p),0,0,0,0])}));
  const marks=[0,3,8,11].map((j,k)=>({id:'M'+j,role:k===3?'check':'control',xyz:[500000+xyz[j][0],1200000+xyz[j][1],10],
    sigma:.01,observations:poses.map((p,i)=>[i,...uv(xyz[j],p)])}));
  const points=xyz.map((q,k)=>({xyz:q,error:0,track:poses.map((_,i)=>[i,k])}));
  const solve=()=>locate(structuredClone({images,points,camera}),[0,1,2,3],poses.map(()=>({})),
    {ref:{mode:'gcp',epsg:32648,height:'ellipsoid'},marks,profile:{gcpSigma:.03}},1,1,features);
  const ok=solve();
  assert.ok(ok.passed&&ok.fit.xy<1e-6);
  marks[3].xyz[0]+=2;
  const rejected=solve();
  assert.ok(!rejected.passed&&Math.abs(rejected.fit.xy-2)<1e-6);
});

test('FLY-141: 2D cut has the minimum energy including both axes', async () => {
  const { minCut, inside } = await import('../apps/web/src/flycam/precision.ts');
  const edges = [[0,1,.67],[2,3,.28],[0,2,.32],[1,3,.82]];
  for (let t=0;t<50;t++) {
    const cost = Float64Array.from({length:4},(_,k)=>Math.sin(47*t+2*k));
    const energy = a => cost.reduce((s,u,i)=>s+u*a[i],0)+edges.reduce((s,[i,j,w])=>s+w*(a[i]!==a[j]),0);
    const optimum=Math.min(...Array.from({length:16},(_,m)=>energy(cost.map((_,i)=>(m>>i)&1))));
    assert.ok(Math.abs(energy(minCut(cost,edges))-optimum)<1e-8);
  }
  const shape=[[0,0],[4,0],[4,4],[2,2],[0,4]];
  assert.ok(inside(2,1,shape)&&!inside(2,3,shape));
  const {validQuality,changedParts,original,projectionScore}=await import('../apps/web/src/flycam/quality.ts');
  const edit={east:2,north:3,radius:2,index:1,polygon:shape};
  assert.ok(validQuality({...original,edits:[edit]}));
  assert.ok(!validQuality({...original,edits:[{...edit,polygon:[[0,0],[1,1],[2,NaN]]}]}));
  assert.ok(!changedParts(original,{...original,precision:false}).includes('dense'));
  assert.equal(projectionScore(1.01),0);
  assert.ok(projectionScore(0)>projectionScore(-.3));
});

test('FLY-136: held-out reprojections improve, two anchors remain fixed, no changes on rejection', async () => {
  const {adjust}=await import('../apps/web/src/flycam/bundle.ts');
  const {warp}=await import('../apps/web/src/flycam/stereo.ts');
  const camera={model:'SIMPLE_PINHOLE',width:1000,height:800,cx:500,cy:400,focal:810};
  const images=[-1,0,1,2].map(t=>({registered:true,R:new Float64Array([1,0,0,0,1,0,0,0,1]),t:[t,0,0]}));
  const points=Array.from({length:240},(_,k)=>({xyz:[(k%17-8)*.23,(k%13-6)*.25,7+k%5],track:images.map((_,i)=>[i,k])}));
  const inputs=images.map(({t})=>({keypoints:new Float32Array(points.flatMap(({xyz:[x,y,z]})=>{
    const [a,b]=warp(.81*(x+t[0])/z,.81*y/z,{k1:.065,k2:0,p1:0,p2:0,skew:0});
    return [500+1000*a,400+1000*b,1,0,0,1];
  }))}));
  const rec={camera,images,points};
  const signal=new AbortController().signal;
  const result=await adjust(rec,inputs,signal);
  assert.ok(result&&result.after<result.before);
  assert.deepEqual(result.trial.images.slice(0,2),images.slice(0,2));
  assert.equal(await adjust({...rec,points:points.slice(0,5)},inputs,signal),undefined);
});

test('FLY-139: steep relief preserves ground data and never reverses the synthetic oblique ray', async () => {
  const {projectionSurface}=await import('../apps/web/src/flycam/quality.ts');
  const {deformation}=await import('../apps/web/src/flycam/precision.ts');
  const w=120,grid={width:w,height:w,left:0,top:12,gsd:.1};
  const z=Float32Array.from({length:w*w},(_,i)=>i%w<60?0:8),original=z.slice();
  const box=[0,w,0,w],views=[{center:[32,6,30],dem:box}];
  const selected=new Uint16Array(w*w).fill(1);
  const count=a=>deformation(a,grid,views,selected,w,.1);
  assert.ok(count(z).folds>0);
  assert.equal(count(projectionSurface(z,w,w,.1,[box],{...grid,views,precision:true})).folds,0);
  assert.deepEqual(z,original);
});

test('FLY-151: oblique edge rays stay in range without deleting source cells', async () => {
  const {limitRays, deformation} = await import('../apps/web/src/flycam/precision.ts');
  const w = 109, grid = {width:w, height:w, gsd:.1, left:0, top:11};
  const views = [{center:[-45,5,30]}, {center:[45,4,30]}];
  const z = Float32Array.from({length:w*w}, (_,i) => .04*(i%w));
  z[0] = -9999;
  const labels = Uint16Array.from({length:37*37}, (_,i) => i%37<28 ? 1 : 2);
  const count = () => deformation(z,grid,views,labels,37,.3);
  const before = count();
  assert.ok(before.stretched>0);
  limitRays(z,grid,views,labels,37,.3);
  const after = count();
  assert.equal(after.samples,before.samples);
  assert.equal(after.stretched+after.compressed,0);
  assert.equal(z[0],-9999);
  assert.ok(z.slice(1).every(Number.isFinite));
});

test('FLY-153: joint RTK solution improves noisy poses and image residuals with no control points', async () => {
  const {optimizeRTK,applyRTK} = await import('../apps/web/src/flycam/rtk.ts');
  const camera={width:1600,height:1200,cx:800,cy:600,focal:1200};
  const poses=Array.from({length:12},(_,i)=>{
    const target=[(i%4-1.5)*4,(Math.floor(i/4)-1)*3,40+i%3];
    const center=target.map((x,j)=>x+.05*Math.sin(5*i+j));
    return {center,target,rotation:[1,0,0,0,-1,0,0,0,-1],sigma:.02};
  });
  const points=Array.from({length:168},(_,j)=>({xyz:[j%14-7,Math.floor(j/14)-6,j%5],track:poses.map((_,i)=>[i,j])}));
  const features=poses.map(({target:[a,b,c]})=>({keypoints:new Float32Array(points.flatMap(({xyz:[x,y,z]})=>
    [800+1200*(x-a)/(c-z),600-1200*(y-b)/(c-z),1,0,0,1]))}));
  const xyz=Float64Array.from(points.flatMap(p=>p.xyz));
  const run=(p,signal=new AbortController().signal)=>optimizeRTK(p,xyz,camera,points,features,signal,()=>{});
  assert.equal(await run(poses.map(p=>({...p,sigma:1}))),undefined);
  await assert.rejects(run(poses,AbortSignal.abort()),{name:'AbortError'});
  const result=await run(poses);
  assert.ok(result&&result.after<result.before*.01);
  for(const {center,target} of result.poses)assert.ok(Math.hypot(...center.map((v,k)=>v-target[k]))<.001);
  const rec={camera,images:poses.map(()=>({})),points};
  applyRTK(result,rec,features);
  assert.ok(rec.images[0].t.every(x=>x===0));
  assert.ok(rec.points.every(p=>Number.isFinite(p.error)));
});

test('FLY-152: edge support preserves missing cells, rejects single outliers and leaves DSM intact',async()=>{
  const {projectionSurface}=await import('../apps/web/src/flycam/quality.ts');
  const w=101, box=[1,w,0,w], z=new Float32Array(w*w).fill(15);
  const flight={left:0,top:10,precision:true,views:[{center:[3,6,38],dem:box}]};
  const project=support=>projectionSurface(z,w,w,.1,[box],{...flight,support});
  const stable=Array.from({length:6},(_,i)=>[5.1+.1*i,4.5,12+.01*i]);
  const baseline=project([[5.1,4.5,-50]]);
  const actual=project([...stable,[5.1,4.5,-50]]);
  assert.equal(actual[0],15);
  assert.equal(baseline[55*w+55],15);
  assert.ok(Math.abs(actual[55*w+55]-12)<.1);
  assert.ok(z.every(v=>v===15));
  z[0]=-9999;
  assert.equal(project(stable)[0],-9999);
});

test('FLY-154–158: flat and saturated colour, bounded edge detail and transient rejection',async()=>{
 const {restoreDetail,mixConfidence,exposure}=await import('../apps/web/src/flycam/radiometry.ts');
 const p=new Uint8ClampedArray(64).fill(32),c=new Uint8ClampedArray([32,32,32,255]);
 restoreDetail(p,4,4,2,2,c);
 assert.deepEqual([...c],[32,32,32,255]);
 for(let i=0;i<64;i+=4)if((i/4)%4>=2)p.fill(140,i,i+3);
 c.fill(110,0,3);restoreDetail(p,4,4,2.22,2,c);
 assert.ok(c[0]>=104&&c[0]<=116);
 const fine=new Uint8ClampedArray(64).fill(62);fine.fill(106,20,23);fine.fill(106,36,39);c.fill(84,0,3);restoreDetail(fine,4,4,2,2,c);assert.ok(c[0]>84&&c[0]<=94);
 assert.equal(mixConfidence(6,80,0),1);
 assert.equal(mixConfidence(6,0,0),0);
 assert.equal(mixConfidence(5,30,30),0);
 assert.ok(mixConfidence(5,50,30)<0.4);
 assert.equal(exposure(255,-5),255);assert.equal(exposure(0,5),0);
});

test('FLY-160: bridge short continuous gaps without extending the border or crossing a cliff',async()=>{
 const {spanGaps}=await import('../apps/web/src/flycam/blocks.ts');
 const z=Float32Array.from([-9999,10,-9999,10.2,-9999,17,-9999]);
 assert.equal(spanGaps(z,7,1,.1),1);assert.ok(Math.abs(z[2]-10.1)<.001);
 assert.deepEqual([z[0],z[4],z[6]],[-9999,-9999,-9999]);
});

test('FLY-165–166: 5000 stations, bounded spatial cores, overlap and heap pressure',async()=>{
 const {blocks,regionNeighbors}=await import('../apps/web/src/flycam/photos.ts');const {laneLimit}=await import('../apps/web/src/flycam/blocks.ts');
 const xy=Array.from({length:5000},(_,i)=>[i%100,Math.floor(i/100)]),parts=blocks(xy);
 assert.equal(new Set(parts.flatMap(p=>p.core)).size,5000);
 assert.ok(parts.every(p=>p.ids.length===p.core.length+32&&p.ids.length<=192));
 const degree=new Uint16Array(xy.length);
 regionNeighbors(xy,10,(a,b)=>{assert.notEqual(a,b);degree[a]++});
 assert.ok(degree.every(n=>n===10));
 assert.deepEqual([30,75,95].map(p=>laneLimit(28,p,100)),[28,14,1]);
});

test('FLY-162: RTK solves 260 cameras across shared block boundaries', async()=>{
 const {optimizeRTK}=await import('../apps/web/src/flycam/rtk.ts');
 const camera={width:1600,height:1200,cx:800,cy:600,focal:1200};
 const poses=Array.from({length:260},(_,i)=>{
   const target=[(i%20)*2,Math.floor(i/20)*2,32+i%3];
   return {target,center:target.map((v,j)=>v+.026*Math.cos(6*i+j)),rotation:[1,0,0,0,-1,0,0,0,-1],sigma:.02};
 });
 const features=poses.map(()=>({keypoints:[]}));
 const points=Array.from({length:1040},(_,j)=>{
   const x=(j%40)+.3,y=Math.floor(j/40)+.2,z=j%5;
   const track=[];
   poses.forEach(({target:[a,b,c]},i)=>{
    if(Math.hypot(a-x,b-y)>4.4)return;
    const f=features[i].keypoints;
    track.push([i,f.length/6]);f.push(800+1200*(x-a)/(c-z),600-1200*(y-b)/(c-z),1,0,0,1)
   });
   return {xyz:[x,y,z],track};
 });
 const xyz=Float64Array.from(points.flatMap(p=>p.xyz));
 const result=await optimizeRTK(poses,xyz,camera,points,features,new AbortController().signal,()=>{});
 assert.ok(result&&result.poses.length===260&&result.after<result.before*.1);
 assert.ok(result.xyz.every(Number.isFinite));
});

test('FLY-161: lens corrections must improve the held-out sensor tracks',async()=>{
 const {sensorLenses}=await import('../apps/web/src/flycam/rtk.ts');
 const camera={width:1000,height:800,cx:500,cy:400,focal:800};
 const state={camera,lens:{k1:0,k2:0,p1:0,p2:0,skew:0},poses:[0,1].map(()=>({center:[0,0,0],rotation:[1,0,0,0,1,0,0,0,1]})),xyz:new Float64Array(1200)};
 const features=[{keypoints:[]},{keypoints:[]}];
 const points=Array.from({length:400},(_,j)=>{
   state.xyz.set([3,2,10],3*j);
   for(const [i,f] of features.entries()){
    const k=1+(i===0?.005:j%5===0?-.004:.004)*(.24**2+.16**2);
    f.keypoints.push(500+240*k,400+160*k,1,0,0,1);
   }
   return {track:[[0,j],[1,j]]}
 });
 const result=sensorLenses(state,['A','B'],points,features);
 assert.ok(Math.abs(result[0].k1-.005)<1e-9);
 assert.equal(result[1].k1,0);
});

test('FLY-163: reject scale collapse despite a distant pose, but keep small flights',async()=>{
 const {collapsedGPS}=await import('../apps/web/src/flycam/georef.ts');
 const targets=Array.from({length:24},(_,i)=>[i*9,i%3*40]);
 const bad=targets.map(([x,y],i)=>i?[x*.02,y*.02]:[185,100]);
 assert.equal(collapsedGPS(targets,bad,87),true);
 assert.equal(collapsedGPS(targets,targets,87),false);
 assert.equal(collapsedGPS(targets,bad,3),false);
});

test('FLY-179: changes to DSM output never modify projection or observations',async()=>{
 const {recoverMeasured}=await import('../apps/web/src/flycam/blocks.ts');
 const w=17,n=w*w,i=8*w+8,raw=new Float32Array(n).fill(-9999);
 for(const k of [0,3,-3,3*w,-3*w,w+2]) raw[i+k]=42;
 const projection=raw.slice(),original=raw.slice(),output=new Float32Array(n);
 projection[i]=-9999;projection[i+3]=43;
 const prior=projection.slice();
 assert.equal(recoverMeasured(raw,projection,output,w,w,.02),1);
 assert.equal(output[i],42);
 assert.equal(output[i+3],43);
 output[i+3]=12;
 assert.deepEqual(raw,original);
 assert.deepEqual(projection,prior);
 assert.throws(()=>recoverMeasured(raw,projection,projection,w,w,.02));
});

test('FLY-180: no extrapolation, fill propagation, cliff or unsupported measurements',async()=>{
 const {recoverMeasured}=await import('../apps/web/src/flycam/blocks.ts');
 const w=17,n=w*w,i=8*w+8,raw=new Float32Array(n).fill(10),grid=raw.slice(),out=new Float32Array(n);
 grid[i]=grid[0]=-9999;
 for(const value of [-9999,NaN,24]){
   raw[i]=value;
   assert.equal(recoverMeasured(raw,grid,out,w,w,.02),0);
   assert.equal(out[i],-9999);assert.equal(out[0],-9999);
 }
 raw.fill(-9999);
 for(const k of [0,1,-1,2,-2,3,-3])raw[i+k]=10;
 assert.equal(recoverMeasured(raw,grid,out,w,w,.02),0);
});

test('FLY-185 repeated relief on both axes, single edges and gaps', async () => {
  const { calmRows } = await import('../apps/web/src/flycam/quality.ts');
  for (const vertical of [true, false]) {
    const filter = (values) => {
      const z = Float32Array.from({ length: 1024 }, (_, i) => values(i));
      const original = z.slice();
      calmRows(z, new Float32Array(z.length), vertical ? 1 : 1024, vertical ? 1024 : 1, 0.05);
      return { z, original };
    };
    for (const f of [(i) => i / 10, (i) => i < 512 ? 1 : 4, (i) => i === 500 ? -9999 : Math.abs(700-i)]) {
      const { z, original } = filter(f);
      assert.deepEqual(z, original);
    }
    const { z, original } = filter((i) => 100 + 0.15 * Math.sin(2 * Math.PI * i / 60));
    const rms = (a) => Math.sqrt(a.slice(64, 960).reduce((s, v) => s + (v - 100) ** 2, 0) / 896);
    assert.ok(rms(z) < 0.35 * rms(original));
  }
});

test('FLY-186 compensate colour per channel only with sufficient overlap', async () => {
  const { overlapOffsets } = await import('../apps/web/src/flycam/radiometry.ts');
  const layers = [-1, 0, 1].map((sign) => ({
    x: 0, y: 0, w: 64, s: new Float32Array(256).fill(1),
    uv: Uint32Array.from({ length: 256 }, (_, i) =>
      i % 10 === 0 && sign === 1 ? 0x202020 : (i % 100 + 50) * 65793 + sign * (20 + 12 * 256 + 8 * 65536)),
  }));
  const run = (n) => overlapOffsets(layers, 64, new Uint8Array(768).fill(3, 0, n * 3), new Float32Array(768));
  assert.ok(run(63).flat().every((v) => v === 0));
  const offsets = run(256);
  for (const [k, d] of [40, 24, 16].entries())
    assert.ok(Math.abs(d + offsets[2][k] - offsets[0][k]) < 1);
});
