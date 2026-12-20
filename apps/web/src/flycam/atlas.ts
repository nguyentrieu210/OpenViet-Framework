// Fixed point projection on the thumbnail grid. Identical integer arithmetic on both backends.
export function sampleAtlas(p: Uint32Array, uv: Uint32Array, w: number) {
  const out = new Uint32Array(uv.length);
  for (let i = 0; i < uv.length; i++) {
    const key = uv[i],
      j = key >>> 8,
      a = p[j],
      b = p[j + 1],
      c = p[j + w],
      d = p[j + w + 1],
      x = key & 15,
      y = (key >>> 4) & 15;
    let v = 0,
      g = 0;
    for (let k = 0; k < 24; k += 8) {
      const l = (a >>> k) & 255,
        r = (b >>> k) & 255,
        t = (c >>> k) & 255,
        u = (d >>> k) & 255;
      v |= (((l * (16 - x) + r * x) * (16 - y) + (t * (16 - x) + u * x) * y + 128) >>> 8) << k;
      g += Math.abs(l - r) + Math.abs(l - t);
    }
    out[i] = v | (Math.min(255, Math.floor(g / 3)) << 24);
  }
  return out;
}
export async function atlasEngine(gpu: boolean) {
  let device: GPUDevice | undefined,
    pipeline: GPUComputePipeline | undefined,
    peak = 0,
    used = 0;
  const close = () => {
    device?.destroy();
    device = undefined;
  };
  if (gpu)
    try {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        const d = (device = await adapter.requestDevice());
        const code = `
 @group(0) @binding(0) var<storage,read> pixels:array<u32>;
 @group(0) @binding(1) var<storage,read> coord:array<u32>;
 @group(0) @binding(2) var<storage,read_write> result:array<u32>;
 @compute @workgroup_size(128) fn main(@builtin(global_invocation_id) id:vec3<u32>){
 let i=id.x;if(i>=arrayLength(&result)){return;}
 let key=coord[i];let j=key>>8u;let w=coord[arrayLength(&result)];
 let x=key&15u;let y=(key>>4u)&15u;var v=0u;var g=0u;
 for(var k=0u;k<24u;k+=8u){
 let a=(pixels[j]>>k)&255u;let b=(pixels[j+1u]>>k)&255u;
 let c=(pixels[j+w]>>k)&255u;let d=(pixels[j+w+1u]>>k)&255u;
 v|=((((a*(16u-x)+b*x)*(16u-y)+(c*(16u-x)+d*x)*y+128u)>>8u)<<k);
 g+=max(a,b)-min(a,b)+max(a,c)-min(a,c);
 }
 result[i]=v|(min(255u,g/3u)<<24u);
 }`;
        pipeline = await d.createComputePipelineAsync({
          layout: 'auto',
          compute: { module: d.createShaderModule({ code }), entryPoint: 'main' },
        });
      }
    } catch {
      close();
    }
  return {
    close,
    stats: () => ({ gpuViews: used, bufferBytes: peak }),
    async sample(p: Uint32Array, uv: Uint32Array, w: number) {
      if (device && pipeline && uv.length && uv.length <= 1048576)
        try {
          const d = device;
          const keys = new Uint32Array(uv.length + 1);
          keys.set(uv);
          keys[uv.length] = w;
          const size = uv.byteLength,
            n = uv.length;
          peak = Math.max(peak, size * 2 + keys.byteLength + p.byteLength);
          const u = (globalThis as typeof globalThis & { GPUBufferUsage: Record<string, number> }).GPUBufferUsage;
          d.pushErrorScope('validation');
          d.pushErrorScope('out-of-memory');
          const inputs = [p, keys].map((data) => {
            const q = d.createBuffer({ size: data.byteLength, usage: u.STORAGE, mappedAtCreation: true });
            new Uint32Array(q.getMappedRange()).set(data);
            q.unmap();
            return q;
          });
          const output = d.createBuffer({ size, usage: u.STORAGE | u.COPY_SRC });
          const read = d.createBuffer({ size, usage: u.MAP_READ | u.COPY_DST });
          const encoder = d.createCommandEncoder(),
            pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(
            0,
            d.createBindGroup({
              layout: pipeline.getBindGroupLayout(0),
              entries: [...inputs, output].map((buffer, binding) => ({ binding, resource: { buffer } })),
            }),
          );
          pass.dispatchWorkgroups(Math.ceil(n / 128));
          pass.end();
          encoder.copyBufferToBuffer(output, 0, read, 0, size);
          d.queue.submit([encoder.finish()]);
          await read.mapAsync((globalThis as typeof globalThis & { GPUMapMode: { READ: number } }).GPUMapMode.READ);
          const values = new Uint32Array(read.getMappedRange()).slice();
          read.unmap();
          for (const q of [...inputs, output, read]) q.destroy();
          if ((await d.popErrorScope()) || (await d.popErrorScope())) throw Error('WebGPU');
          used++;
          return values;
        } catch {
          close();
        }
      return sampleAtlas(p, uv, w);
    },
  };
}

// Only spill complete bands. An unavailable or full OPFS leaves the original array intact.
type Pixels = Uint8ClampedArray<ArrayBuffer>;
export async function bandCache(bytes: number) {
  const storage = globalThis.navigator?.storage;
  if (!storage?.getDirectory) return;
  try {
    const { quota = 0, usage = 0 } = await storage.estimate();
    if (quota - usage < bytes * 2 + 64 * 1048576) return;
    const root = await storage.getDirectory(),
      name = 'flycam-bands-' + crypto.randomUUID();
    const dir = await root.getDirectoryHandle(name, { create: true });
    const pending = new Set<Promise<Pixels | File>>();
    let spilled = 0;
    async function store(index: number, band: Pixels) {
      try {
        const h = await dir.getFileHandle(String(index), { create: true });
        const stream = await h.createWritable();
        try {
          for (let off = 0; off < band.length; off += 8388608) await stream.write(band.subarray(off, off + 8388608));
          await stream.close();
        } catch (e) {
          await stream.abort().catch(() => {});
          throw e;
        }
        const f = await h.getFile();
        if (f.size === band.length) {
          spilled += f.size;
          return f;
        }
      } catch {
        /* quota changed while projecting */
      }
      return band;
    }
    return {
      bytes: () => spilled,
      async put(index: number, band: Pixels) {
        const task = store(index, band);
        pending.add(task);
        try {
          return await task;
        } finally {
          pending.delete(task);
        }
      },
      async close() {
        await Promise.allSettled(pending);
        await root.removeEntry(name, { recursive: true }).catch(() => {});
      },
    };
  } catch {
    return;
  }
}
