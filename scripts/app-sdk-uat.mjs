// Run generate in a fresh SDK workspace, then verify against the server loading its modules.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyPackage } from './marketplace-package.mjs';

const [cli, workspace, origin] = process.argv.slice(2);
assert(cli && workspace, 'expected CLI and workspace paths');
const modules = join(workspace, 'modules');
const sources = join(workspace, 'independent projects');
const inventory = join(sources, 'inventory');
const orders = join(sources, 'orders');
const deps = ['--modules-dir', modules];

function command(args, expectedError) {
  const result = spawnSync(cli, args, { encoding: 'utf8', timeout: 30_000 });
  assert.ifError(result.error);
  if (expectedError) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, expectedError);
  } else {
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
}
const app = (...args) => JSON.parse(command(['app', ...args]));
const reject = (pattern, ...args) => command(['app', ...args], pattern);
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const write = (path, value) => writeFile(path, JSON.stringify(value));

async function generate() {
  const create = ['new', 'inventory', '--dir', sources, '--label', 'Kho', '--doctype', 'Product'];
  reject(/identity/, 'new', '../escape', '--dir', sources);
  reject(/reserved/, 'new', 'custom', '--dir', sources);
  assert.equal(app(...create).app_id, 'inventory');
  reject(/exists/i, ...create);
  reject(/DocType/, 'add-doctype', inventory, '../escape');
  assert.equal(app('test', inventory).tests, 2);
  const extra = join(inventory, 'tests', 'extra.json');
  await write(extra, [{ doctype: 'Product', data: {} }]);
  reject(/extra.json case 1/, 'test', inventory);
  await unlink(extra);
  app('build', inventory, ...deps);
  reject(/duplicate application/, 'build', inventory, ...deps);
  assert.deepEqual(await readdir(join(modules, 'inventory')), ['app.json']);

  app('new', 'orders', '--dir', sources, '--doctype', 'Order');
  app('add-doctype', orders, 'Line', '--label', 'Dòng hàng', '--child');
  reject(/exists/i, 'add-doctype', orders, 'Line');
  const orderPath = join(orders, 'doctypes', 'Order.json');
  const order = await read(orderPath);
  order.fields.push(
    { name: 'product', label: 'Sản phẩm', field_type: 'link', target_doctype: 'inventory.Product' },
    { name: 'lines', label: 'Chi tiết', field_type: 'table', child_doctype: 'Line' },
  );
  await write(orderPath, order);
  reject(/undeclared dependency/, 'lint', orders, ...deps);
  const manifest = join(orders, 'ovf.json');
  await write(manifest, { ...await read(manifest), dependencies: ['inventory'] });
  reject(/missing or cyclic/, 'lint', orders);
  await write(join(orders, 'tests', 'rows.json'), [
    { doctype: 'Order', data: { title: 'A', lines: [{ title: 'B' }] } },
    { doctype: 'Order', data: { title: 'A', lines: [{}] }, error: { field: 'lines[0].title', code: 'required' } },
  ]);
  assert.equal(app('test', orders, ...deps).tests, 4);
  assert.equal(app('lint', orders, ...deps).doctypes, 2);
  app('build', orders, ...deps);
  const built = await read(join(modules, 'orders', 'app.json'));
  assert.deepEqual(built.doctypes.map(doc => doc.name), ['Line', 'Order']);
  assert.equal(built.doctypes[0].is_child, true);
  const second = join(workspace, 'other');
  for (const project of [inventory, orders]) app('build', project, '--modules-dir', second);
  assert.deepEqual(await read(join(second, 'orders', 'app.json')), built);

  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = join(workspace, 'private.pem');
  const catalog = join(workspace, 'catalog');
  await mkdir(catalog);
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const trust = join(workspace, 'trust.json');
  await write(trust, [{ id: 'qa', public_key_pem: publicPem, capabilities: ['metadata'] }]);
  const out = join(catalog, 'inventory.ovpkg.json');
  await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  try {
    const args = ['package', inventory, '--publisher', 'qa', '--license', 'MIT', '--key', key, '--out', out];
    const signed = app(...args);
    reject(/exists/i, ...args);
    const checked = verifyPackage(await read(out), publicPem, 'qa');
    assert.equal(checked.digest, signed.payload_sha256);
    assert.deepEqual(checked.payload.app, await read(join(modules, 'inventory', 'app.json')));
  } finally {
    await unlink(key);
  }
  const server = join(dirname(cli), process.platform === 'win32' ? 'ovf-server.exe' : 'ovf-server');
  const preflight = spawnSync(server, ['--check-marketplace'], {
    encoding: 'utf8', timeout: 30_000, env: {
      ...process.env, OVF_MODULES_DIR: join(workspace, 'empty'),
      OVF_MARKETPLACE_DIR: catalog, OVF_MARKETPLACE_TRUST_FILE: trust,
    },
  });
  assert.ifError(preflight.error);
  assert.equal(preflight.status, 0, preflight.stderr);
  assert.match(preflight.stdout, /inventory/);
  console.log('PASS: independent apps, linked schemas, fixtures, deterministic builds and signed package preflight');
}

async function verifyDev() {
  const temp = join(workspace, 'dev-temp');
  await mkdir(temp);
  const devOrigin = 'http://127.0.0.1:18191';
  const child = spawn(cli, ['app', 'dev', orders, '--modules-dir', join(workspace, 'dev-deps'), '--port', '18191'], {
    stdio: 'inherit',
    env: { ...process.env, TMPDIR: temp, DATABASE_URL: 'invalid', OVF_SDK_SECRET: process.env.OVF_AUTH_SECRET },
  });
  const exited = once(child, 'exit');
  try {
    for (let i = 0; i < 80; i++) {
      assert.equal(child.exitCode, null, 'dev server exited early');
      const response = await fetch(devOrigin + '/api/health').catch(() => null);
      if (response?.ok) {
        assert.equal((await response.json()).storage_backend, 'memory');
        break;
      }
      await delay(150);
    }
    await verify(devOrigin);
  } finally {
    child.kill('SIGINT');
    const [code] = await exited;
    assert.equal(code, 0);
  }
  assert.deepEqual(await readdir(temp), []);
  console.log('PASS: isolated dev server and temporary module cleanup');
}

async function verify(origin) {
  const tenant = randomUUID();
  const token = id => command(['mint-token', id, 'sdk-test', 'admin', '600']);
  const admin = token(tenant);
  const inventoryClient = await import(pathToFileURL(join(inventory, 'client.mjs')));
  const ordersClient = await import(pathToFileURL(join(orders, 'client.mjs')));
  const products = inventoryClient.connect(origin, admin)('Product');
  const documents = ordersClient.connect(origin, admin)('Order');
  const key = randomUUID();
  const product = await products.create({ title: 'A' }, key);
  assert.equal((await products.create({ title: 'A' }, key)).id, product.id);
  const data = { title: 'B', product: product.id, lines: [{ title: 'C' }] };
  await assert.rejects(documents.create({ ...data, product: randomUUID() }), { status: 422 });
  const order = await documents.create(data);
  assert.equal((await documents.get(order.id)).data.product, product.id);
  assert.equal((await documents.list()).total, 1);
  const next = await documents.update(order.id, order.version, { ...data, title: 'D' });
  assert.equal(next.data.title, 'D');
  await assert.rejects(documents.update(order.id, order.version, data), { status: 409 });
  const outsider = ordersClient.connect(origin, token(randomUUID()))('Order');
  await assert.rejects(outsider.get(order.id), { status: 404 });
  console.log('PASS: generated app clients, cross-app links, idempotency, stale writes and tenant isolation');
}

if (origin) await verify(origin);
else {
  await generate();
  if (process.platform === 'linux') {
    app('build', inventory, '--modules-dir', join(workspace, 'dev-deps'));
    process.env.OVF_AUTH_SECRET = randomUUID();
    await verifyDev();
  }
}
