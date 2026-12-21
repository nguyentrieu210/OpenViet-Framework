import {computeKernel} from '../gpu';
// Workers may lack WebGPU. Preserve the f64 kernel for unsupported devices and inputs.
export async function accelerator(
  op: number,
  w: number,
  dx: number,
  dy: number,
) {
  if(![1,2,4,5,6].includes(op))return;
  const code = `
 @group(0) @binding(0) var<storage,read> src:array<f32>;
 @group(0) @binding(1) var<storage,read_write> dst:array<f32>;
 @compute @workgroup_size(64)
 fn main(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;let n=arrayLength(&dst);if(i>=n){return;}
 let w=${w}u;
 let missing=0x7fc00000u;dst[i]=bitcast<f32>(missing);
 ${
   op >= 4
     ? `
 if(i<w||i>=n-w||i%w==0u||i%w==w-1u){return;}
 for(var r=0u;r<3u;r++){for(var c=0u;c<3u;c++){
 if((bitcast<u32>(src[i-w-1u+r*w+c])&0x7f800000u)==0x7f800000u){return;}}}
 let a=src[i-w-1u];let b=src[i-w];let c=src[i-w+1u];
 let d=src[i-1u];let e=src[i+1u];let f=src[i+w-1u];let g=src[i+w];let h=src[i+w+1u];
 let x=((c-a)+2.0*(e-d)+(h-f))/${(8 * dx).toExponential(12)}f;
 let y=((a-f)+2.0*(b-g)+(c-h))/${(8 * dy).toExponential(12)}f;
 ${op===4?'dst[i]=degrees(atan(length(vec2f(x,y))));':
   op===5?'if(x!=0.0||y!=0.0){let angle=degrees(atan2(-x,-y));dst[i]=select(angle,angle+360.0,angle<0.0);}':
   'dst[i]=255.0*clamp((0.5*x-0.5*y+0.70710678118)/sqrt(1.0+x*x+y*y),0.0,1.0);'}`
     : `
 let a=src[i];let b=src[n+i];if(a+b!=0.0){dst[i]=(a-b)/(a+b);}`
 }
 }`;
  return computeKernel(code);
}
