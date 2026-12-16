import { chromium } from '@playwright/test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

export async function checkCompute() {
  const web = createRequire(resolve('apps/web/package.json'));
  const { build } = await import(web.resolve('vite'));
  const bundle = await build({
    configFile: false,
    publicDir: false,
    worker: { format: 'es' },
    base: './',
    build: {
      write: false,
      lib: {
        entry: ['compute', 'webgpu', 'sweep'].map((k) => resolve('apps/web/src/flycam/' + k + '.ts')),
        formats: ['es'],
      },
    },
  });
  const assets = bundle[0].output;
  const browser = await chromium.launch({
    args: ['--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    const root = 'http://127.0.0.1:17164/';
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url === root)
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Compute</title>' });
      const f = assets.find((f) => root + f.fileName === url);
      return f ? route.fulfill({ contentType: 'text/javascript', body: f.code ?? f.source }) : route.abort();
    });
    await page.goto(root);
    const result = await page.evaluate(
      async (names) => {
        const get = (name) => import('/' + names.find((f) => f.startsWith(name + '.')));
        const { scalar, vector } = await get('sweep');
        const { gpuSweep } = await get('webgpu');
        const { createComputer } = await get('compute');
        const device = await gpuSweep();
        if (!device) throw Error('Missing WebGPU software adapter');
        let s = 42;
        const rand = () => (s = Math.imul(s, 1664525) + 1013904223) >>> 0;
        const equal = (a, b, k) => {
          const i = a.findIndex((x, i) => x !== b[i]);
          if (i !== -1 || a.length !== b.length) throw Error(k + ' ' + i + ' ' + a[i] + ' vs ' + b[i]);
        };
        const tile = (w, h, kind) => {
          const row = () =>
            Uint32Array.from({ length: w * (h + 4) }, () =>
              kind === 'black' ? 0 : kind === 'ties' ? 53 : rand() % 7 ? rand() : 0,
            );
          return { w, h, left: row(), right: row(), lo: 1 + (w % 3), hi: Math.min(43, w - 12) };
        };
        for (let w = 16; w < 139; w++)
          for (const h of [1, 4, 7, 20]) {
            const t = tile(w, h);
            equal(scalar(t), vector(t), 'SIMD ' + w + '×' + h);
          }
        for (const kind of ['ties', 'black', 'mixed'])
          for (const [w, h] of [
            [21, 1],
            [128, 7],
            [249, 11],
            [352, 72],
          ]) {
            const t = tile(w, h, kind),
              ref = scalar(t);
            equal(ref, vector(t), 'SIMD ' + kind);
            equal(ref, await device.run(t), 'WebGPU ' + kind);
          }
        device.close();
        const t = tile(289, 267),
          ref = scalar(t);
        const cpu = createComputer(3, 2048, false);
        equal(ref, await cpu.run(t), 'worker boundaries');
        cpu.stop();
        const gpu = createComputer(2, 2048, true);
        equal(ref, await gpu.run(t), 'GPU end strip');
        // Lose readback on the second submission. The first GPU tile must
        // be discarded and the entire strip recomputed by CPU workers.
        const original = GPUBuffer.prototype.mapAsync;
        let calls = 0;
        GPUBuffer.prototype.mapAsync = function (...args) {
          if (++calls === 2) return Promise.reject(Error('Simulated device loss'));
          return original.apply(this, args);
        };
        try {
          equal(ref, await gpu.run(t), 'CPU recovery');
        } finally {
          GPUBuffer.prototype.mapAsync = original;
          gpu.stop();
        }
        return { calls, cpu: [...cpu.used], gpu: [...gpu.used] };
      },
      assets.map((f) => f.fileName),
    );
    assert.equal(result.calls, 2);
    assert.deepEqual(result.cpu, ['WASM SIMD × 3']);
    assert.deepEqual(result.gpu, ['WebGPU', 'WASM SIMD × 2']);
    console.log(
      'PASS Flycam WebGPU SwiftShader, SIMD, parallel strips, ties, halos, 492 vector cases and interrupted GPU readback',
    );
  } finally {
    await browser.close();
  }
}
