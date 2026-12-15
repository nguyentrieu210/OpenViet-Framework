import test from 'node:test';
import assert from 'node:assert/strict';
import {GisClient,GisError,reversalMode,isReversal} from '../src/gis/api.ts';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const pin=n=>String(n).padStart(64,'0');
const layer={organizationId:id(1),projectId:id(2),sourceId:id(3),contentRevision:pin(2),readable:true,editable:true};
const root='/api/v1/organizations/'+id(1)+'/projects/'+id(2);
const change={id:id(4),organization_id:id(1),project_id:id(2),source_id:id(3),status:'committed',
  operation_id:id(5),base_content_revision:pin(1),resulting_content_revision:pin(2),
  actor_display_snapshot:'An',created_at:'2026-12-15T10:30:00Z',operation_count:1,
  summary:'Sửa thuộc tính',reverted_from_changeset_id:null,operations:[]};
const edit={op_type:'update',feature_id:'a',ordinal:0,before_properties:{name:'Trước'},after_properties:{name:'Sau'},
  before_geometry:null,after_geometry:null};
const status=code=>e=>e instanceof GisError&&e.status===code;

function setup(modify=()=>{}){
  const requests=[];
  const client=new GisClient(async(path,options)=>{
    requests.push(path);
    if(path.endsWith('/auth/csrf'))return Response.json({token:'test-csrf'});
    let data;
    if(path===root+'/sources/'+id(3)+'/changesets?limit=200'){
      data={items:[structuredClone(change)]};
    }else if(path===root+'/changesets/'+id(4)){
      data={...change,operations:[structuredClone(edit)]};
    }else{
      assert.equal(path,root+'/changesets/'+id(4)+'/revert');
      assert.equal(options.method,'POST');
      assert.equal(options.headers['X-OpenVietGIS-CSRF'],'test-csrf');
      const payload=JSON.parse(options.body);
      assert.deepEqual(payload,{operation_id:id(7),summary:'UNDO · '+id(4)});
      data={...change,...payload,id:id(6),status:'reverted',base_content_revision:pin(2),resulting_content_revision:pin(3),
        reverted_from_changeset_id:id(4),operations:[{...edit,before_properties:edit.after_properties,after_properties:edit.before_properties}]};
    }
    modify(data,path);
    return Response.json(data);
  });
  return {client,requests};
}

test('history list and operation detail use source and project scope, reversals require the Rust receipt',async()=>{
  const {client}=setup();
  const [row]=await client.editHistory(layer);
  assert.equal(reversalMode(row),'UNDO');
  const full=await client.changeDetails(layer,row);
  assert.equal(full.operations[0].before.name,'Trước');
  const receipt=await client.reverse(layer,full,id(7));
  assert.equal(isReversal(receipt,full,id(7)),true);
  assert.equal(reversalMode(receipt),'REDO');
  assert.equal(reversalMode({...receipt,summary:'REDO · '+id(4)}),'UNDO');
  assert.equal(isReversal(receipt,full,id(8)),false);
});

test('no reversal sent on wrong project, stale layer or missing permissions',async()=>{
  const {client,requests}=setup();
  const [row]=await client.editHistory(layer);
  await assert.rejects(client.reverse({...layer,editable:false},row,id(7)),status(403));
  await assert.rejects(client.reverse({...layer,contentRevision:pin(6)},row,id(7)),status(409));
  await assert.rejects(client.reverse({...layer,projectId:id(8)},row,id(7)),status(409));
  await assert.rejects(client.changeDetails({...layer,sourceId:id(8)},row),status(502));
  await assert.rejects(client.editHistory({...layer,readable:false}),status(403));
  assert.equal(requests.length,1);
});

test('reject mismatched scopes, operation details and ambiguous reversal receipts',async()=>{
  for(const field of ['source_id','organization_id','project_id']){
    const {client}=setup(data=>{data.items[0][field]=id(19)});
    await assert.rejects(client.editHistory(layer),status(502));
  }
  const {client}=setup(data=>{if(data.operations)data.operations[0].ordinal=3});
  const [row]=await client.editHistory(layer);
  await assert.rejects(client.changeDetails(layer,row),status(502));
  for(const patch of [{status:'committed'},{operation_id:id(10)},{reverted_from_changeset_id:id(9)},
    {operation_count:2},{source_id:id(15)},{base_content_revision:pin(1)},{summary:'wrong'}]){
    const bad=setup((data,path)=>{if(path.endsWith('/revert'))Object.assign(data,patch)});
    await assert.rejects(bad.client.reverse(layer,row,id(7)),status(502));
  }
});
