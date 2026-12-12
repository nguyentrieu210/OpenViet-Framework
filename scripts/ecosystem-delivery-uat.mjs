import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert(process.env.DATABASE_URL);
const tenant = randomUUID();
const sourceTenant = randomUUID();
const outsider = randomUUID();
const secret = () => randomBytes(32).toString('hex');
const ingressKey = secret();
const forwardKey = secret();
const authSecret = secret();
const source = 'gis-ci';
const origin = 'http://127.0.0.1:18111';
const prefix = '/api/admin/ecosystem/sources/' + source;
const sign = (key, raw) => 'sha256=' + createHmac('sha256', key).update(raw).digest('hex');
const auth = (tenant, subject, role) => 'Bearer ' + execFileSync('./target/debug/ovf-cli', [
  'mint-token', tenant, subject, role, '600',
], { encoding: 'utf8', env: { ...process.env, OVF_AUTH_SECRET: authSecret } }).trim();
const admin = auth(tenant, 'event_admin', 'admin');
const assignee = auth(tenant, 'event_assignee', 'viewer');
const colleague = auth(tenant, 'event_colleague', 'viewer');
const otherAdmin = auth(outsider, 'other_admin', 'admin');

async function call(method, path, expected, headers, data) {
  const response = await fetch(origin + path, {
    method, headers: { 'Content-Type': 'application/json', ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, expected, method + ' ' + path);
  return response.status === 204 || response.status === 202 ? null : response.json();
}
const bearer = authorization => ({ authorization });

const assignmentId = randomUUID();
const failedAssignmentId = randomUUID();
const event = (kind, resourceId, revision) => ({
  version: 1, source_tenant_id: sourceTenant, id: randomUUID(),
  resource_id: resourceId, resource_version: revision, kind, occurred_at: new Date().toISOString(),
});
const completed = event('survey_completed', assignmentId, 2);
const assigned = event('survey_assigned', assignmentId, 1);
const conflict = event('survey_completed', failedAssignmentId, 1);
const invalidAck = event('survey_completed', randomUUID(), 1);
const attempts = new Map();
const sinkErrors = [];
let repaired = false;
const sink = createServer(async (request, response) => {
  try {
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/api/erp/integrations/survey-events');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const timestamp = String(request.headers['x-ovf-timestamp']);
    assert.match(timestamp, /^\d+$/);
    assert(Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) < 300);
    const expected = Buffer.from(sign(forwardKey, Buffer.concat([Buffer.from(timestamp + '.'), body])));
    const actual = Buffer.from(String(request.headers['x-ovf-signature']));
    assert(actual.length === expected.length && timingSafeEqual(actual, expected));
    const received = JSON.parse(body);
    assert.equal(request.headers['x-ovf-delivery'], received.id);
    assert.deepEqual({ ...received, occurred_at: new Date(received.occurred_at).toISOString() }, [completed, conflict, invalidAck].find(item => item.id === received.id));
    const count = (attempts.get(received.id) || 0) + 1;
    attempts.set(received.id, count);
    if (received.id === conflict.id && !repaired) return response.writeHead(409).end();
    if (received.id === invalidAck.id) {
      return response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ event_id: randomUUID() }));
    }
    if (received.id === completed.id && count === 1) return response.writeHead(503).end();
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ event_id: received.id }));
  } catch (error) {
    sinkErrors.push(error.message);
    response.writeHead(400).end();
  }
});
sink.listen(0, '127.0.0.1');
await once(sink, 'listening');

const stage = {
  ...process.env,
  OVF_ENV: 'development',
  OVF_AUTH_SECRET: authSecret,
  OVF_AUTO_MIGRATE: '1',
  OVF_BIND_ADDR: '127.0.0.1:18111',
  OVF_ECOSYSTEM_SOURCES: JSON.stringify([{
    id: source, tenant_id: tenant, source: 'gis', source_tenant_id: sourceTenant, signing_secret: ingressKey,
  }]),
  OVF_ECOSYSTEM_FORWARDING: JSON.stringify([{
    source_binding_id: source,
    endpoint: 'http://127.0.0.1:' + sink.address().port + '/api/erp/integrations/survey-events',
    signing_secret: forwardKey,
  }]),
};
let framework;
async function until(description, predicate, timeout = 25_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) return result;
    await delay(200);
  }
  throw new Error(description + ' did not complete');
}

async function start(worker) {
  framework = spawn('./target/debug/ovf-server', [], {
    env: { ...stage, OVF_OUTBOX_WORKER: worker ? '1' : '0' },
    stdio: 'inherit',
  });
  await until('Framework PostgreSQL startup', async () => {
    if (framework.exitCode !== null) throw new Error('Framework process exited at startup');
    try {
      const response = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(1000) });
      return response.ok && (await response.json()).storage_backend === 'postgres';
    } catch {
      return false;
    }
  });
}
async function stop() {
  if (!framework || framework.exitCode !== null) return;
  const exited = once(framework, 'exit');
  framework.kill('SIGTERM');
  const guard = setTimeout(() => framework.kill('SIGKILL'), 8000);
  try {
    await exited;
  } finally {
    clearTimeout(guard);
  }
}

const intake = (data, expected) => call('POST', '/api/ecosystem/sources/' + source + '/events',
  expected, { 'x-ovf-signature': sign(ingressKey, Buffer.from(JSON.stringify(data))) }, data);
const readDeliveries = () => call('GET', prefix + '/deliveries', 200, bearer(admin));
const deliveryIn = (id, status) => until('Delivery ' + status, async () =>
  (await readDeliveries()).find(item => item.event_id === id && item.status === status));
const inbox = token => call('GET', '/api/work/ecosystem', 200, bearer(token));
const timeline = '/api/work/ecosystem/' + source + '/' + assignmentId + '/timeline';
const link = prefix + '/workspace/' + assignmentId;

try {
  await start(false);
  await call('PUT', '/api/admin/users', 200, bearer(admin), {
    user_id: 'event_assignee', display_name: 'Survey assignee', roles: ['viewer'], status: 'active', user_type: 'system',
  });
  assert.equal((await call('PUT', link, 200, bearer(admin), {
    assignee_user_id: 'event_assignee', expected_revision: null,
  })).revision, 1);
  await call('PUT', link, 409, bearer(admin), { assignee_user_id: null, expected_revision: null });
  await call('PUT', link, 403, bearer(assignee), { assignee_user_id: null, expected_revision: 1 });

  await intake(completed, 201);
  await intake(completed, 200);
  await intake({ ...completed, id: randomUUID() }, 409);
  await intake(assigned, 201);
  assert.equal((await readDeliveries()).length, 1);
  assert.equal((await readDeliveries())[0].status, 'pending');
  assert.equal(attempts.size, 0);
  await stop();

  await start(true);
  const accepted = await deliveryIn(completed.id, 'delivered');
  assert.equal(accepted.attempts, 2);
  assert.equal(accepted.http_status, 200);
  assert.equal(attempts.get(completed.id), 2);
  await intake(completed, 200);

  const tasks = await inbox(assignee);
  assert.deepEqual(tasks.map(task => task.event.id), [completed.id]);
  const events = await call('GET', timeline, 200, bearer(assignee));
  assert.deepEqual(events.map(item => item.event.id), [completed.id, assigned.id]);
  assert.deepEqual(await inbox(colleague), []);
  assert.deepEqual(await inbox(otherAdmin), []);
  await call('GET', timeline, 404, bearer(colleague));
  await call('GET', timeline, 404, bearer(otherAdmin));
  await call('GET', prefix + '/deliveries', 403, bearer(assignee));
  await call('GET', prefix + '/deliveries', 404, bearer(otherAdmin));

  await intake(conflict, 201);
  const failed = await deliveryIn(conflict.id, 'failed');
  assert.equal(failed.http_status, 409);
  assert.equal(failed.attempts, 1);
  repaired = true;
  await call('POST', prefix + '/deliveries/' + conflict.id + '/retry', 202, bearer(admin));
  await deliveryIn(conflict.id, 'delivered');
  assert.equal(attempts.get(conflict.id), 2);
  await intake(invalidAck, 201);
  const unconfirmed = await deliveryIn(invalidAck.id, 'failed');
  assert.equal(unconfirmed.http_status, 200);
  assert.equal(unconfirmed.error_code, 'receiver_ack_invalid');

  await call('PUT', link, 200, bearer(admin), { assignee_user_id: null, expected_revision: 1 });
  assert.deepEqual(await inbox(assignee), []);
  await call('GET', timeline, 404, bearer(assignee));
  assert.deepEqual(sinkErrors, []);
  assert.equal(attempts.get(completed.id), 2);
  console.log('PostgreSQL receipt/relay survived restart; signed delivery retried once, recorded terminal error and recovered on authorized retry.');
  console.log('Workspace exposed latest and immutable timeline only to the active assigned user, with tenant denial and revocation.');
} finally {
  await stop();
  sink.closeAllConnections();
  await new Promise(resolve => sink.close(resolve));
}
