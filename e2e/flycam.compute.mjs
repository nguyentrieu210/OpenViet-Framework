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
        entry: ['compute', 'webgpu', 'workstation', 'atlas', 'sweep', 'matcher.worker', 'stereo', 'project'].map((k) => resolve('apps/web/src/flycam/' + k + '.ts')),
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
        const {canopy}=await get('workstation');
        for(const classes of [true,false]){
          const a=new Float32Array(1048583).fill(5),b=new Float32Array(a.length).fill(4);
          a.set([-9999,3,4.25,4.5,6]);b[1048582]=-9999;
          const cpu=await canopy(a,b,classes,false),gpu=await canopy(a,b,classes,true);
          if(gpu.engine!=='WebGPU'||cpu.values.some((v,i)=>v!==gpu.values[i]))throw Error('CHM readback');
        }
        const device = await gpuSweep();
        if (!device) throw Error('Missing WebGPU software adapter');
        let s = 42;
        const rand = () => (s = Math.imul(s, 1664525) + 1013904223) >>> 0;
        const equal = (a, b, k) => {
          const i = a.findIndex((x, i) => x !== b[i]);
          if (i !== -1 || a.length !== b.length) throw Error(k + ' ' + i + ' ' + a[i] + ' vs ' + b[i]);
        };
        const {atlasEngine,sampleAtlas,bandCache}=await get('atlas');
        const engine=await atlasEngine(true);
        const pixels=Uint32Array.from({length:32*32},()=>rand());
        const uv=Uint32Array.from({length:777},()=>((rand()%31*32+rand()%31)<<8)|(rand()&255));
        equal(await engine.sample(pixels,uv,32),sampleAtlas(pixels,uv,32),'atlas');
        if(engine.stats().gpuViews!==1)throw Error('GPU atlas did not run');
        engine.close();
        const cache=await bandCache(4096);
        if(!cache)throw Error('OPFS');
        try {
          const bytes=new Uint8ClampedArray(pixels.buffer);
          const file=await cache.put(0,bytes);
          if(!cache.bytes())throw Error('OPFS did not spill');
          equal(new Uint8Array(await file.arrayBuffer()),bytes,'OPFS band');
        }finally{await cache.close()}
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
        // SPEC 116 FR-1165: rectify() in WASM (resampling, SIMD Census) equals the JavaScript one,
        // across strips, odd widths, black borders, flat and stepped patches.
        const { rectify } = await get('stereo');
        const { rectifyVector } = await get('sweep');
        let rectified = 0;
        for (const [W, H, w, h] of [[5, 5, 5, 5], [37, 29, 37, 29], [64, 48, 48, 64], [181, 97, 181, 97], [257, 300, 257, 300], [1800, 120, 1800, 120]])
          for (const kind of ['noise', 'flat', 'steps']) {
            const data = Uint8ClampedArray.from({ length: 4 * W * H }, (_, i) =>
              i % 4 === 3 ? 255 : kind === 'noise' ? rand() & 255 : kind === 'flat' ? 120 : 100 + 5 * ((((i >> 2) % W) >> 2) % 3),
            );
            const cam = { width: W, height: H, focal: 0.9 * W, cx: W / 2 + 0.3, cy: H / 2 - 0.2 };
            const v = { r: [0.9995, -0.03, 0.01, 0.03, 0.9995, -0.02, -0.01, 0.02, 1] };
            for (const axes of [[[1, 0.004, 0], [-0.004, 1, 0.003], [0, -0.003, 1]], [[0.6, 0.8, 0], [-0.8, 0.6, 0.01], [0, -0.01, 1]]]) {
              const js = rectify(data, v, cam, axes, w, h),
                simd = rectify(data, v, cam, axes, w, h, { rectify: rectifyVector });
              equal(js.packed, simd.packed, 'rectify Census ' + kind + ' ' + W + '×' + H);
              equal(js.color, simd.color, 'rectify colour ' + kind + ' ' + W + '×' + H);
              rectified++;
            }
          }
        // SPEC 116 FR-1165: voxel fusion keeps one mean point per cell, also after the table grows.
        const { Voxels } = await get('stereo');
        const fused = new Voxels(0.5, [100, 200, 10]);
        fused.add(100.1, 200.1, 10.1, 10, 20, 30);
        fused.add(100.3, 200.3, 10.3, 31, 40, 50);
        fused.add(99.9, 200.1, 10.1, 255, 0, 0);
        for (let i = 0; i < 200000; i++) fused.add(300 + (i % 400), 200 + Math.floor(i / 400), 10, 1, 2, 3);
        for (let i = 0; i < 200000; i++) fused.add(300.2 + (i % 400), 200.2 + Math.floor(i / 400), 10.2, 3, 4, 5);
        const voxels = [];
        fused.forEach((x, y, z, r, g, b) => voxels.push([x, y, z, r, g, b]));
        const near = (p, q) => p.every((v, i) => Math.abs(v - q[i]) < 1e-4);
        if (fused.size !== 200002 || voxels.length !== 200002) throw Error('voxel count ' + fused.size);
        if (!voxels.some((p) => near(p, [100.2, 200.2, 10.2, 21, 30, 40]))) throw Error('voxel mean');
        if (!voxels.some((p) => near(p, [99.9, 200.1, 10.1, 255, 0, 0]))) throw Error('voxel neighbour');
        if (!voxels.some((p) => near(p, [300.1, 200.1, 10.1, 2, 3, 4]))) throw Error('voxel after growth');
        // SPEC 123: the automatic pool follows CPU and RAM. Custom also respects the CPU limit.
        const { machine } = await get('project');
        const as = (cores, memory) => {
          Object.defineProperty(navigator, 'hardwareConcurrency', { value: cores, configurable: true });
          Object.defineProperty(navigator, 'deviceMemory', { value: memory, configurable: true });
        };
        const budgets = [];
        for (const [cores, memory] of [
          [8, 16],
          [16, 8],
          [16, 32],
          [2, 4],
        ]) {
          as(cores, memory);
          budgets.push(machine({ mode: 'balanced' }));
        }
        budgets.push(machine({ mode: 'custom', threads: 3, ram: 5 }));
        if (JSON.stringify(budgets) !== JSON.stringify([
          { threads: 8, ram: 8 },
          { threads: 14, ram: 5 },
          { threads: 14, ram: 20 },
          { threads: 2, ram: 2 },
          { threads: 2, ram: 5 },
        ]))
          throw Error('machine ' + JSON.stringify(budgets));
        // SPEC 116 FR-1165: the SIMD matcher equals the JavaScript one bit for bit,
        // including duplicate rows (index ties), zero rows and odd sizes.
        const matcher = await get('matcher.worker');
        if (!matcher.simd()) throw Error('Missing WASM SIMD matcher');
        // Unit-length rows scaled to 512 like COLMAP's uint8 SIFT descriptors.
        const rows = (n, kind) => {
          const out = new Uint8Array(128 * n);
          for (let r = 0; r < n && kind !== 'zero'; r++) {
            const v = Array.from({ length: 128 }, (_, i) => (kind === 'ties' ? (r % 3) * 9 + (i % 7) : rand() % 64));
            const norm = Math.hypot(...v) || 1;
            v.forEach((x, i) => (out[128 * r + i] = Math.min(255, Math.round((512 * x) / norm))));
          }
          return out;
        };
        let matched = 0;
        for (const [n, m] of [[1, 1], [3, 5], [17, 16], [64, 63], [301, 257]])
          for (const kind of ['random', 'ties', 'zero', 'copies']) {
            const x = rows(n, kind),
              y = kind === 'copies' ? x.map((v) => Math.max(0, v - (rand() % 3))) : rows(m, kind);
            const a = matcher.scalar(x, y),
              b = matcher.vector(x, y);
            for (const d of [0, 1])
              for (const f of ['best', 'second', 'index']) equal(a[d][f], b[d][f], 'matcher ' + kind + ' ' + f);
            const p = matcher.mutual(a),
              q = matcher.mutual(b);
            equal(p.ia, q.ia, 'matcher ia');
            equal(p.ib, q.ib, 'matcher ib');
            matched += p.ia.length;
          }
        if (!matched) throw Error('Matcher cases never pass the ratio test');
        const t = tile(289, 267),
          ref = scalar(t);
        const large=tile(129,395),many=createComputer(12,4096,false);
        equal(scalar(large),await many.run(large),'12 SIMD lanes');
        if(!many.used.has('WASM SIMD × 12'))throw Error('Worker ceiling');
        many.stop();
        const cpu = createComputer(3, 2048, false);
        equal(ref, await cpu.run(t), 'worker boundaries');
        cpu.stop();
        // One lane sweeps in this thread, in slices with halo rows.
        const one = createComputer(1, 2048, false);
        equal(ref, await one.run(t), 'one lane slices');
        one.stop();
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
        return { calls, cpu: [...cpu.used], one: [...one.used], gpu: [...gpu.used], matched, rectified };
      },
      assets.map((f) => f.fileName),
    );
    assert.equal(result.calls, 2);
    assert.deepEqual(result.cpu, ['WASM SIMD × 3']);
    assert.deepEqual(result.one, ['WASM SIMD']);
    assert.deepEqual(result.gpu, ['WebGPU', 'WASM SIMD × 2']);
    console.log(
      'PASS Flycam WebGPU SwiftShader CHM/classes 1048583 cells, 12 workers, SIMD, parallel strips, ties, halos, 492 vector cases and interrupted GPU readback',
    );
    console.log('PASS Flycam SIMD matcher equals JavaScript in 20 cases,', result.matched, 'mutual matches');
    console.log('PASS Flycam WASM rectification equals JavaScript in', result.rectified, 'cases');
  } finally {
    await browser.close();
  }
}
