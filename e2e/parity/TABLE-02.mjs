import test from 'node:test';
import assert from 'node:assert/strict';
import {GisClient} from '../../packages/workbench/src/gis/api.ts';
import {gisFixture} from '../gis-fixtures.mjs';

test('TABLE-02 · query pins, mismatched FIDs, totals, stale revisions and schema',async()=>{
  const fx=gisFixture(),wire=fx.layers[0].wire,scope={organizationId:wire.organization_id,projectId:wire.project_id};
  let response,sent;
  const gis=new GisClient(async(path,init)=>{
    if(path.endsWith('/query')){sent=JSON.parse(init.body);return Response.json(response)}
    return Response.json(fx.respond(path).json);
  });
  const layer=(await gis.catalog(scope)).layers[0],signal=new AbortController().signal;
  const valid={layer_id:layer.id,source_id:layer.sourceId,content_revision:layer.contentRevision,schema_revision:layer.schemaRevision,
    attribute_only:true,stored_crs:4326,offset:100,total_count:101,limit:100,has_more:false,query_fingerprint:'a'.repeat(64),
    items:[{feature_id:'last',attributes:{name:'Đồi Cừu'},geometry:null}],selection_feature_ids:['last']};
  const opts={sort:'name',descending:true,offset:100,fingerprint:valid.query_fingerprint};
  response=valid;
  const page=await gis.attributePage(scope,layer,opts,signal);
  assert.equal(page.rows[0].properties.name,'Đồi Cừu');
  assert.equal(sent.sort_direction,'desc');assert.equal(sent.sort_field,'name');
  for(const k of Object.keys(valid)){
    response={...valid,[k]:null};
    await assert.rejects(gis.attributePage(scope,layer,opts,signal),e=>e.status===502,k);
  }
  for(const delta of [{query_fingerprint:'b'.repeat(64)},{selection_feature_ids:['different']},
    {items:[{...valid.items[0],attributes:{secret:'denied'}}]},{reference_pin:{}},{total_count:102}]){
    response={...valid,...delta};await assert.rejects(gis.attributePage(scope,layer,opts,signal));
  }
  await assert.rejects(gis.attributePage(scope,layer,{offset:100},signal));
  await assert.rejects(gis.attributePage(scope,{...layer,readable:false},opts,signal),e=>e.status===403);
});
