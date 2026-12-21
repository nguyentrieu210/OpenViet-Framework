import {computeKernel} from './gpu';
import {parallel} from './rayon';
type Box={x:number;y:number;z:number;X:number;Y:number;Z:number};
type Node={bounds:Box;ids?:number[];children?:Node[]};
function tree(boxes:Box[],ids:number[]):Node{
  const b={x:Infinity,y:Infinity,z:Infinity,X:-Infinity,Y:-Infinity,Z:-Infinity};
  for(const i of ids){
    const a=boxes[i];
    b.x=Math.min(b.x,a.x); b.y=Math.min(b.y,a.y); b.z=Math.min(b.z,a.z);
    b.X=Math.max(b.X,a.X); b.Y=Math.max(b.Y,a.Y); b.Z=Math.max(b.Z,a.Z);
  }
  if(ids.length<=32)return {bounds:b,ids};
  const axis=b.X-b.x>=b.Y-b.y?'x':'y';
  ids.sort((i,j)=>boxes[i][axis]-boxes[j][axis]);
  const m=ids.length>>1;
  return {bounds:b,children:[tree(boxes,ids.slice(0,m)),tree(boxes,ids.slice(m))]};
}
const shader=`
@group(0) @binding(0) var<storage,read> v:array<f32>;
@group(0) @binding(1) var<storage,read_write> mask:array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=arrayLength(&mask)){return;}
 let k=24u+i*6u;
 for(var j=0u;j<24u;j+=4u){
   let normal=vec3f(v[j],v[j+1u],v[j+2u]);
   let p=select(vec3f(v[k],v[k+1u],v[k+2u]),vec3f(v[k+3u],v[k+4u],v[k+5u]),normal>vec3f(0.0));
   let margin=0.00001*(1.0+dot(abs(normal),abs(p))+abs(v[j+3u]));
   if(dot(normal,p)+v[j+3u] < -margin){mask[i]=0.0;return;}
 }
 mask[i]=1.0;
}`;
export function visibility(boxes:Box[],threads:number,gpu:boolean){
  const root=tree(boxes,boxes.map((_,i)=>i));
  let kernel:ReturnType<typeof computeKernel>|undefined, cpu:ReturnType<typeof parallel>|undefined;
  return async (planes:number[][])=>{
    const candidates:number[]=[];
    function visit(n:Node){
      const c=n.bounds;
      if(planes.some(([a,b,d,w])=>a*(a>0?c.X:c.x)+b*(b>0?c.Y:c.y)+d*(d>0?c.Z:c.z)+w<0))return;
      if(n.ids)candidates.push(...n.ids);
      else n.children?.forEach(visit);
    }
    visit(root); candidates.sort((a,b)=>a-b);
    if(candidates.length<4096||planes.length!==6)return candidates;
    const packed=new Float64Array(24+candidates.length*6);
    packed.set(planes.flat());
    candidates.forEach((id,i)=>{
      const c=boxes[id];packed.set([c.x,c.y,c.z,c.X,c.Y,c.Z],24+6*i);
    });
    if(gpu&&candidates.length>=16384){
      const run=await(kernel??=computeKernel(shader,false).catch(()=>undefined));
      const mask=await run?.(packed,candidates.length).catch(()=>undefined);
      if(mask&&mask.some(x=>x===1))return candidates.filter((_,i)=>mask[i]!==0);
    }
    const m=await(cpu??=parallel(threads).catch(()=>undefined));
    if(m){
      try{
        const ids:Uint32Array=m.api.visible(packed.subarray(24),packed.subarray(0,24));
        return Array.from(ids,i=>candidates[i]);
      }catch{cpu=Promise.resolve(undefined)}
    }
    return candidates;
  };
}
