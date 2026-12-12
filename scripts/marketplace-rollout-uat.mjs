// Disposable PostgreSQL and two synthetic tenants on a GitHub-hosted runner.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { signPackage } from './marketplace-package.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');
const dir = await mkdtemp(join(tmpdir(), 'rollout-'));
const env = {
  ...process.env, OVF_ENV: 'development', OVF_BIND_ADDR: '127.0.0.1:18122',
  OVF_ORIGIN: 'http://127.0.0.1:18122', OVF_AUTH_SECRET: randomBytes(32).toString('hex'),
  OVF_AUTO_MIGRATE: '1', OVF_MARKETPLACE_TRUST_FILE: join(dir, 'trust.json'),
  OVF_MARKETPLACE_DIR: join(dir, 'packages'),
};
await mkdir(env.OVF_MARKETPLACE_DIR);
const keys = generateKeyPairSync('rsa', { modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const capabilities = ['metadata'];
const publisher_id = 'qa_publisher';
const app_id = 'qa_rollout_notes';
await writeFile(env.OVF_MARKETPLACE_TRUST_FILE, JSON.stringify([
  { id: publisher_id, public_key_pem: keys.publicKey, capabilities },
]));
const [a, b] = [randomUUID(), randomUUID()].map(tenant => execFileSync('./target/debug/ovf-cli',
  ['mint-token', tenant, 'qa_admin', 'admin', '600'], { env, encoding: 'utf8' }).trim());
const cli = (token, ...args) => JSON.parse(execFileSync(process.execPath,
  ['scripts/marketplace-rollout.mjs', ...args], {
    env: { ...env, OVF_ADMIN_TOKEN: token }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }));
const docs = '/api/docs/' + app_id + '/Note';
async function api(token, path, data) {
  const response = await fetch(env.OVF_ORIGIN + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(data), signal: AbortSignal.timeout(5000),
  });
  assert.ok(response.ok, path + ' HTTP ' + response.status);
  return response.json();
}
async function assertActive(token, version, label) {
  const manifest = (await api(token, '/api/apps')).find(item => item.id === app_id);
  assert.equal(manifest?.version, version);
  assert.equal(manifest?.label, label);
}
let server;
async function stop() {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exit = once(server, 'exit');
    server.kill('SIGTERM');
    await exit;
  }
}
async function deploy(version, previous_digest) {
  await stop();
  const release = signPackage({
    format_version: 1, publisher_id, previous_digest, license: 'Apache-2.0', capabilities,
    app: { id: app_id, version, label: version === 2 ? 'New notes' : 'Original notes',
      doctypes: [{ name: 'Note', label: 'Note', version: 1,
        fields: [{ name: 'title', label: 'Title', field_type: 'text', required: true }] }] },
  }, keys.privateKey);
  await writeFile(join(env.OVF_MARKETPLACE_DIR, version + '.json'), JSON.stringify(release.envelope));
  server = spawn('./target/debug/ovf-server', [], { env, stdio: 'inherit' });
  for (let attempt = 0; attempt < 120 && server.exitCode === null; attempt++) {
    const ready = await fetch(env.OVF_ORIGIN + '/api/health').catch(() => null);
    if (ready?.ok) return release.digest;
    await delay(250);
  }
  throw new Error('Server did not start for version ' + version);
}
try {
  const one = await deploy(1, null);
  for (const token of [a, b]) await api(token, '/api/marketplace/install', {
    app_id, version: 1, digest: one, accept_capabilities: capabilities,
  });
  const old = await api(a, docs, { data: { title: 'Tenant A v1' } });
  const other = await api(b, docs, { data: { title: 'Tenant B v1' } });
  const two = await deploy(2, one);
  const file = join(dir, 'review.json');
  const upgrade = cli(a, 'plan', app_id);
  assert.equal(upgrade.plan.release.installed_digest, one);
  assert.equal(upgrade.plan.release.target_digest, two);
  await writeFile(file, JSON.stringify(upgrade));
  const apply = token => cli(token, 'apply', file, '--accept', 'metadata');
  assert.throws(() => apply(b), error => error.status === 1 && error.stderr.includes('HTTP 409'));
  assert.equal(apply(a).digest, two);
  assert.throws(() => apply(a), error => error.status === 1 && error.stderr.includes('HTTP 409'));
  await assertActive(a, 2, 'New notes');
  await assertActive(b, 1, 'Original notes');
  const newer = await api(a, docs, { data: { title: 'Tenant A v2' } });
  const three = await deploy(3, two);
  const recovery = cli(a, 'plan', app_id, one);
  assert.equal(recovery.plan.release.installed_digest, two);
  await writeFile(file, JSON.stringify(recovery));
  assert.equal(apply(a).digest, three);
  await assertActive(a, 3, 'Original notes');
  await assertActive(b, 1, 'Original notes');
  assert.equal(cli(b, 'plan', app_id).plan.release.installed_digest, one);
  for (const [user, note] of [[a, old], [a, newer], [b, other]]) {
    const read = await api(user, docs + '/' + note.id);
    assert.deepEqual(read.data, note.data);
    assert.equal(read.version, note.version);
  }
  console.log(JSON.stringify({ tenantA: [one, two, three], recoveredPayload: one, tenantB: one, recordsChecked: 3 }));
} finally {
  await stop();
}
