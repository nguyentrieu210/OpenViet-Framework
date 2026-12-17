import test from 'node:test';
import assert from 'node:assert/strict';
import {GisClient,GisError} from '../src/gis/api.ts';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const pin=n=>String(n).padStart(64,'0');
const layer={organizationId:id(1),projectId:id(2),sourceId:id(3),contentRevision:pin(2),schemaRevision:pin(1),
  canAttributes:true,readable:true,nativeCrs:4326,fields:[{id:'a'}]};
const req={ids:['a1','b1'],operation:id(8),field:'a',expression:'round($area, 2)'};
const response={source_id:id(3),field:'a',scanned:2,changed:1,failed:0,preview:[{feature_id:'a1',old:null,new:2}],errors:[]};
const status=code=>e=>e instanceof GisError&&e.status===code;
function make(patch={}){
  const calls=[];
  const client=new GisClient(async(path,opts)=>{
    if(path.endsWith('/auth/csrf'))return Response.json({token:'token'});
    assert.equal(opts.headers['X-OpenVietGIS-CSRF'],'token');
    assert.equal(opts.method,'POST');
    assert.equal(path,'/api/v1/organizations/'+id(1)+'/projects/'+id(2)+'/sources/'+id(3)+'/field-calculation');
    const body=JSON.parse(opts.body);
    calls.push(body);
    return Response.json({...response,...(body.dry_run?{}:{content_revision:pin(3),changesets:[id(9)]}),...patch});
  });
  return {client,calls};
}
test('Calculator pins source revisions and explicit IDs for preview and commit',async()=>{
  const {client,calls}=make();
  const preview=await client.calculate(layer,req,true);
  assert.deepEqual(preview.samples,[{id:'a1',before:null,after:2}]);
  assert.deepEqual(await client.calculate(layer,req,false),preview);
  assert.deepEqual(calls,[true,false].map(dry_run=>({operation_id:req.operation,field:req.field,expression:req.expression,
    base_content_revision:pin(2),base_schema_revision:pin(1),feature_ids:req.ids,dry_run})));
  await client.calculate({...layer,nativeCrs:3857},{...req,ids:null},true);
  assert.ok(!('feature_ids' in calls[2]));
  // The server refuses the acknowledgement outside the extended VN-2000 zones (UNSUPPORTED_CRS).
  for(const nativeCrs of [4326,3857,4756,5899])await client.calculate({...layer,nativeCrs},req,true);
  assert.ok(calls.slice(2).every(c=>!('acknowledge_native_crs' in c)));
  for(const nativeCrs of [3405,3406,5896,5897,5898,9205,9210,9218])
    assert.equal((await client.calculate({...layer,nativeCrs},req,true),calls.at(-1)).acknowledge_native_crs,nativeCrs);
});
test('Calculator never expands missing, duplicate or empty subsets to full source',async()=>{
  const {client,calls}=make();
  for(const ids of [[],undefined,['x','x'],Array.from({length:20001},(_,i)=>String(i))])
    await assert.rejects(client.calculate(layer,{...req,ids},true),status(422));
  await assert.rejects(client.calculate({...layer,canAttributes:false},req,true),status(403));
  await assert.rejects(client.calculate(layer,{...req,field:'missing'},true),status(422));
  assert.equal(calls.length,0);
});
test('Calculator rejects mismatched samples, scopes, totals and receipts',async()=>{
  for(const change of [{source_id:id(5)},{field:'b'},{scanned:1},{changed:3},{failed:1},{preview:[]},
    {preview:[{feature_id:'other',old:2,new:3}]},{content_revision:pin(2)},{changesets:[]}])
    await assert.rejects(make(change).client.calculate(layer,req,false),status(502));
  const {client}=make({failed:1,errors:[{feature_id:'b1',message:'Kiểu số'}]});
  assert.equal((await client.calculate(layer,req,true)).errors[0].message,'Kiểu số');
  await assert.rejects(client.calculate(layer,req,false),status(502));
});

test('Source browser validates each project, source and cursor before displaying results',async()=>{
  const source={id:id(8),organization_id:id(1),project_id:id(2),kind:'manual',validation_state:'ready',
    name:'Mốc',feature_count:8,stored_crs:{code:4326},schema:{geometry_family:'Point',fields:[]}};
  const page={organization_id:id(1),project_id:id(2),items:[source],next_after_id:id(9)};
  const client=new GisClient(async path=>{
    assert.ok(path.includes('/spatial/sources?limit=100'));
    return Response.json(page);
  });
  const {sources,next}=await client.projectSources(layer,null);
  assert.equal(sources[0].crs,'4326');assert.equal(next,id(9));
  await assert.rejects(client.projectSources(layer,next),status(502));
  source.project_id=id(42);
  await assert.rejects(client.projectSources(layer,null),status(502));
});
