// Kernel micro-benchmarks for the Flycam web pipeline (e2e/flycam-bench/micro.ts):
// plane sweep JS / SIMD / workers / WebGPU, CPU vs WebGPU matching, image decode
// paths, SHA-256, IndexedDB durability. Median of 3 per case.
//
//   withchrome node e2e/flycam.micro.mjs --photo some-4000x3000.jpg [--only sweep,matching] [--tmp DIR]
import { chromium } from '@playwright/test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { loadavg, tmpdir } from 'node:os';
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({
  options: {
    photo: { type: 'string' },
    only: { type: 'string' },
    tmp: { type: 'string', default: tmpdir() },
    out: { type: 'string' },
  },
});
const dist = resolve(o.tmp, 'flycam-micro-dist');
const web = createRequire(resolve('apps/web/package.json'));
const { build } = await import(web.resolve('vite'));
await build({
  configFile: false,
  root: resolve('e2e/flycam-bench'),
  base: './',
  publicDir: false,
  logLevel: 'warn',
  worker: { format: 'es' },
  build: { outDir: dist, emptyOutDir: true, rollupOptions: { input: resolve('e2e/flycam-bench/micro.html') } },
});
const types = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };
const server = createServer((req, res) => {
  try {
    const path = new URL(req.url, 'http://x').pathname;
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' });
    res.end(readFileSync(join(dist, path)));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port + '/micro.html';
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const out = [];
try {
  for (const [label, args, gpu] of [
    ['cpu', ['--disable-gpu'], false],
    ['swiftshader', ['--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], true],
  ]) {
    const only = gpu ? 'sweep,matching' : o.only;
    if (gpu && o.only && !/sweep|matching/.test(o.only)) continue;
    // A persistent profile: IndexedDB in an incognito context lives in memory.
    const udd = mkdtempSync(join(o.tmp, 'flycam-micro-udd-'));
    const browser = await chromium.launchPersistentContext(udd, { headless: true, args });
    try {
      const page = browser.pages()[0] ?? (await browser.newPage());
      page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text().slice(0, 200)));
      await page.goto(url);
      await page.waitForSelector('body[data-ready]');
      if (o.photo) await page.locator('input').setInputFiles(resolve(o.photo));
      const load = loadavg()[0];
      const r = await page.evaluate((x) => window.micro(x), { gpu, only: only ?? (o.photo ? undefined : 'sweep,matching,hashing,idb') });
      console.log(`\n[${label}] WebGPU adapter: ${r.gpu}, load ${load.toFixed(1)} -> ${loadavg()[0].toFixed(1)}`);
      for (const row of r.rows) {
        console.log(row.case.padEnd(52), (row.ms.length ? median(row.ms).toFixed(0) + ' ms' : '-').padStart(10), ' runs', row.ms.map((x) => x.toFixed(0)).join('/'), row.note ?? '');
        out.push({ browser: label, load, ...row, median: row.ms.length ? median(row.ms) : null });
      }
    } finally {
      await browser.close();
      rmSync(udd, { recursive: true, force: true });
    }
  }
} finally {
  server.close();
}
if (o.out) writeFileSync(o.out, JSON.stringify(out, null, 1));
