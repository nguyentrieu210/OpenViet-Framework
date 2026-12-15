import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GisClient} from '../src/gis/api.ts';
import {filePin,report,initial,inspect,confirmation} from '../src/gis/projectTransfer.ts';
import {gisFixture} from '../../../e2e/gis-fixtures.mjs';

const id=crypto.randomUUID(),scope={organizationId:crypto.randomUUID(),projectId:crypto.randomUUID()};
const pin={size:780,sha:'a'.repeat(64),format:'geopackage'};
const wire={
  asset:{id,organization_id:scope.organizationId,project_id:scope.projectId,byte_size:780,sha256:pin.sha,detected_format:pin.format},
  inspection:{asset_sha256:pin.sha,detected_format:pin.format,inspection_fingerprint:'b'.repeat(64),
    members:[{name:'Đất',eligible:true,feature_count:3}],selected_member:'Đất',
    resolved_source_crs:9210,target_crs:4326,feature_count:3,fields:[],sample_only:false,
    confirmable:true,requires_member_selection:false,requires_encoding_resolution:false,requires_crs_resolution:false,
    findings:[],conversions:[{code:'CRS',message:'Chiếu lại',requires_approval:true}]}
};

test('import rejects foreign scope, changed bytes, member, missing consent and ambiguous files',async()=>{
  const row=report(scope,wire,pin,initial);
  assert.throws(()=>confirmation(row,'Tên',[],crypto.randomUUID()));
  const submit=confirmation(row,'Tên',['CRS','other'],id);
  assert.deepEqual(submit.approved_conversions,['CRS']);
  assert.equal(submit.selected_member,'Đất');
  assert.equal(submit.inspection_fingerprint,wire.inspection.inspection_fingerprint);
  for(const change of [{project_id:id},{organization_id:id},{byte_size:781},{sha256:'d'.repeat(64)},{detected_format:'geojson'}])
    assert.throws(()=>report(scope,{...wire,asset:{...wire.asset,...change}},pin,initial));
  assert.throws(()=>report(scope,wire,pin,{...initial,member:'Khác'}));
  assert.throws(()=>report(scope,wire,pin,initial,crypto.randomUUID()));
  assert.throws(()=>report(scope,wire,pin,{...initial,target:'3857'}));
  assert.throws(()=>report(scope,{...wire,inspection:{...wire.inspection,members:[...wire.inspection.members,...wire.inspection.members]}},pin,initial));
  for(const change of [{requires_member_selection:true},{requires_crs_resolution:true},{requires_encoding_resolution:true},{confirmable:false}])
    assert.equal(report(scope,{...wire,inspection:{...wire.inspection,...change}},pin,initial).ready,false);
  await assert.rejects(filePin(new File(['x'],'file.exe')));
  await assert.rejects(filePin(new File([],'empty.geojson')));
  await assert.rejects(inspect({rights:async()=>({edit:false})},scope,row,initial,new AbortController().signal),/quyền/);
});
test('server locator binds every result to actor, catalog, version and access',async()=>{
  const service=gisFixture(),row=service.layers[0].wire;
  const project={organizationId:row.organization_id,projectId:row.project_id};
  const user=service.respond('/api/v1/me').json.id;
  const item={kind:'feature',layer_id:row.id,layer_revision:row.layer_revision,source_id:row.source_id,
    schema_revision:row.source.schema_revision,content_revision:row.source.content_revision,
    layer_name:row.name,feature_id:'abc',label:'Điểm khảo sát'};
  const data={account_id:user,organization_id:row.organization_id,project_id:row.project_id,items:[item],truncated:false};
  let result=data;
  const client=new GisClient(async(url,opts)=>{
    assert.equal(opts.cache,'no-store');
    if(url.includes('/navigation/locator?'))return Response.json(result);
    const r=service.respond(url,opts.method,opts.headers);
    return Response.json(r.json,{status:r.status});
  });
  const find=(q='khảo sát')=>client.lookup(project,q,'all',new AbortController().signal);
  assert.equal((await find()).hits[0].id,'abc');
  for(const q of ['a','!!!','a b c d e f g h i'])await assert.rejects(find(q));
  for(const patch of [{account_id:id},{project_id:id},{items:[item,item]},{organization_id:id}]){
    result={...data,...patch};await assert.rejects(find());
  }
  for(const patch of [{layer_id:id},{layer_revision:4},{content_revision:'x'},{schema_revision:'y'},{source_id:id},{feature_id:' '}])
    {result={...data,items:[{...item,...patch}]};await assert.rejects(find())}
  result=data;
  row.capabilities.find(c=>c.name==='feature_read').actor_authorized=false;
  await assert.rejects(find());
});
test('missing or changed import receipt cannot be treated as publication',async()=>{
  const payload={source_asset_id:id,operation_id:crypto.randomUUID(),layer_name:'Thửa'};
  const client=new GisClient(async url=>Response.json(url.endsWith('/auth/csrf')?{token:'test'}:
    {id,kind:'import',operation_id:crypto.randomUUID(),source_asset_id:id,project_id:scope.projectId,organization_id:scope.organizationId,status:'succeeded'}));
  await assert.rejects(client.confirmSource(scope,payload,new AbortController().signal));
});
