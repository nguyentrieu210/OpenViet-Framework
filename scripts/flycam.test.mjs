import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { photoPoints, readPhoto } from '../apps/web/src/flycam/photos.ts';

// project.ts imports siblings without an extension, as Vite resolves them.
registerHooks({
  resolve: (s, c, next) => next(/^\.\/[\w-]+$/.test(s) && c.parentURL?.endsWith('/flycam/project.ts') ? s + '.ts' : s, c),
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
