import test from 'node:test';
import assert from 'node:assert/strict';
import {GisClient} from '../src/gis/api.ts';
import {sampleRows} from '../src/gis/sourcePreview.ts';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const scope={organizationId:id(1),projectId:id(2)};
const wire={organization_id:id(1),project_id:id(2),id:id(3),lifecycle:'active',read_only:true,name:'Đo',layer_identifier:'sample',
  protocol:'wfs',cache_generation:3,crs_codes:[4326],endpoint_url:'https://example.invalid/'};
const sample={connection_id:id(3),cache_generation:3,availability:'available',scope:'operator_approved_sample',
  layer_identifier:'sample',crs:4326,feature_collection:{type:'FeatureCollection',features:[]},attribution:'T',license_text:'Test'};
const signal=new AbortController().signal;
const make=(sources=[wire],result=sample)=>new GisClient(async path=>{
  assert.match(path,/^\/api\/v1\//);
  return Response.json(path.endsWith('/auth/csrf')?{token:'fixture'}:path.endsWith('/preview')?result:{items:sources});
});

test('registered sources only, deny foreign or duplicate connections and keep endpoint out of details',async()=>{
  const sources=await make([wire,{...wire,id:id(4),lifecycle:'revoked'},{...wire,id:id(5),read_only:false}]).connections(scope,signal);
  assert.equal(sources.length,1);
  assert.doesNotMatch(JSON.stringify(sources),/example\.invalid/);
  for(const records of [[wire,wire],[{...wire,project_id:id(4)}],[{...wire,organization_id:id(4)}]])
    await assert.rejects(make(records).connections(scope,signal),{status:502});
});
test('preview requires the approved layer, generation, scope and matching CRS',async()=>{
  const [connection]=await make().connections(scope,signal);
  const preview=patch=>make([wire],{...sample,...patch}).previewConnection(scope,connection,signal);
  assert.deepEqual((await preview({})).features,[]);
  for(const patch of [{connection_id:id(2)},{layer_identifier:'wrong'},{scope:'other'},{cache_generation:4},{crs:3857},
    {availability:'disabled'},{image_png_base64:'data:text/html,abc'}])
    await assert.rejects(preview(patch),{status:502});
});
test('preview handles mixed null geometry and zero, caps the table at eight rows',()=>{
  const feature={id:'0',properties:{name:0},geometry:{type:'MultiPolygon',coordinates:[[[[0,0]]]]}};
  const result=sampleRows([{...feature,geometry:null},...Array(10).fill(feature)]);
  assert.equal(result.length,8);
  assert.equal(result[0].xy,undefined);
  assert.equal(result[1].name,'0');
  assert.deepEqual(result[1].xy,[0,0]);
});
