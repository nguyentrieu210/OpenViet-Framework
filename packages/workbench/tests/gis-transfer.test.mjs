import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GisClient} from '../src/gis/api.ts';
import {filePin,report,initial,inspect,confirmation,pendingSource,reserveSource,reportFile} from '../src/gis/projectTransfer.ts';
import {gisFixture} from '../../../e2e/gis-fixtures.mjs';

const id=crypto.randomUUID(),scope={organizationId:crypto.randomUUID(),projectId:crypto.randomUUID()};
const pin={size:780,sha:'a'.repeat(64),format:'geopackage'};
const wire={
  asset:{id,organization_id:scope.organizationId,project_id:scope.projectId,byte_size:780,sha256:pin.sha,detected_format:pin.format},
  inspection:{asset_sha256:pin.sha,detected_format:pin.format,inspection_fingerprint:'b'.repeat(64),
    dimensions:'XY',members:[{name:'Đất',dimensions:'XY',eligible:true,feature_count:3}],selected_member:'Đất',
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

test('import recovery pins the exact intent and refuses empty, corrupt, replaced or unavailable storage',async()=>{
  const {pendingSource,reserveSource,clearSource,reopenSource}=await import('../src/gis/projectTransfer.ts');
  const map=new Map(),store={getItem:key=>map.get(key)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const row=report(scope,wire,pin,initial),operation=crypto.randomUUID();
  const name='Tên riêng không lưu',body=confirmation(row,name,['CRS'],operation);
  const saved=await reserveSource('a',store,row,body);
  assert.equal(saved.operation,operation);
  assert.ok(!store.getItem('a').includes(name)&&!store.getItem('a').includes('CRS')&&!store.getItem('a').includes('Đất'));
  assert.equal(pendingSource('b',store),undefined);
  await assert.rejects(reserveSource('a',store,row,body));
  await assert.rejects(reserveSource('b',store,row,body,saved));
  await assert.rejects(reserveSource('a',store,row,{...body,layer_name:'Khác'},saved));
  await assert.rejects(reserveSource('a',store,row,{...body,target_crs:3857},saved));
  await assert.rejects(reserveSource('a',store,row,{...body,operation_id:crypto.randomUUID()},saved));
  await assert.rejects(reserveSource('b',{...store,setItem:()=>{}},row,body));
  await assert.rejects(reopenSource({rights:async()=>({edit:false})},scope,saved,new AbortController().signal));
  const restored=await reopenSource({rights:async()=>({edit:true}),inspectSource:async(s,d)=>{
    assert.deepEqual(d,{source_asset_id:id});return wire;
  }},scope,saved,new AbortController().signal);
  assert.deepEqual(await reserveSource('a',store,restored,body,pendingSource('a',store)),saved);
  assert.throws(()=>clearSource('a',store,{...saved,operation:crypto.randomUUID()}));
  clearSource('a',store,saved);assert.equal(pendingSource('a',store),undefined);
  store.setItem('a','broken');assert.throws(()=>pendingSource('a',store));
});

test('multi-layer import retains canonical field ids and refuses inconsistent dimensions',()=>{
  const f={field_id:'M_i_m',name:'Mã điểm',source_name:'Mã điểm',type:'text',nullable:true};
  const checked=(patch)=>report(scope,{...wire,inspection:{...wire.inspection,fields:[f],...patch}},pin,initial);
  assert.equal(checked({}).fields[0].id,'M_i_m');
  assert.equal(checked({}).fields[0].source,'Mã điểm');
  assert.throws(()=>checked({fields:[f,f]}));
  assert.throws(()=>checked({fields:[{...f,field_id:null}]}));
  for(const dimensions of ['XYZ','XYM','XYZM',null,undefined]){
    for(const plan of [checked({dimensions}),checked({members:[{...wire.inspection.members[0],dimensions}]})]){
      assert.equal(plan.ready,false);
      assert.throws(()=>confirmation(plan,'Tên',['CRS'],id));
    }
  }
});

test('converted uploads pin the sent file through source_file, then the stored GeoJSON',async()=>{
  const sent=await filePin(new File(['<kml></kml>'],'Ranh.KML'));
  assert.deepEqual([sent.format,sent.source],['geojson','kml']);
  for(const name of ['a.kmz','a.csv','a.fgb','a.parquet'])assert.equal((await filePin(new File(['x'],name))).source,name.slice(2));
  assert.equal((await filePin(new File(['{}'],'a.geojson'))).source,undefined);
  const stored={size:9*1024*1024,sha:'c'.repeat(64),format:'geojson'};
  const data={asset:{...wire.asset,byte_size:stored.size,sha256:stored.sha,detected_format:'geojson'},
    inspection:{...wire.inspection,asset_sha256:stored.sha,detected_format:'geojson'},
    source_file:{format:'kml',sha256:sent.sha,byte_size:sent.size}};
  const row=report(scope,data,sent,initial);
  assert.deepEqual(row.file,stored);
  assert.equal(report(scope,data,row.file,initial,id).id,id);
  for(const source_file of [undefined,{...data.source_file,sha256:'d'.repeat(64)},{...data.source_file,byte_size:1},{...data.source_file,format:'csv'}])
    assert.throws(()=>report(scope,{...data,source_file},sent,initial));
  assert.throws(()=>report(scope,{...data,asset:{...data.asset,detected_format:'geopackage'}},sent,initial));
  assert.throws(()=>report(scope,{...data,asset:{...data.asset,sha256:'C'.repeat(64)}},sent,initial));
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  const intent=confirmation(row,'Ranh',['CRS'],crypto.randomUUID());
  await reserveSource('k',storage,row,intent);
  assert.deepEqual(pendingSource('k',storage).file,stored);
});
test('upload shows conversion refusals with the server code',async()=>{
  let reply={code:'INVALID_KML',message:'KML has no Placemark'};
  const client=new GisClient(async url=>url.endsWith('/auth/csrf')?Response.json({token:'t'}):Response.json(reply,{status:422}));
  const send=()=>client.uploadSource(scope,new File(['<kml/>'],'a.kml'),new AbortController().signal);
  await assert.rejects(send(),{name:'GisError',code:'INVALID_KML',message:'INVALID_KML · KML has no Placemark'});
  reply={code:'INTERNAL',message:'stack trace'};
  await assert.rejects(send(),{message:'Không đọc được dữ liệu. Kiểm tra định dạng hoặc cấu trúc tệp.'});
  await assert.rejects(client.uploadSource(scope,new File(['x'],'a.exe'),new AbortController().signal),{status:422});
});
test('a raster report becomes a pinned GeoJSON upload that keeps its value field',async()=>{
  const collection={type:'FeatureCollection',features:[{type:'Feature',properties:{value:3.5},
    geometry:{type:'Polygon',coordinates:[[[106,10],[106.1,10],[106.1,10.1],[106,10]]]}}]};
  const file=reportFile(collection,'DEM / Đa giác hóa?');
  assert.equal(file.name,'DEM  Đa giác hóa.geojson');
  assert.deepEqual(JSON.parse(await file.text()),collection);
  const pin=await filePin(file);
  assert.equal(pin.format,'geojson');assert.equal(pin.source,undefined);assert.equal(pin.size,file.size);
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())).toString('hex');
  assert.equal(pin.sha,digest);
  assert.equal(reportFile(collection,'***').name,'ket-qua-raster.geojson');
});
