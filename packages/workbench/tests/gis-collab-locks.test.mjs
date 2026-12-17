import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GisClient, GisError } from '../src/gis/api.ts';
import { leaseFor, presenceNames } from '../src/gis/featureTeam.ts';

// SPEC 031 US3 against a stub of the OpenVietGis edit-lock contract: one 45 s lease per feature,
// held by one (actor, token); another actor or token gets 409 FEATURE_LOCKED.
const org = '00000000-0000-4000-8000-000000000001', project = '00000000-0000-4000-8000-000000000002';
const source = '00000000-0000-4000-8000-000000000003', rev = 'a'.repeat(64);
const people = { an: '00000000-0000-4000-8000-0000000000a1', binh: '00000000-0000-4000-8000-0000000000b1' };
const layer = { organizationId: org, projectId: project, id: '00000000-0000-4000-8000-000000000004', name: 'Điểm',
  sourceId: source, contentRevision: rev, schemaRevision: 'b'.repeat(64), readable: true, processable: true,
  editable: true, canCreate: true, canDelete: true, canGeometry: true, canAttributes: true,
  geometryType: 'Point', nativeCrs: 4326, fields: [{ id: 'name', name: 'Tên', type: 'text', nullable: true }], featureCount: 1 };
const root = '/organizations/' + org + '/projects/' + project;
function server() {
  const leases = new Map(), bodies = [];
  const client = who => new GisClient(async (url, { method = 'GET', headers = {}, body }) => {
    const path = url.replace(/^\/api\/v1/, ''), data = body ? JSON.parse(body) : null;
    if (path === '/auth/csrf') return Response.json({ token: 'csrf-' + who });
    if (method === 'POST' && headers['X-OpenVietGIS-CSRF'] !== 'csrf-' + who) return Response.json({}, { status: 403 });
    if (path === root + '/collaboration/edit-locks' && method === 'GET')
      return Response.json({ items: [...leases].map(([feature, l]) => ({ source_id: source, feature_id: feature,
        actor_id: people[l.who], actor_name: l.who === 'an' ? 'An' : 'Bình', expires_at: '2026-12-17T09:00:45Z' })) });
    if (path === root + '/collaboration/edit-locks') {
      const held = leases.get(data.feature_id);
      if (held && (held.who !== who || held.token !== data.token)) return Response.json({ code: 'FEATURE_LOCKED' }, { status: 409 });
      leases.set(data.feature_id, { who, token: data.token });
      return Response.json({});
    }
    if (path === root + '/collaboration/edit-locks/release') {
      const held = leases.get(data.feature_id);
      if (held?.who === who && held.token === data.token) leases.delete(data.feature_id);
      return Response.json({ released: true });
    }
    if (path === root + '/editing/capabilities') return Response.json({ lease_token: true });
    if (path === root + '/sources/' + source + '/changesets') {
      bodies.push(data);
      const touched = data.operations.map(op => op.feature_id);
      if (touched.some(f => leases.has(f) && (leases.get(f).who !== who || data.lease_token && leases.get(f).token !== data.lease_token)))
        return Response.json({ code: 'FEATURE_LOCKED' }, { status: 409 });
      return Response.json({ id: '00000000-0000-4000-8000-000000000009', organization_id: org, project_id: project,
        source_id: source, operation_id: data.operation_id, operation_count: data.operations.length,
        base_content_revision: data.base_content_revision, status: 'committed', resulting_content_revision: 'c'.repeat(64) });
    }
    return Response.json({}, { status: 404 });
  });
  return { client, bodies };
}
const locked = e => e instanceof GisError && e.status === 409 && e.code === 'FEATURE_LOCKED' && /Bản nháp vẫn được giữ/.test(e.message);
const change = name => [{ bits: 1, feature: { type: 'Feature', id: 'f-1', geometry: null, properties: { name } } }];

test('a second editor sees the lock, cannot lock or write the feature, and can after release', async () => {
  const { client, bodies } = server(), an = client('an'), binh = client('binh');
  const tokenA = crypto.randomUUID(), tokenB = crypto.randomUUID();
  assert.equal(await an.leaseTokens(layer), true);
  await an.lockFeature(layer, 'f-1', tokenA);
  await an.lockFeature(layer, 'f-1', tokenA); // renewal under the same token
  assert.deepEqual((await binh.editLocks(layer)).map(l => [l.feature, l.actor, l.name]), [['f-1', people.an, 'An']]);
  await assert.rejects(binh.lockFeature(layer, 'f-1', tokenB), locked);
  await assert.rejects(binh.sendDelta(layer, 'op-b1', change('Bình'), AbortSignal.timeout(5000)), locked);
  // Another device of the same account is fenced by the token.
  await assert.rejects(an.sendDelta(layer, 'op-a0', change('An'), AbortSignal.timeout(5000), crypto.randomUUID()), locked);
  await an.sendDelta(layer, 'op-a1', change('An'), AbortSignal.timeout(5000), tokenA);
  assert.equal(bodies.at(-1).lease_token, tokenA);
  await an.unlockFeature(layer, 'f-1', tokenA);
  assert.deepEqual(await binh.editLocks(layer), []);
  await binh.lockFeature(layer, 'f-1', tokenB);
  await binh.sendDelta(layer, 'op-b2', change('Bình'), AbortSignal.timeout(5000));
  assert.equal(Object.hasOwn(bodies.at(-1), 'lease_token'), false);
});

test('a sync carries the token only when this tab holds every existing feature it changes', () => {
  const t = crypto.randomUUID(), item = (id, bits = 1) => ({ bits, feature: { id } });
  assert.equal(leaseFor(t, new Set(['a', 'b']), [item('a'), item('b', 8)]), t);
  assert.equal(leaseFor(t, new Set(['a']), [item('a'), item('b', 2)]), undefined);
  assert.equal(leaseFor(t, new Set(), [item('n', 7)]), undefined);
  assert.equal(leaseFor(t, new Set(['a']), [item('a'), item('n', 7)]), t);
  assert.equal(leaseFor(undefined, new Set(['a']), [item('a')]), undefined);
});

test('presence lists other accounts once and ignores bad frames', () => {
  const users = [
    { id: 'p1', actor: people.an, name: 'An' }, { id: 'p2', actor: people.an, name: 'An' },
    { id: 'p3', actor: people.binh, name: 'Bình' }, { id: 'p4', actor: 'x', name: 'Chi' }, { id: 'p5', actor: 'y', name: 'Chi' },
  ];
  assert.deepEqual(presenceNames({ type: 'presence', self_id: 'p2', users }), ['Bình', 'Chi']);
  assert.deepEqual(presenceNames({ type: 'chat', users }), []);
  assert.deepEqual(presenceNames(null), []);
  assert.deepEqual(presenceNames({ type: 'presence', self_id: 'p1', users: [null, 3, { id: 'q', actor: 'z' }] }), []);
  const gis = new GisClient(async () => Response.json({}));
  assert.equal(gis.presenceUrl(layer, { protocol: 'https:', host: 'gis.example' }),
    'wss://gis.example/api/v1' + root + '/collaboration/presence');
  assert.equal(gis.presenceUrl(layer, { protocol: 'http:', host: '127.0.0.1:5173' }).slice(0, 5), 'ws://');
});
