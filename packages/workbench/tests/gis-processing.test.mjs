import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GisClient} from '../src/gis/api.ts';
import {compatible,fields,parameters} from '../src/gis/processing.ts';

const id=()=>crypto.randomUUID();
const scope={organizationId:id(),projectId:id()};
const layer=()=>({...scope,id:id(),sourceId:id(),readable:true,processable:true,featureCount:4,
  geometryType:'Point',nativeCrs:4326,contentRevision:'a'.repeat(64),schemaRevision:'b'.repeat(64)});
const plan={algorithm:{id:'clip',pair:true},name:'Test',parameters:{},operation:id(),
  input:layer(),overlay:{...layer(),geometryType:'Polygon'}};
function receipt(){
  const input_refs={};
  for(const [k,l] of [['input',plan.input],['overlay',plan.overlay]]){
    input_refs[k+'_source_id']=l.sourceId;input_refs[k+'_layer_id']=l.id;
    input_refs[k+'_schema_revision']=l.schemaRevision;input_refs[k+'_content_revision']=l.contentRevision;
  }
  return {id:id(),organization_id:scope.organizationId,project_id:scope.projectId,output_name:'Test',
    operation_id:plan.operation,created_at:new Date().toISOString(),algorithm_id:'clip',input_refs,
    status:'succeeded',output_layer_id:id(),output_source_id:id(),output_content_revision:'d'.repeat(64),feature_count:0};
}

test('two-layer job pins both versions and sends project CSRF, empty output is valid',async()=>{
  const result=receipt();
  const client=new GisClient(async(url,opt)=>{
    if(url.endsWith('/auth/csrf'))return Response.json({token:'sample'});
    assert.equal(url,'/api/v1/organizations/'+scope.organizationId+'/projects/'+scope.projectId+'/processing/jobs');
    assert.equal(opt.method,'POST');
    assert.equal(opt.headers['X-OpenVietGIS-CSRF'],'sample');
    const data=JSON.parse(opt.body);
    assert.equal(data.expected_input.source_id,plan.input.sourceId);
    assert.equal(data.expected_overlay.source_id,plan.overlay.sourceId);
    assert.equal(data.expected_overlay.content_revision,plan.overlay.contentRevision);
    assert.equal(data.operation_id,plan.operation);
    return Response.json(result);
  });
  const job=await client.process(scope,plan);
  assert.equal(job.count,0);
  assert.equal(job.output,result.output_layer_id);
});
test('invalid project, unreadable source and self-overlay rejected before fetch',async()=>{
  let requests=0;
  const client=new GisClient(()=>{requests++;throw Error()});
  for(const overlay of [plan.input,{...plan.overlay,projectId:id()},{...plan.overlay,readable:false},{...plan.overlay,processable:false}]){
    await assert.rejects(()=>client.process(scope,{...plan,overlay}));
  }
  assert.equal(requests,0);
});
test('reject mismatched receipt for processing inputs, actor scope, job or incomplete output',async()=>{
  for(const change of [r=>r.project_id=id(),r=>r.organization_id=id(),r=>r.operation_id=id(),r=>r.input_refs.input_layer_id=id(),
    r=>r.input_refs.overlay_content_revision='f'.repeat(64),r=>r.output_layer_id=null,r=>r.status='unknown']){
    const result=receipt();change(result);
    const client=new GisClient(async url=>Response.json(url.endsWith('/auth/csrf')?{token:'sample'}:result));
    await assert.rejects(()=>client.process(scope,plan),{status:502});
  }
});
test('geometry, CRS and numeric fields narrow the choices, submitted values retain their types',()=>{
  const {input,overlay}=plan;
  assert.ok(compatible('clip',overlay,input));
  assert.ok(!compatible('clip',{...overlay,nativeCrs:3857},input));
  assert.ok(!compatible('dbscan',overlay));
  assert.ok(compatible('count_points_in_polygon',input,overlay));
  assert.ok(!compatible('count_points_in_polygon',overlay,overlay));
  assert.equal(fields({fields:[{type:'text'},{type:'decimal'}]},{id:'idw'}).length,1);
  const form=new FormData();
  form.set('param-target_srid','3857');
  assert.deepEqual(parameters({params:[{key:'target_srid',type:'integer'}]},form),{target_srid:3857});
});
test('permits only vector algorithms with valid schemas from the core provider',async()=>{
  const descriptor={provider_id:'openvietgis',provider_name:'Core',category:'vector',id:'clip',name:'Clip',
    required_inputs:['input_layer_id','overlay_layer_id'],capabilities:['vector.read'],parameters_schema:{}};
  const get=d=>new GisClient(async()=>Response.json({items:[d]})).algorithms(scope);
  assert.equal((await get(descriptor))[0].pair,true);
  assert.deepEqual(await get({...descriptor,provider_id:'external'}),[]);
  await assert.rejects(()=>get({...descriptor,parameters_schema:{code:{type:'script'}}}),{status:502});
});
