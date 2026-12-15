import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GisClient, GisError } from '../src/gis/api.ts';
import { gisFixture } from '../../../e2e/gis-fixtures.mjs';

function setup(modify = () => {}) {
  const state = gisFixture();
  const calls = [];
  const client = new GisClient(async (url, options) => {
    const { method, headers, body } = options;
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.ok(url.startsWith('/api/v1/'));
    calls.push({ url, ...options });
    const response = state.respond(url, method, headers, body && JSON.parse(body));
    modify(response, url);
    if (response.status === 204) return new Response(null, {status: 204});
    return Response.json(response.json, { status: response.status });
  });
  const row = state.layers[0].wire;
  const scope = { organizationId: row.organization_id, projectId: row.project_id };
  return { state, client, scope, calls };
}
const status = code => e => e instanceof GisError && e.status === code;

test('GIS uses the Rauthy cookie session and a fresh CSRF token to log out', async () => {
  const { client, scope, calls } = setup();
  assert.equal(client.loginUrl('/app?view=map'), '/api/v1/auth/login/rauthy?return_to=%2Fapp%3Fview%3Dmap');
  for (const invalid of ['https://other.example/', '//other.example/', '/\\other.example']) {
    assert.equal(client.loginUrl(invalid), client.loginUrl());
  }
  assert.equal((await client.session()).name, 'An Nguyễn');
  assert.equal((await client.organizations())[0].id, scope.organizationId);
  assert.equal((await client.projects(scope.organizationId))[0].id, scope.projectId);
  await client.logout();
  assert.equal(calls.at(-2).url, '/api/v1/auth/csrf');
  assert.equal(calls.at(-1).method, 'POST');
  await assert.rejects(client.session(), status(401));
});

test('catalog and feature paging retain project, layer, source and revision pins', async () => {
  const { client, scope, state, calls } = setup();
  for (let n = 0; n < 499; ++n) state.layers[0].items.push({
    ...state.layers[0].items[0], feature_id: 'p' + n,
  });
  const [layer, ref] = await client.layers(scope);
  assert.equal(layer.fields[0].id, 'name');
  assert.equal(layer.canCreate, true);
  assert.equal(ref.readable, true);
  assert.equal(ref.editable, false);
  const first = await client.features(scope, layer);
  assert.equal(first.features.length, 500);
  assert.deepEqual(first.features[0].geometry, {type: 'Point', coordinates: [108.438, 11.942]});
  const second = await client.features(scope, layer, first.next);
  assert.equal(second.features.length, 1);
  assert.equal(second.next, null);
  const params = new URL(calls.at(-1).url, 'https://example.org').searchParams;
  assert.equal(params.get('content_revision'), layer.contentRevision);
  assert.equal(params.get('schema_revision'), layer.schemaRevision);
  assert.equal(params.get('after_feature_id'), first.next);
  assert.equal(params.get('response_crs'), '4326');
  state.layers[0].wire.source.content_revision = 'e'.repeat(64);
  await assert.rejects(client.features(scope, layer, first.next), status(409));
});

test('attribute edits preserve geometry and reject incomplete records, stale writes and wrong contexts', async () => {
  const { client, scope, state, calls } = setup();
  const [layer] = await client.layers(scope);
  const [feature] = (await client.features(scope, layer)).features;
  const changed = { ...feature, properties: { name: 'Mốc đã sửa' } };
  await assert.rejects(client.save(scope, layer, { ...feature, properties: {} }, 'missing'), status(422));
  await assert.rejects(client.save({ ...scope, projectId: scope.organizationId }, layer, feature, 'other'), status(409));
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  await client.save(scope, layer, changed, 'same');
  await client.save(scope, layer, changed, 'same');
  assert.equal(state.writes.length, 1);
  const write = state.writes[0];
  assert.equal(write.base_schema_revision, layer.schemaRevision);
  assert.equal(write.base_content_revision, layer.contentRevision);
  assert.deepEqual(write.operations, [{ op_type: 'update', feature_id: 'a', properties: changed.properties }]);
  assert.equal(calls.at(-2).url, '/api/v1/auth/csrf');
  assert.ok(calls.at(-1).url.endsWith('/sources/' + layer.sourceId + '/changesets'));
  await assert.rejects(client.save(scope, layer, changed, 'stale'), status(409));
  const [updated] = await client.layers(scope);
  assert.equal((await client.features(scope, updated)).features[0].properties.name, 'Mốc đã sửa');
});

test('point creation, movement and deletion issue separate operations against the current source', async () => {
  const { client, scope, state } = setup();
  const feature = { type: 'Feature', id: 'new_point', properties: { name: 'Mốc mới' },
    geometry: { type: 'Point', coordinates: [108.44, 11.94] } };
  const layer = async () => (await client.layers(scope))[0];
  await client.add(scope, await layer(), feature, 'new');
  await client.move(scope, await layer(), { ...feature, geometry: { type: 'Point', coordinates: [108.44, 11.95] } }, 'move');
  assert.equal(state.layers[0].items.at(-1).geometry.coordinates[1], 11.95);
  assert.equal('properties' in state.writes[1].operations[0], false);
  await client.remove(scope, await layer(), feature.id, 'remove');
  assert.deepEqual(state.writes.map(w => w.operations[0].op_type), ['create', 'update', 'delete']);
  assert.equal(state.layers[0].items.length, 2);
});

test('scope, projected geometry, write action and read-only guards fail closed', async () => {
  const { client, scope, state } = setup();
  state.readOnly = true;
  const [readOnly] = await client.layers(scope);
  await assert.rejects(client.remove(scope, readOnly, 'a', 'denied'), status(403));
  state.readOnly = false;
  state.layers[0].wire.access_actions = ['read', 'attributes'];
  const [attributesOnly] = await client.layers(scope);
  assert.equal(attributesOnly.canAttributes, true);
  assert.equal(attributesOnly.canDelete, false);
  delete state.layers[0].wire.access_actions;
  state.layers[0].wire.source.stored_crs = { code: 3857 };
  const [projected] = await client.layers(scope);
  assert.equal(projected.canGeometry, false);
  assert.equal(projected.canCreate, false);
  assert.equal(projected.canAttributes, true);
  state.layers[0].wire.source.project_id = scope.organizationId;
  await assert.rejects(client.layers(scope), status(502));
  assert.equal(state.writes.length, 0);
});

test('new projects start without layers and manual layer retries reuse a scoped operation UUID', async () => {
  const { client, scope, state, calls } = setup();
  const project = await client.createProject(scope.organizationId, 'Dự án mới', 'du-an-moi');
  await assert.rejects(client.createProject(scope.organizationId, 'Dự án khác', 'du-an-moi'), status(409));
  const other = { ...scope, projectId: project.id };
  assert.deepEqual(await client.layers(other), []);
  const input = {
    name: 'Tuyến đường', geometryType: 'LineString',
    fields: [{ id: 'name', name: 'Tên', type: 'text', nullable: false }],
  };
  const operation = '68a5d963-b166-4a3c-ad7a-e8dfc4bdfbf2';
  const created = await client.createLayer(other, input, operation);
  assert.deepEqual(await client.createLayer(other, input, operation), created);
  const data = JSON.parse(calls.at(-1).body);
  assert.equal(data.geometry_family, 'LineString');
  assert.deepEqual(data.fields, [{ field_id: 'name', name: 'Tên', type: 'text', nullable: false }]);
  await assert.rejects(client.createLayer(other, {...input, name:'Đã đổi'}, operation), status(409));
  const rows = await client.layers(other);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, created.layerId);
  assert.equal(rows[0].editable, true);
  assert.equal((await client.layers(scope)).length, 2);
  state.readOnly = true;
  await assert.rejects(client.createLayer(other, input, operation), status(403));
});

test('foreign response context, invalid receipt and CSRF failure cannot be treated as success', async () => {
  for (const problem of ['scope', 'receipt', 'csrf', 'count', 'missing-id']) {
    const { client, scope, state } = setup((res, url) => {
      if (problem === 'scope' && res.json?.context) res.json.context.project_id = scope.organizationId;
      if (problem === 'receipt' && url.endsWith('/changesets')) res.json.operation_id = 'another';
      if (problem === 'count' && url.endsWith('/changesets')) res.json.operation_count = 2;
      if (problem === 'missing-id' && url.endsWith('/changesets')) delete res.json.id;
      if (problem === 'csrf' && url.endsWith('/auth/csrf')) res.json.token = 'invalid';
    });
    const [layer] = await client.layers(scope);
    if (problem === 'scope') await assert.rejects(client.features(scope, layer), status(502));
    else await assert.rejects(client.remove(scope, layer, 'a', 'request'), status(problem === 'csrf' ? 403 : 502));
    if (problem === 'csrf') assert.equal(state.writes.length, 0);
  }
});
