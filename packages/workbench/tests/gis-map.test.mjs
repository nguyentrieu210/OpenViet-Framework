import test from 'node:test';
import assert from 'node:assert/strict';
import {
  project, unproject, readShape, editableDraft, finishDraft, fitShapes, toScreen, fromScreen,
  scaleBar, isPosition, pan, zoomAt, mapPlane, clampPitch,
} from '../src/gis/mapGeometry.ts';

const frame = { width: 820, height: 520 };
const near = (actual, expected) => actual.forEach((value, i) =>
  assert.ok(Math.abs(value - expected[i]) < 1e-7, value + ' vs ' + expected[i]));
const points = [[106.7, 10.78], [106.7031, 10.784], [106.7071, 10.779]];
const ring = [...points, points[0]];

test('GIS uses lon/lat on the wire and correct projected map coordinates', () => {
  near(project([0, 0]), [0, 0]);
  near(project([180, 0]), [20037508.342789244, 0]);
  for (const p of [...points, [-179.99, -85], [10, 82]]) near(unproject(project(p)), p);
  assert.equal(isPosition([0, 90]), false);
  assert.equal(isPosition([200, 10]), false);
  assert.equal(isPosition([Infinity, 10]), false);
  assert.equal(isPosition(['106', 10]), false);
});

test('GIS fits the coordinates, pans in screen pixels and keeps the pointer fixed on zoom', () => {
  const shape = readShape({ type: 'Polygon', coordinates: [ring] });
  const view = fitShapes([shape], frame);
  for (const p of points) {
    const screen = toScreen(p, view, frame);
    assert.ok(screen[0] > 0 && screen[0] < frame.width && screen[1] > 0 && screen[1] < frame.height);
    near(fromScreen(screen, view, frame), p);
    near(toScreen(p, pan(view, 4, -10), frame), [screen[0] + 4, screen[1] - 10]);
    near(toScreen(p, zoomAt(view, frame, screen, .25), frame), screen);
  }
  const equator = { center: project([110, 0]), resolution: 1 };
  const high = { center: project([110, 60]), resolution: 1 };
  assert.equal(scaleBar(equator).text, '50 m');
  assert.equal(scaleBar(high).text, '20 m');
  assert.ok(scaleBar(high).pixels <= 96);
  assert.ok(fitShapes([], frame).resolution > 0);
  assert.equal(fitShapes([readShape({ type: 'Point', coordinates: points[0] })], frame).resolution, 1);
});

test('GIS displays multipart features and holes, and refuses lossy editing', () => {
  const interior = [[106.702, 10.78], [106.704, 10.781], [106.703, 10.78], [106.702, 10.78]];
  for (const g of [
    { type: 'MultiPoint', coordinates: points },
    { type: 'MultiLineString', coordinates: [points, points] },
    { type: 'Polygon', coordinates: [ring, interior] },
    { type: 'MultiPolygon', coordinates: [[ring, interior], [ring]] },
    { type: 'Point', coordinates: [106, 10, 32] },
  ]) {
    assert.ok(readShape(g));
    assert.equal(editableDraft(g), null);
  }
  for (const g of [null, { type: 'Point', coordinates: [] },
    { type: 'LineString', coordinates: [points[0]] },
    { type: 'Polygon', coordinates: [points] },
    { type: 'MultiLineString', coordinates: [null, points] },
    { type: 'Point', coordinates: [100000, 200000] },
  ]) assert.equal(readShape(g), null);
});

test('GIS round-trips simple geometry, closes polygons once and rejects degenerate drafts', () => {
  for (const g of [
    { type: 'Point', coordinates: points[0] },
    { type: 'LineString', coordinates: points },
    { type: 'Polygon', coordinates: [ring] },
  ]) assert.deepEqual(finishDraft(editableDraft(g)), g);
  assert.deepEqual(finishDraft({ kind: 'Polygon', vertices: ring }).coordinates, [ring]);
  assert.equal(finishDraft({ kind: 'Point', vertices: [] }), null);
  assert.equal(finishDraft({ kind: 'LineString', vertices: [points[0], points[0]] }), null);
  assert.equal(finishDraft({ kind: 'Polygon', vertices: points.slice(0, 2) }), null);
  assert.equal(finishDraft({ kind: 'Polygon', vertices: [[104, 12], [105, 13], [106, 14]] }), null);
});

test('Pitch and rotation preserve picking, cursor zoom and ground extent',()=>{
  const view={center:project(points[0]),resolution:8};
  for(const size of [frame,{width:1510,height:480},{width:530,height:800}])
    for(const pitch of [0,15,45,60])for(const bearing of [-135,-30,0,85,179]){
      const plane=mapPlane(size,bearing,pitch);
      for(const x of [0,120,size.width])for(const y of [0,200,size.height]){
        const ground=plane.ground([x,y]);
        near(plane.screen(ground),[x,y]);
        const dx=ground[0]-size.width/2,dy=ground[1]-size.height/2;
        const a=bearing*Math.PI/180;
        assert.ok(Math.abs(dx*Math.cos(a)+dy*Math.sin(a))<=plane.frame.width/2+1e-7);
        assert.ok(Math.abs(dy*Math.cos(a)-dx*Math.sin(a))<=plane.frame.height/2+1e-7);
        assert.ok(Math.abs(ground[0]-size.width/2)<=plane.cover.width/2+1e-7);
        assert.ok(Math.abs(ground[1]-size.height/2)<=plane.cover.height/2+1e-7);
        const coordinate=fromScreen(ground,view,size);
        near(plane.screen(toScreen(coordinate,zoomAt(view,size,ground,.5),size)),[x,y]);
      }
    }
  assert.deepEqual([clampPitch(-1),clampPitch(75),clampPitch(NaN)],[0,60,0]);
});
