import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const read = path => readFileSync(path, 'utf8');
const nginx = read('deploy/prod/flycam-isolation.conf');
const caddy = read('deploy/prod/Caddyfile');
const routes = [
  new RegExp(nginx.match(/~:(\S+worker-) credentialless;/)[1]),
  new RegExp(caddy.match(/@flyworker path_regexp (\S+)/)[1]),
];
assert.match(caddy, /header @flyworker Cross-Origin-Embedder-Policy credentialless/);
const root = 'apps/web/src/flycam/';
const names = new Set();
for (const name of readdirSync(root, { recursive:true }).filter(x=>/\.tsx?$/.test(x))) {
  for (const [,worker] of read(root+name).matchAll(/new URL\(['"][^'"]*?([\w]+)\.worker\.ts['"]/g)) names.add(worker);
}
assert.ok(names.has('hash') && names.has('s3'));
for (const re of routes) {
  for (const worker of names) assert.ok(re.test('/assets/'+worker+'.worker-123.js'),worker);
  assert.ok(!re.test('/assets/index-123.js'));
}
console.log('Worker URLs covered:',[...names].sort());
assert.match(read('apps/web/vite.config.ts'),/\[name\]-coep1-\[hash\]/);
