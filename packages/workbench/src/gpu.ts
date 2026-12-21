export async function computeKernel(code:string,exact=true){
  const gpu=(navigator as Navigator & {gpu?:any}).gpu;
  const device=await (await gpu?.requestAdapter())?.requestDevice();
  if(!device)return;
  try {
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code }),
        entryPoint: "main",
      },
    });
    return async (data: Float64Array, n: number) => {
      if(!n || n>64*65535)return;
      const src = Float32Array.from(data);
      if (exact &&
        data.some(
          (v, i) => !Number.isNaN(v) && (!Number.isFinite(v) || v !== src[i]),
        )
      )
        return;
      const buffers: any[] = [];
      try {
        function buffer(size: number, usage: number) {
          const b = device.createBuffer({ size, usage });
          buffers.push(b);
          return b;
        }
        const a = buffer(src.byteLength, 136),
          b = buffer(n * 4, 132),
          c = buffer(n * 4, 9);
        device.queue.writeBuffer(a, 0, src);
        const group = device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [a, b].map((buffer, binding) => ({
            binding,
            resource: { buffer },
          })),
        });
        const cmd = device.createCommandEncoder(),
          pass = cmd.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(n / 64));
        pass.end();
        cmd.copyBufferToBuffer(b, 0, c, 0, n * 4);
        device.queue.submit([cmd.finish()]);
        await c.mapAsync(1);
        return new Float32Array(c.getMappedRange().slice(0));
      } finally {
        buffers.forEach((b) => b.destroy());
      }
    };
  } catch {
    device.destroy();
    return;
  }
}
