// Workers may lack WebGPU. Preserve the f64 kernel for unsupported devices and inputs.
export async function accelerator(
  op: number,
  w: number,
  dx: number,
  dy: number,
) {
  const gpu = (navigator as Navigator & { gpu?: any }).gpu;
  if (!gpu || ![1, 2, 4].includes(op)) return;
  const device = await (await gpu.requestAdapter())?.requestDevice();
  if (!device) return;
  const code = `
 @group(0) @binding(0) var<storage,read> src:array<f32>;
 @group(0) @binding(1) var<storage,read_write> dst:array<f32>;
 @compute @workgroup_size(64)
 fn main(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;let n=arrayLength(&dst);if(i>=n){return;}
 let w=${w}u;
 let missing=0x7fc00000u;dst[i]=bitcast<f32>(missing);
 ${
   op === 4
     ? `
 if(i<w||i>=n-w||i%w==0u||i%w==w-1u){return;}
 for(var r=0u;r<3u;r++){for(var c=0u;c<3u;c++){
 if((bitcast<u32>(src[i-w-1u+r*w+c])&0x7f800000u)==0x7f800000u){return;}}}
 let a=src[i-w-1u];let b=src[i-w];let c=src[i-w+1u];
 let d=src[i-1u];let e=src[i+1u];let f=src[i+w-1u];let g=src[i+w];let h=src[i+w+1u];
 let x=((c-a)+2.0*(e-d)+(h-f))/${(8 * dx).toExponential(12)}f;
 let y=((a-f)+2.0*(b-g)+(c-h))/${(8 * dy).toExponential(12)}f;
 dst[i]=degrees(atan(length(vec2f(x,y))));`
     : `
 let a=src[i];let b=src[n+i];if(a+b!=0.0){dst[i]=(a-b)/(a+b);}`
 }
 }`;
  try {
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code }),
        entryPoint: "main",
      },
    });
    return async (data: Float64Array, n: number) => {
      const src = Float32Array.from(data);
      if (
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
