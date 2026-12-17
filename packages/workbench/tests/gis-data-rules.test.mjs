import test from 'node:test';
import assert from 'node:assert/strict';
import {GisClient,GisError} from '../src/gis/api.ts';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const scope={organizationId:id(1),projectId:id(2)};
const layer={...scope,sourceId:id(3)};
const base='/api/v1/organizations/'+id(1)+'/projects/'+id(2);
const document={domains:[{id:'d',name:'Loại',field_type:'text',kind:'coded',codes:[{code:'a',label:'A'}]}],
  sources:{[id(3)]:{field_domains:{loai:'d'}}}};
function client(reply){
  const calls=[];
  return {calls,gis:new GisClient(async(path,opts)=>{
    if(path.endsWith('/auth/csrf'))return Response.json({token:'csrf'});
    calls.push({path,method:opts.method,csrf:opts.headers['X-OpenVietGIS-CSRF'],body:opts.body&&JSON.parse(opts.body)});
    const [status,body]=reply(path,opts);
    return Response.json(body,{status});
  })};
}
const refused=(status,code)=>e=>e instanceof GisError&&e.status===status&&e.code===code;

test('SPEC 092 FR-003 · rules are read and saved per project, pinned to the read revision',async()=>{
  const {gis,calls}=client((path,opts)=>opts.method==='PUT'?[200,{revision:5,document}]:[200,{revision:4,document}]);
  const rules=await gis.dataRules(scope);
  assert.deepEqual(rules,{revision:4,document});
  assert.deepEqual(await gis.saveDataRules(scope,rules),{revision:5,document});
  assert.deepEqual(calls,[{path:base+'/editing/data-rules',method:'GET',csrf:undefined,body:undefined},
    {path:base+'/editing/data-rules',method:'PUT',csrf:'csrf',body:{base_revision:4,document}}]);
  // Only the next revision proves this save was applied.
  await assert.rejects(client(()=>[200,{revision:7,document}]).gis.saveDataRules(scope,rules),refused(502,''));
  for(const bad of [{revision:-1,document},{revision:'4',document},{revision:4,document:[]},{revision:4}])
    await assert.rejects(client(()=>[200,bad]).gis.dataRules(scope),refused(502,''));
  await assert.rejects(gis.dataRules({...scope,projectId:'../x'}),refused(502,''));
  await assert.rejects(gis.saveDataRules(scope,{revision:4,document:null}),refused(502,''));
});

test('SPEC 092 FR-003 · stale and invalid saves keep the server refusal for the draft',async()=>{
  const stale={code:'RULES_REVISION_CONFLICT',message:'Quy tắc dữ liệu vừa được người khác thay đổi',details:{current_revision:6}};
  const invalid={code:'INVALID_DATA_RULES',message:'lớp '+id(3)+': trường loai không có kiểu text'};
  const rules={revision:4,document};
  for(const [status,body] of [[409,stale],[422,invalid]]){
    const error=await client(()=>[status,body]).gis.saveDataRules(scope,rules).catch(e=>e);
    assert.ok(refused(status,body.code)(error));
    assert.deepEqual(error.body,body);
  }
  assert.deepEqual(rules,{revision:4,document});
});

test('SPEC 092 FR-010 · violation listing is checked against the source and the server bounds',async()=>{
  const item={feature_id:'f-1',rule:'domain',field:'loai',message:'giá trị x không thuộc miền Loại'};
  const ok={source_id:id(3),scanned:50000,truncated:true,items:[item,{feature_id:'f-2',rule:'r1',message:'Diện tích > 0'}]};
  const {gis,calls}=client(()=>[200,ok]);
  assert.deepEqual(await gis.ruleViolations(layer),{scanned:50000,truncated:true,items:[
    {featureId:'f-1',rule:'domain',field:'loai',message:item.message},{featureId:'f-2',rule:'r1',message:'Diện tích > 0'}]});
  assert.deepEqual(calls.map(c=>[c.path,c.method]),[[base+'/sources/'+id(3)+'/rule-violations','GET']]);
  for(const change of [{source_id:id(9)},{scanned:50001},{truncated:'no'},{items:Array(501).fill(item)},
    {items:[{...item,feature_id:'a b'}]},{items:[{...item,message:''}]}])
    await assert.rejects(client(()=>[200,{...ok,...change}]).gis.ruleViolations(layer),refused(502,''));
  const stale={code:'DATA_RULES_STALE',message:'Quy tắc dữ liệu của lớp không còn khớp schema',details:{draft_preserved:true}};
  const error=await client(()=>[409,stale]).gis.ruleViolations(layer).catch(e=>e);
  assert.ok(refused(409,'DATA_RULES_STALE')(error));
  assert.deepEqual(error.body,stale);
});
