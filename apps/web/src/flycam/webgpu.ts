import { planes, type Tile } from './sweep';

// The two halo columns in each workgroup supply the 5-wide box. Each lane
// rolls four vertical windows over eight samples. Pack score then disparity
// for the reverse minimum so equal scores always prefer the lower disparity.
const code = `
struct Params { w:u32, h:u32, lo:u32, hi:u32 }
@group(0) @binding(0) var<uniform> p:Params;
@group(0) @binding(1) var<storage,read> left:array<u32>;
@group(0) @binding(2) var<storage,read> right:array<u32>;
@group(0) @binding(3) var<storage,read_write> matches:array<u32>;
@group(0) @binding(4) var<storage,read_write> backward:array<atomic<u32>>;
var<workgroup> column:array<vec4u,128>;
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg:vec3u,@builtin(local_invocation_index) lane:u32) {
 let x=124u*wg.x+lane;
 let y=wg.y*4u;
 let center=lane>=2u && lane<126u && x+4u<p.w;
 let maxv=vec4u(65535u);
 var best=maxv;
 var second=maxv;
 var lower=maxv;
 var upper=maxv;
 var prev=maxv;
 var win=vec4u(0u);
 for(var d=p.lo;d<=p.hi;d++){
   var values:array<u32,8>;
   if(x>=d+2u && x+2u<p.w){
     for(var r=0u;r<8u;r++){
       let i=min(y+r,p.h+3u)*p.w+x;
       let a=left[i];
       let b=right[i-d];
       let delta=u32(abs(i32(a&255u)-i32(b&255u)));
       values[r]=select(42u,countOneBits((a^b)>>8u)+min(12u,delta>>2u),a!=0u && b!=0u);
     }
   }
   let s0=values[0]+values[1]+values[2]+values[3]+values[4];
   let s1=s0-values[0]+values[5];
   let s2=s1-values[1]+values[6];
   column[lane]=vec4u(s0,s1,s2,s2-values[2]+values[7]);
   workgroupBarrier();
   if(center && x>=d+4u){
     let score=column[lane-2u]+column[lane-1u]+column[lane]+column[lane+1u]+column[lane+2u];
     for(var r=0u;r<4u;r++){
       if(y+r<p.h){atomicMin(&backward[(y+r)*p.w+x-d],(score[r]<<16u)|d);}
     }
     let better=score<best;
     upper=select(select(upper,score,win==vec4u(d-1u)),maxv,better);
     lower=select(lower,prev,better);
     second=select(min(second,score),best,better);
     best=min(best,score);
     win=select(win,vec4u(d),better);
     prev=score;
   }
   workgroupBarrier();
 }
 if(center){
   for(var r=0u;r<4u;r++){
     if(y+r<p.h){
       let k=3u*((y+r)*p.w+x);
       matches[k]=best[r]|(second[r]<<16u);
       matches[k+1u]=lower[r]|(upper[r]<<16u);
       matches[k+2u]=win[r];
     }
   }
 }
}
`;
export async function gpuSweep() {
  const gpu = (navigator as Navigator).gpu;
  const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return;
  const device = await adapter.requestDevice();
  let lost = false;
  void device.lost.then(() => {
    lost = true;
  });
  try {
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
    });
    async function run({ left, right, w, h, lo, hi }: Tile) {
      if (lost) throw Error('WebGPU disconnected');
      const buffers: GPUBuffer[] = [];
      function allocate(size: number, usage: number, initial?: Uint32Array) {
        const b = device.createBuffer({ size, usage, mappedAtCreation: !!initial });
        buffers.push(b);
        if (initial) {
          new Uint32Array(b.getMappedRange()).set(initial);
          b.unmap();
        }
        return b;
      }
      const n = w * h;
      const u = (globalThis as typeof globalThis & { GPUBufferUsage: Record<string, number> }).GPUBufferUsage;
      device.pushErrorScope('validation');
      device.pushErrorScope('out-of-memory');
      let result: Uint16Array;
      try {
        const params = allocate(16, u.UNIFORM, new Uint32Array([w, h, lo, hi]));
        const a = allocate(left.byteLength, u.STORAGE, left);
        const b = allocate(right.byteLength, u.STORAGE, right);
        const matches = allocate(12 * n, u.STORAGE | u.COPY_SRC, new Uint32Array(3 * n).fill(0xffffffff));
        const back = allocate(4 * n, u.STORAGE | u.COPY_SRC, new Uint32Array(n).fill(0xffffffff));
        const staging = allocate(16 * n, u.MAP_READ | u.COPY_DST);
        const group = device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [params, a, b, matches, back].map((buffer, binding) => ({
            binding,
            resource: { buffer },
          })),
        });
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(w / 124), Math.ceil(h / 4));
        pass.end();
        encoder.copyBufferToBuffer(matches, 0, staging, 0, 12 * n);
        encoder.copyBufferToBuffer(back, 0, staging, 12 * n, 4 * n);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync((globalThis as typeof globalThis & { GPUMapMode: { READ:number } }).GPUMapMode.READ);
        const data = new Uint32Array(staging.getMappedRange());
        result = new Uint16Array(6 * n);
        const [cost, next, minus, plus, win, reverse] = planes(result, n);
        for (let k = 0; k < n; k++) {
          cost[k] = data[k * 3];
          next[k] = data[k * 3] >>> 16;
          minus[k] = data[k * 3 + 1];
          plus[k] = data[k * 3 + 1] >>> 16;
          win[k] = data[k * 3 + 2] === 0xffffffff ? 0 : data[k * 3 + 2];
          reverse[k] = data[3 * n + k] === 0xffffffff ? 0 : data[3 * n + k];
        }
        staging.unmap();
      } finally {
        for (const b of buffers) b.destroy();
        const errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
        if (lost || errors.some(Boolean)) throw Error('WebGPU computation failed');
      }
      return result;
    }
    return { run, close: () => device.destroy() };
  } catch (e) {
    device.destroy();
    throw e;
  }
}
