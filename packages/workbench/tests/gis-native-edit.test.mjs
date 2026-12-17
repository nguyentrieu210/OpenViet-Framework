import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GisClient, GisError, coordinateText, typedCoordinates } from '../src/gis/api.ts';
import { gisFixture } from '../../../e2e/gis-fixtures.mjs';

const signal = new AbortController().signal;
const status = code => e => e instanceof GisError && e.status === code;
const stored = [601234.56, 1234567.89];

// The fixture serves WGS 84 pages only; single-feature reads answer here in the requested CRS.
function setup(code, reply = page => page) {
  const state = gisFixture();
  const calls = [];
  const { wire, items } = state.layers[0];
  wire.source.stored_crs = { code };
  const client = new GisClient(async (url, options) => {
    calls.push(url);
    const { pathname, searchParams } = new URL(url, 'https://example.org');
    const match = pathname.match(/\/layers\/([^/]+)\/features\/([^/]+)$/);
    if (match) {
      const crs = Number(searchParams.get('response_crs'));
      const item = items.find(i => i.feature_id === decodeURIComponent(match[2]));
      return Response.json(reply({
        context: { organization_id: wire.organization_id, project_id: wire.project_id, layer_id: wire.id,
          source_id: wire.source.id, content_revision: wire.source.content_revision,
          schema_revision: wire.source.schema_revision, geometry_included: true,
          response_crs: { authority: 'EPSG', code: crs } },
        feature: { ...item, geometry: { type: 'Point', coordinates: stored,
          coordinate_reference: { authority: 'EPSG', code: crs, coordinate_order: 'xy' } } },
      }));
    }
    const response = state.respond(url, options.method, options.headers, options.body && JSON.parse(options.body));
    if (response.status === 204) return new Response(null, { status: 204 });
    return Response.json(response.json, { status: response.status });
  });
  const scope = { organizationId: wire.organization_id, projectId: wire.project_id };
  return { state, client, scope, calls, id: items[0].feature_id };
}

test('native reads carry the stored EPSG and refuse a page in any other CRS', async () => {
  const { client, scope, calls, id } = setup(5899);
  const [layer] = await client.layers(scope);
  const feature = await client.nativeFeature(layer, id, signal);
  assert.deepEqual(feature.geometry, { type: 'Point', coordinates: stored });
  const query = new URL(calls.at(-1), 'https://example.org').searchParams;
  assert.equal(query.get('response_crs'), '5899');
  assert.equal(query.get('include_geometry'), 'true');
  assert.equal(query.get('content_revision'), layer.contentRevision);
  assert.equal(query.get('schema_revision'), layer.schemaRevision);
  for (const bad of [
    page => ({ ...page, context: { ...page.context, response_crs: { code: 4326 } } }),
    page => ({ ...page, feature: { ...page.feature, geometry: { ...page.feature.geometry, coordinate_reference: { code: 9210 } } } }),
    page => ({ ...page, feature: { ...page.feature, geometry: { type: 'Point', coordinates: stored } } }),
  ]) {
    const other = setup(5899, bad);
    const [mismatched] = await other.client.layers(other.scope);
    await assert.rejects(other.client.nativeFeature(mismatched, other.id, signal), status(502));
  }
});

test('only VN-2000 layers with edit rights open the native editor', async () => {
  for (const code of [4756, 5899, 9210, 3405]) {
    const { client, scope } = setup(code);
    assert.equal((await client.layers(scope))[0].canNative, true, String(code));
  }
  for (const code of [4326, 3857, 32648]) {
    const { client, scope, id } = setup(code);
    const [layer] = await client.layers(scope);
    assert.equal(layer.canNative, false, String(code));
    await assert.rejects(client.nativeFeature(layer, id, signal), status(403));
  }
  const { client, scope, state } = setup(5899);
  state.readOnly = true;
  assert.equal((await client.layers(scope))[0].canNative, false);
});

test('native commits keep the typed coordinates and acknowledge extended zones only', async () => {
  for (const code of [9210, 3405, 5899, 4756]) {
    const { client, scope, state, id } = setup(code);
    const [layer] = await client.layers(scope);
    const feature = await client.nativeFeature(layer, id, signal);
    const coordinates = typedCoordinates('Point', ' 601234.560\t1234567.8912 ');
    await client.nativeSave(layer, { ...feature, geometry: { type: 'Point', coordinates } }, 'native-' + code, signal);
    const write = state.writes.at(-1);
    assert.deepEqual(write.operations, [{ op_type: 'update', feature_id: id,
      geometry: { type: 'Point', coordinates: [601234.56, 1234567.8912] } }]);
    assert.equal(write.base_schema_revision, layer.schemaRevision);
    if (code === 9210 || code === 3405) assert.equal(write.acknowledge_native_crs, code);
    else assert.equal('acknowledge_native_crs' in write, false, String(code));
    await assert.rejects(client.nativeSave(layer, { ...feature, geometry: { type: 'LineString', coordinates: [stored, stored] } }, 'x', signal), status(403));
  }
});

test('typed coordinates parse strictly and round-trip the shown text', () => {
  const ring = [[600000, 1200000], [600010.5, 1200000], [600010.5, 1200010], [600000, 1200000]];
  assert.deepEqual(typedCoordinates('Polygon', coordinateText('Polygon', [ring, ring])), [ring, ring]);
  assert.deepEqual(typedCoordinates('LineString', '1 2\r\n-3.5 +4'), [[1, 2], [-3.5, 4]]);
  assert.equal(coordinateText('Point', stored), '601234.56 1234567.89');
  for (const [type, text] of [['Point', '601234,56 1234567'], ['Point', '0x10 5'], ['Point', '1 2\n3 4'],
    ['Point', '1 2 3'], ['Point', '1e3 2'], ['LineString', '1 2'], ['Polygon', '0 0\n1 0\n1 1\n0 1'], ['MultiPoint', '1 2']])
    assert.throws(() => typedCoordinates(type, text), status(422), type + ' ' + text);
});
