// Destructive integration fixture for a NEW disposable project in the loopback dev lab.
// Pass an authenticated test client and a new scope. Never call against a user project.
import assert from 'node:assert/strict';
import {GisClient} from '../packages/workbench/src/gis/api.ts';
export async function exerciseProcessing(p,base,scope){
 assert.equal(new URL(base).hostname,'127.0.0.1');
 assert.equal(new URL(base).origin,base);
 const api6=new GisClient(async (path,opt)=>{
   const r=await p.request.fetch(base+path,{method:opt.method,headers:{...opt.headers,Origin:base},data:opt.body,maxRedirects:0});
   if(r.status()>=400)console.log('error',path.split('/').at(-1),r.status(),(await r.json().catch(()=>({}))).code);
   return new Response(await r.body(),{status:r.status()});
 });
 assert.equal((await api6.layers(scope)).length,0);
 const list=await api6.algorithms(scope);
 const build=async (kind,name,rows)=>{
   const id=()=>crypto.randomUUID();
   const {layerId}=await api6.createLayer(scope,{name,geometryType:kind,fields:[{id:'name',name:'Name',type:'text',nullable:false},{id:'z',name:'Height',type:'integer',nullable:false}]},id());
   let l=(await api6.layers(scope)).find(a=>a.id===layerId);
   for(let i=0;i<rows.length;i++){
     await api6.add(scope,l,{id:'f'+i,type:'Feature',geometry:{type:kind,coordinates:rows[i]},properties:{name:'f'+i,z:i*i+1}},id());
     l=(await api6.layers(scope)).find(a=>a.id===layerId);
   }
   return l;
 };
 const point=([x,y])=>[108.44+x/1000,11.94+y/1000];
 const P=await build('Point','Sites',[[0,0],[1,4],[0,3],[4,1],[4,5],[1,2],[2,3],[4,2],[5,2],[6,6],[5,4],[6,3]].map(point));
 const Q=await build('Point','Other',[[5,0],[4,3]].map(point));
 const L=await build('LineString','Roads',[[[0,0],[1,1],[3,2],[4,5]].map(point)]);
 const M=await build('LineString','Routes',[[[0,2],[4,0]].map(point)]);
 const A=await build('Polygon','Blocks',[[[[0,0],[4,0],[4,4],[0,4],[0,0]].map(point)]]);
 const B=await build('Polygon','Other blocks',[[[[1,1],[5,1],[5,5],[1,5],[1,1]].map(point)]]);
 const opt={distance_meters:100,quad_segs:8,target_srid:3857,field:'z',value:'f0',tolerance:.00005,distance:.001,
 max_segment_length:.001,eps:.002,min_points:2,clusters:3,radius:.002,cell_size:.001,weights:'k_nearest',neighbours:3};
 let done=0;
 for(const a of list){
  let input=P,overlay;
  if(['clip','difference','intersection','union','symmetric_difference','merge_layers'].includes(a.id)){input=A;overlay=B}
  if(['dissolve','centroids','convex_hull','topology_check'].includes(a.id))input=A;
  if(['spatial_join','nearest_neighbour'].includes(a.id))overlay=A;
  if(a.id==='distance_matrix')overlay=Q;
  if(['points_along_lines','simplify','smooth','densify','line_intersections'].includes(a.id))input=L;
  if(a.id==='line_intersections')overlay=M;
  if(a.id==='locate_points_on_lines')overlay=L;
  if(a.id==='count_points_in_polygon'){input=A;overlay=P}
  const parameters={};
  for(const t of a.params){
    if(t.key==='field'&&a.id==='split_by_attribute')parameters.field='name';
    else if(t.key==='distance'&&a.id==='hotspot')parameters.distance=null;
    else if(t.key in opt)parameters[t.key]=opt[t.key];
    else if(t.initial)parameters[t.key]=t.type==='string'?t.initial:Number(t.initial);
    else if(t.nullable)parameters[t.key]=null;
  }
  try{
   const plan={algorithm:a,input,overlay,parameters,name:'Test '+a.id,operation:crypto.randomUUID()};
   const j=await api6.process(scope,plan);
   console.log('RESULT',a.id,j.status,j.count,j.error??'');
   if(j.status==='succeeded'){
     const layer=(await api6.layers(scope)).find(l=>l.id===j.output);
     assert.equal(layer.featureCount,j.count);
     const page=await api6.features(scope,layer);
     assert.equal(page.features.length,Math.min(500,j.count));
     if(a.id==='count_points_in_polygon')assert.equal(Number(page.features[0].properties.point_count),7);
     if(a.id==='reproject')assert.equal(layer.nativeCrs,3857);
     if(a.id==='union')assert.equal(j.count,3);
     if(a.id==='buffer')assert.equal((await api6.process(scope,plan)).id,j.id);
     done++;
   }
  }catch(e){console.log('RESULT ERROR',a.id,e.code,e.message)}
 }
 console.log('VERIFIED layers',done,list.length);
 assert.equal((await api6.jobs(scope)).length,list.length);
 assert.equal(done,31);
 assert.equal(list.length,31);
 const [a]=list.filter(a=>a.id==='buffer');
 const stale={algorithm:a,input:{...P,contentRevision:'0'.repeat(64)},parameters:{distance_meters:40,quad_segs:8},name:'Stale',operation:crypto.randomUUID()};
 await assert.rejects(api6.process(scope,stale),e=>e.status===409);
 assert.equal((await api6.jobs(scope)).length,list.length);
 console.log('PASS stale revision rejected before creating a job');
}
