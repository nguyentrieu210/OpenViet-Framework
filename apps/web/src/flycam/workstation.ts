// A single storage tile fits baseline WebGPU limits. On loss, discard all
// partial output and recompute from the original DSM and DTM on CPU.
export async function canopy(a: Float32Array, b: Float32Array, classes: boolean, gpu: boolean) {
  if (a.length !== b.length) throw Error('DSM và DTM khác kích thước.');
  const values = new Float32Array(a.length);
  if (gpu) {
    let device: GPUDevice | undefined;
    try {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) throw Error('WebGPU');
      const d = (device = await adapter.requestDevice());
      const code = `
        @group(0) @binding(0) var<storage,read> surface:array<f32>;
        @group(0) @binding(1) var<storage,read> ground:array<f32>;
        @group(0) @binding(2) var<storage,read_write> result:array<f32>;
        @compute @workgroup_size(128)
        fn main(@builtin(global_invocation_id) id:vec3<u32>){
          let i=id.x;
          if(i>=arrayLength(&result)){return;}
          let h=max(0.0,surface[i]-ground[i]);
          let value=${classes ? 'select(2.0,select(3.0,5.0,h>=2.0),h>0.25)' : 'h'};
          result[i]=select(value,-9999.0,surface[i]==-9999.0||ground[i]==-9999.0);
        }`;
      const pipeline = await d.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: d.createShaderModule({ code }), entryPoint: 'main' },
      });
      const u = (globalThis as typeof globalThis & { GPUBufferUsage: Record<string, number> }).GPUBufferUsage;
      const tile = 1024 * 1024;
      for (let start = 0; start < a.length; start += tile) {
        const n = Math.min(tile, a.length - start),
          size = n * 4;
        d.pushErrorScope('validation');
        d.pushErrorScope('out-of-memory');
        const inputs = [a, b].map((data) => {
          const q = d.createBuffer({ size, usage: u.STORAGE, mappedAtCreation: true });
          new Float32Array(q.getMappedRange()).set(data.subarray(start, start + n));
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
        values.set(new Float32Array(read.getMappedRange()), start);
        read.unmap();
        for (const q of [...inputs, output, read]) q.destroy();
        if ((await d.popErrorScope()) || (await d.popErrorScope())) throw Error('WebGPU');
      }
      return { values, engine: 'WebGPU' };
    } catch {
      /* Recompute every cell below. */
    } finally {
      device?.destroy();
    }
  }
  for (let i = 0; i < a.length; i++) {
    const h = Math.max(0, Math.fround(a[i] - b[i]));
    values[i] = a[i] === -9999 || b[i] === -9999 ? -9999 : classes ? (h <= 0.25 ? 2 : h < 2 ? 3 : 5) : h;
  }
  return { values, engine: 'CPU' };
}
