import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoPoints, readPhoto } from '../apps/web/src/flycam/photos.ts';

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
