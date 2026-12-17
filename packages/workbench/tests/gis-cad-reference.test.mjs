import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {GisClient,GisError} from '../src/gis/api.ts';
import {project,unproject} from '../src/gis/mapGeometry.ts';

const hooks=registerHooks({resolve(name,ctx,next){return next(name==='./mapGeometry'?'./mapGeometry.ts':name,ctx)}});
const F=await import('../src/gis/cadFrame.ts');
hooks.deregister();

const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=uuid(1),prj=uuid(2),id=uuid(7),hash='a'.repeat(64);
const scope=Object.freeze({organizationId:org,projectId:prj});
const drawing={id,version:3,name:'mat-bang.dxf',format:'dxf',hash};
const T=project([105.85,21.03]),WORLD=20037508.342789244;
const placement=(over={})=>({algorithm:'similarity-grid-2d-v1',cad_document_id:id,cad_document_version:3,crs_code:3857,units:'millimeter',
  origin_m:[10,20],translation:T,scale:1.0004,rotation_radians:.3,rmse_grid_m:.002,max_residual_grid_m:.004,survey_grade:false,
  native_reference:{algorithm:'similarity-grid-2d-v1',crs_code:5899,units:'millimeter'},...over});
const reply=(over={},p={})=>({ok:true,survey_grade:false,read_only:true,document_id:id,version:3,sha256:hash,crs_code:3857,declared_insunits:4,
  entity_counts:{POINT:1},placement:placement(p),features:[{handle:'1A',entity:'POINT',layer:'Mốc',geometry:{type:'Point',coordinates:T}}],...over});
const layer=(over={})=>({organizationId:org,projectId:prj,id:uuid(4),name:'Thửa',sourceId:uuid(14),contentRevision:'c'.repeat(64),
  schemaRevision:'d'.repeat(64),revision:4,readable:true,renderable:true,state:'active',canExport:false,nativeCrs:5899,processable:true,...over});
const raster=(over={})=>({id:uuid(30),name:'Ảnh 2026',epsg:3857,bounds:[105.8,21,105.9,21.1],maxzoom:18,byte_size:4096,tile_count:12,...over});
const reason=fn=>{try{fn();return 'ok'}catch(e){return e instanceof F.Refusal?e.reason:e.message}};
const near=(a,b,tol)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b);
function client(reply){
  const calls=[];
  return {calls,gis:new GisClient(async(url,options)=>{
    calls.push({url,method:options.method});
    if(url==='/api/v1/auth/csrf')return Response.json({token:'t'});
    const [status,json]=reply(url,options);
    return Response.json(json,{status});
  })};
}

test('SC-001 CAD reference keeps identity, version, SHA-256, CRS and read-only access, and is immutable',()=>{
  const frame=F.parseFrame(reply(),drawing,scope),ref=frame.reference;
  assert.equal(ref.kind,'cad-drawing');assert.equal(ref.key,'cad:'+id+':3:'+hash);
  assert.deepEqual(ref.source,{id,version:3});assert.deepEqual(ref.revision,{content:'3',sha256:hash});
  assert.deepEqual(ref.scope,scope);assert.notEqual(ref.scope,scope);
  assert.deepEqual(ref.crs,{code:5899,unit:'metre'});assert.equal(ref.units,'millimeter');
  assert.deepEqual(ref.access,{read:true,export:false});assert.equal(ref.readOnly,true);
  assert.deepEqual([...ref.capabilities],['render','identify','handle-link','measure']);
  assert.equal(ref.placement,frame.placement);assert.equal(ref.placement.displayCrs,3857);
  assert.throws(()=>ref.capabilities.push('edit'));
  assert.throws(()=>{ref.scope.projectId=uuid(9)});
  assert.throws(()=>{ref.placement.scale=2});
  assert.deepEqual(F.checkReference(ref,scope,'measure'),{ok:true});
  const web=F.parseFrame(reply({},{native_reference:undefined}),drawing,scope).reference;
  assert.deepEqual(web.crs,{code:3857,unit:'metre'});assert.ok(!web.capabilities.includes('measure'));
  assert.deepEqual(F.checkReference(web,scope,'measure'),{ok:false,reason:'unsupported_crs'},'EPSG:3857 is never measured');
  for(const code of [3405,3406,32648,32649])
    assert.ok(F.parseFrame(reply({},{native_reference:{algorithm:'similarity-grid-2d-v1',crs_code:code,units:'millimeter'}}),drawing,scope).reference.capabilities.includes('measure'),String(code));
  assert.equal(F.measurementCrs({code:3857,unit:'metre'}),null);assert.equal(F.measurementCrs({code:4326,unit:'degree'}),null);
});

test('SC-001 every unproven CAD reference is refused with its reason',()=>{
  const cases=[
    [reply({sha256:'b'.repeat(64)}),'stale'],[reply({document_id:uuid(8)}),'invalid'],[reply({version:2}),'invalid'],
    [reply({read_only:false}),'invalid'],[reply({survey_grade:true}),'invalid'],[reply({crs_code:4326}),'invalid'],
    [reply({placement:null}),'invalid'],[reply({},{scale:1.25}),'invalid'],[reply({},{scale:.79}),'invalid'],[reply({},{scale:0}),'invalid'],
    [reply({},{crs_code:4326}),'invalid'],[reply({},{survey_grade:true}),'invalid'],[reply({},{cad_document_version:2}),'invalid'],
    [reply({},{cad_document_id:uuid(8)}),'invalid'],[reply({},{rotation_radians:NaN}),'invalid'],[reply({},{units:'inch'}),'invalid'],
    [reply({},{algorithm:'affine'}),'invalid'],[reply({},{translation:[1e10,0]}),'invalid'],
    [reply({},{native_reference:{algorithm:'similarity-grid-2d-v1',crs_code:5899,units:'meter'}}),'invalid'],
    [reply({},{native_reference:{algorithm:'similarity-grid-2d-v1',crs_code:3857,units:'millimeter'}}),'invalid'],
    [reply({},{native_reference:null}),'invalid'],[reply({declared_insunits:6}),'invalid'],
    [reply({features:[{handle:'1A',entity:'POINT',layer:'Mốc',geometry:{type:'Point',coordinates:[WORLD*2,0]}}]}),'invalid'],
    [reply({features:[{handle:'zz',entity:'POINT',layer:'Mốc',geometry:{type:'Point',coordinates:T}}]}),'invalid'],
  ];
  for(const [raw,want] of cases)assert.equal(reason(()=>F.parseFrame(raw,drawing,scope)),want,JSON.stringify(raw).slice(0,160));
  assert.equal(reason(()=>F.parseFrame(reply(),{...drawing,format:'dwg'},scope)),'unsupported_format');
  assert.equal(reason(()=>F.parseFrame(reply({},{scale:1.2}),drawing,scope)),'ok','±20 % is the bound');
});

test('SC-001 drawing ↔ EPSG:3857 round trip in m, cm and mm stays within 1e-6 m (3e-6 mm)',()=>{
  for(const [units,unit] of [['meter',1],['centimeter',.01],['millimeter',.001]]){
    const p=F.parsePlacement(placement({units,native_reference:{algorithm:'similarity-grid-2d-v1',crs_code:5899,units}}));
    for(const q of [[10/unit,20/unit],[-25000.5,123456.25],[1e6,-3e5],[123456.789,-9876.5]]){
      const back=F.displayToCad(p,F.cadToDisplay(p,q)),error=Math.hypot(back[0]-q[0],back[1]-q[1]);
      assert.ok(error*unit<=1e-6,units+' '+error);
      if(units==='millimeter')assert.ok(error<=3e-6,'mm '+error);
    }
  }
  const mm=F.parsePlacement(placement()),m=F.parsePlacement(placement({units:'meter',native_reference:undefined}));
  const o=F.cadToDisplay(mm,[10000,20000]);near(o[0],T[0],1e-9);near(o[1],T[1],1e-9);
  const a=F.cadToDisplay(mm,[11000,20000]),b=F.cadToDisplay(m,[11,20]);near(a[0],b[0],1e-9);near(a[1],b[1],1e-9);
  near(Math.hypot(a[0]-o[0],a[1]-o[1]),1.0004,1e-9);
  // Same similarity as the Rust reference worker (cad_import/reference.rs).
  const s=1.0004,t=.3,u=.001,p=F.parsePlacement(placement({origin_m:[0,0]}));
  const want=[T[0]+s*u*(Math.cos(t)*2500-Math.sin(t)*7500),T[1]+s*u*(Math.sin(t)*2500+Math.cos(t)*7500)],got=F.cadToDisplay(p,[2500,7500]);
  near(got[0],want[0],1e-6);near(got[1],want[1],1e-6);
  assert.throws(()=>F.cadToDisplay(mm,[NaN,0]));assert.throws(()=>F.displayToCad(mm,[Infinity,0]));
  const frame=F.parseFrame(reply(),drawing,scope),[x,y]=F.toDrawing(frame,unproject(T));
  near(x,10000,1e-6);near(y,-20000,1e-6);
});

test('SC-001 GIS layer and raster references keep identity, CRS and permission, and fail closed',()=>{
  const r=F.gisLayerReference(scope,layer());assert.equal(r.ok,true);
  const ref=r.reference;
  assert.equal(ref.kind,'gis-vector');assert.deepEqual(ref.source,{id:uuid(14),layerId:uuid(4)});
  assert.deepEqual(ref.revision,{content:'c'.repeat(64),schema:'d'.repeat(64)});assert.deepEqual(ref.crs,{code:5899,unit:'metre'});
  assert.equal(ref.access.export,false,'render and read do not imply export');assert.deepEqual([...ref.capabilities],['render','identify','measure']);
  assert.ok(Object.isFrozen(ref.capabilities));
  for(const [over,want] of [[{organizationId:uuid(9)},'scope'],[{projectId:uuid(9)},'scope'],[{state:'retired'},'retired'],[{state:'not_ready'},'not_ready'],
    [{state:undefined},'not_ready'],[{readable:false},'denied'],[{renderable:false},'denied'],[{renderable:undefined},'denied'],
    [{nativeCrs:32650},'unsupported_crs'],[{contentRevision:''},'invalid']])
    assert.deepEqual(F.gisLayerReference(scope,layer(over)),{ok:false,reason:want},JSON.stringify(over));
  assert.deepEqual(F.gisLayerReference(scope,undefined),{ok:false,reason:'invalid'});
  for(const nativeCrs of [3857,4326]){
    const web=F.gisLayerReference(scope,layer({nativeCrs})).reference;
    assert.ok(!web.capabilities.includes('measure'));assert.deepEqual(F.checkReference(web,scope,'measure'),{ok:false,reason:'unsupported_crs'});
  }
  const image=F.rasterReference(scope,raster());assert.equal(image.ok,true);assert.deepEqual([...image.reference.capabilities],['render']);
  assert.deepEqual([...F.rasterReference(scope,raster({epsg:32648})).reference.capabilities],['render','measure']);
  for(const [over,want] of [[{bounds:[106,21,105,22]},'invalid'],[{bounds:[0,-89,1,0]},'invalid'],[{maxzoom:30},'invalid'],[{epsg:9999},'unsupported_crs']])
    assert.deepEqual(F.rasterReference(scope,raster(over)),{ok:false,reason:want});
});

test('SC-001 references are re-checked for project, capability and revision before use',()=>{
  const ref=F.gisLayerReference(scope,layer()).reference;
  assert.deepEqual(F.checkReference(ref,scope,'render'),{ok:true});
  assert.deepEqual(F.checkReference(ref,{...scope,projectId:uuid(9)},'render'),{ok:false,reason:'scope'});
  assert.deepEqual(F.checkReference(ref,scope,'handle-link'),{ok:false,reason:'denied'});
  assert.deepEqual(F.checkReference(ref,scope,'render',F.gisLayerReference(scope,layer({revision:5})).reference),{ok:false,reason:'stale'});
  assert.deepEqual(F.checkReference(ref,scope,'render',null),{ok:false,reason:'denied'});
  assert.deepEqual(F.checkReference(undefined,scope,'render'),{ok:false,reason:'invalid'});
});

test('SC-002 each reference route failure maps to exactly one typed reason with its own message',async()=>{
  const cases=[[new GisError(403,'x'),'denied'],[new GisError(404,'x'),'scope'],[new GisError(409,'x','CAD_PLACEMENT_REQUIRED'),'missing_placement'],
    [new GisError(409,'x','STALE_CAD_REVISION'),'stale'],[new GisError(409,'x'),'stale'],[new GisError(422,'x','CAD_FORMAT_UNSUPPORTED'),'unsupported_format'],
    [new GisError(422,'x','DWG_ADAPTER_REQUIRED'),'unsupported_format'],[new GisError(422,'x','CAD_GEOREFERENCE_INVALID'),'invalid'],[new GisError(422,'x'),'invalid'],
    [new F.Refusal('retired'),'retired'],[new GisError(401,'x'),null],[new GisError(0,'x'),null],[new GisError(502,'x'),null],[Error('x'),null],[undefined,null]];
  for(const [error,want] of cases)assert.equal(F.rejection(error),want,String(error?.code||error?.status));
  assert.equal(new Set(Object.values(F.reasons)).size,9);
  assert.notEqual(F.reasons.missing_placement,F.reasons.stale);
  const {gis,calls}=client(url=>url.endsWith('/reference')?[409,{code:'CAD_PLACEMENT_REQUIRED'}]:[404,{}]);
  const missing=await gis.cadReference(scope,id,3,new AbortController().signal).catch(e=>e);
  assert.equal(F.rejection(missing),'missing_placement');
  assert.deepEqual(calls.map(c=>c.method),['GET','POST']);
  const changed=client(()=>[409,{code:'STALE_CAD_REVISION'}]);
  assert.equal(F.rejection(await changed.gis.cadReference(scope,id,3,new AbortController().signal).catch(e=>e)),'stale');
  assert.equal(F.rejection(Object.assign(Error(),{status:422,code:'CAD_FORMAT_UNSUPPORTED'})),'unsupported_format');
});

test('SC-003 links are read for one version and handle and checked against document, version and project path',async()=>{
  const item=(over={})=>({document_id:id,version:3,filename:'mat-bang.dxf',source_id:uuid(14),layer_id:uuid(4),feature_id:'f-1',handle:'1A',
    layer_name:'Thửa',original_revision:true,conversion_id:uuid(40),content_revision:'c'.repeat(64),schema_revision:'d'.repeat(64),...over});
  let rows=[item()];
  const {gis,calls}=client(()=>[200,{items:rows}]);
  const signal=new AbortController().signal;
  assert.deepEqual(await gis.cadLinks(scope,id,3,'1a',signal),[{layerId:uuid(4),layer:'Thửa',featureId:'f-1',current:true}]);
  assert.deepEqual(calls,[{url:'/api/v1/organizations/'+org+'/projects/'+prj+'/cad/documents/'+id+'/versions/3/links?handle=1a',method:'GET'}]);
  for(const bad of [{document_id:uuid(8)},{version:2},{handle:'1B'},{layer_id:'x'},{feature_id:'a b'}]){
    rows=[item(bad)];
    await assert.rejects(gis.cadLinks(scope,id,3,'1A',signal),e=>e instanceof GisError&&e.status===502,JSON.stringify(bad));
  }
  rows=Array.from({length:101},()=>item());
  await assert.rejects(gis.cadLinks(scope,id,3,'1A',signal),e=>e.status===502);
  await assert.rejects(gis.cadLinks(scope,id,3,'1G',signal),e=>e.status===502);
  await assert.rejects(gis.cadLinks({...scope,projectId:'other'},id,3,'1A',signal),e=>e.status===502);
  const denied=client(()=>[403,{}]);
  assert.equal(F.rejection(await denied.gis.cadLinks(scope,id,3,'1A',signal).catch(e=>e)),'denied');
  assert.ok(calls.every(c=>c.method==='GET'),'links never write');
});

test('SC-004 GIS pages are pinned to the layer revision in EPSG:4326 for any stored CRS, capped without truncation and re-checked',async()=>{
  const meta=layer(),feature=(n,coordinates=[105.85+n/1e4,21.03])=>({feature_id:'f'+n,attributes:{},geometry_state:'present',
    geometry:{type:'Point',coordinates,coordinate_reference:{code:4326}}});
  const context=(over={})=>({organization_id:org,project_id:prj,layer_id:meta.id,source_id:meta.sourceId,content_revision:meta.contentRevision,
    schema_revision:meta.schemaRevision,geometry_included:true,response_crs:{code:4326},...over});
  let page={context:context(),items:[feature(1),feature(2)],next_after_feature_id:null};
  // As ovg_core::crs: a 5899 layer has a 4326 edge but none to 3857 (422 UNSUPPORTED_TRANSFORMATION).
  const {gis,calls}=client(url=>new URL(url,'http://x').searchParams.get('response_crs')==='4326'?[200,page]:[422,{code:'UNSUPPORTED_TRANSFORMATION'}]);
  const read=await F.layerRows(after=>gis.features(scope,meta,after));
  assert.equal(read.length,2);near(read[1].parts[0].points[0][0],105.8502,1e-9);
  const params=new URL(calls[0].url,'http://x').searchParams;
  assert.equal(params.get('response_crs'),'4326');assert.equal(params.get('content_revision'),meta.contentRevision);
  assert.equal(params.get('schema_revision'),meta.schemaRevision);
  for(const over of [{content_revision:'e'.repeat(64)},{schema_revision:'e'.repeat(64)},{project_id:uuid(9)},{layer_id:uuid(9)},{response_crs:{code:3857}}]){
    page={context:context(over),items:[feature(1)],next_after_feature_id:null};
    await assert.rejects(gis.features(scope,meta),e=>e.status===502,JSON.stringify(over));
  }
  await assert.rejects(gis.features({...scope,projectId:uuid(9)},meta),e=>e.status===409);
  const pages=(n,size,make=i=>({id:'f'+i,geometry:{type:'Point',coordinates:[105.85,21.03]},properties:{}}))=>async after=>{
    const start=after?Number(after.slice(1))+1:0,features=Array.from({length:Math.min(size,n-start)},(_,i)=>make(start+i));
    return {features,next:start+size<n?features.at(-1).id:null};
  };
  const rows=await F.layerRows(pages(7,3));
  assert.equal(rows.length,7);near(rows[0].parts[0].points[0][0],105.85,1e-9);near(rows[0].parts[0].points[0][1],21.03,1e-9);
  assert.equal(await F.layerRows(pages(7,3),{pages:2,features:100,vertices:100}),'limit','page cap');
  assert.equal(await F.layerRows(pages(7,3),{pages:10,features:6,vertices:100}),'limit','feature cap');
  assert.equal(await F.layerRows(pages(7,3),{pages:10,features:100,vertices:6}),'limit','vertex cap');
  assert.equal((await F.layerRows(pages(7,3),{pages:3,features:7,vertices:7})).length,7,'exactly at the caps');
  for(const coordinates of [[181,21],[105.85,91],project([105.85,21.03])])
    await assert.rejects(F.layerRows(pages(2,3,i=>({id:'f'+i,geometry:{type:'Point',coordinates}}))),e=>e instanceof F.Refusal&&e.reason==='invalid');
  await assert.rejects(F.layerRows(pages(2,3,i=>({id:'f'+i,geometry:{type:'GeometryCollection',coordinates:[]}}))),e=>e.reason==='invalid');
  const ref=F.gisLayerReference(scope,meta).reference;
  assert.deepEqual(F.layerState(ref,meta,scope),{ok:true});
  assert.deepEqual(F.layerState(ref,layer({contentRevision:'e'.repeat(64)}),scope),{ok:false,reason:'stale'});
  assert.deepEqual(F.layerState(ref,layer({schemaRevision:'e'.repeat(64)}),scope),{ok:false,reason:'stale'});
  assert.deepEqual(F.layerState(ref,layer({renderable:false}),scope),{ok:false,reason:'denied'});
  assert.deepEqual(F.layerState(ref,layer({readable:false}),scope),{ok:false,reason:'denied'});
  assert.deepEqual(F.layerState(ref,layer({state:'retired'}),scope),{ok:false,reason:'retired'});
  assert.deepEqual(F.layerState(ref,undefined,scope),{ok:false,reason:'denied'});
  assert.deepEqual(F.layerState(ref,meta,{...scope,projectId:uuid(9)}),{ok:false,reason:'scope'});
});

test('SC-005 raster tile plan: bounds, 64-tile cap, zoom clamp, outside view and missing placement',()=>{
  const mm=F.parsePlacement(placement()),m=F.parsePlacement(placement({units:'meter',origin_m:[500,-300],scale:.97,rotation_radians:1.1,native_reference:undefined}));
  const of=(over={})=>{const r=raster(over);return {reference:F.rasterReference(scope,r).reference,bounds:r.bounds,maxzoom:r.maxzoom}};
  const view=(p,half)=>{const [cx,cy]=F.displayToCad(p,T);return {x:cx-half,y:-cy-half,w:2*half,h:2*half}};
  const apply=(t,i,j)=>{const [a,b,c,d,e,f]=t.transform.match(/^matrix\((.*)\)$/)[1].split(' ').map(Number);return [a*i+c*j+e,b*i+d*j+f]};
  const checkTiles=(p,r)=>{
    assert.equal(r.ok,true);assert.ok(r.tiles.length>0&&r.tiles.length<=64);
    assert.equal(new Set(r.tiles.map(t=>t.x+'/'+t.y)).size,r.tiles.length);
    for(const t of r.tiles){
      const size=2*WORLD/2**t.z,minx=t.x*size-WORLD,maxy=WORLD-t.y*size;near(t.size,size,1e-6);
      for(const [i,j] of [[0,0],[size,0],[0,size],[size,size]]){
        const [x,y]=apply(t,i,j),[ex,ey]=F.displayToCad(p,[minx+i,maxy-j]);near(x,ex,1e-6);near(y,-ey,1e-6);
      }
    }
  };
  const r=F.planRasterUnderlay(mm,view(mm,50000),of(),{pixelWidth:1000});
  checkTiles(mm,r);assert.equal(r.z,18);
  const size=2*WORLD/2**18;
  assert.ok(r.tiles.some(t=>t.x===Math.floor((T[0]+WORLD)/size)&&t.y===Math.floor((WORLD-T[1])/size)),'tile under the placement origin, row 0 north');
  checkTiles(m,F.planRasterUnderlay(m,view(m,80),of(),{pixelWidth:800}));
  assert.equal(F.planRasterUnderlay(mm,view(mm,50000),of({maxzoom:24}),{pixelWidth:1e6,maxTiles:1e6}).z,20,'never above zoom 20');
  assert.equal(F.planRasterUnderlay(mm,view(mm,50000),of({maxzoom:12}),{pixelWidth:1e6}).z,12,'never above maxzoom');
  const full=F.planRasterUnderlay(mm,view(mm,50000),of({maxzoom:20}),{pixelWidth:4000});
  assert.equal(full.z,20);assert.ok(full.tiles.length>1);
  const capped=F.planRasterUnderlay(mm,view(mm,50000),of({maxzoom:20}),{pixelWidth:4000,maxTiles:1});
  assert.equal(capped.tiles.length,1);assert.ok(capped.z<full.z);checkTiles(mm,capped);
  assert.ok(F.planRasterUnderlay(mm,view(mm,5e6),of({maxzoom:20}),{pixelWidth:4000}).tiles.length<=64,'64 tiles at most');
  assert.deepEqual(F.planRasterUnderlay(mm,view(mm,50000),of(),{pixelWidth:1000,maxTiles:0}),{ok:false,reason:'limit'});
  const [lon,lat]=unproject(T),small=[lon-.0002,lat-.0002,lon+.0002,lat+.0002];
  const inside=F.planRasterUnderlay(m,view(m,2000),of({bounds:small,maxzoom:20}),{pixelWidth:1000});
  assert.equal(inside.ok,true);
  const [x0,y0]=project([small[0],small[1]]),[x1,y1]=project([small[2],small[3]]);
  for(const t of inside.tiles){const s=2*WORLD/2**t.z,minx=t.x*s-WORLD,maxy=WORLD-t.y*s;assert.ok(minx<x1&&minx+s>x0&&maxy>y0&&maxy-s<y1)}
  assert.deepEqual(F.planRasterUnderlay(mm,view(mm,50000),of({bounds:[0,0,1,1]}),{pixelWidth:1000}),{ok:false,reason:'outside'});
  const ok=of(),v=view(mm,50000),layerRef=F.gisLayerReference(scope,layer()).reference;
  for(const [p,ras,o] of [[null,ok,{pixelWidth:1000}],[undefined,ok,{pixelWidth:1000}],[mm,{...ok,reference:layerRef},{pixelWidth:1000}],
    [mm,{...ok,reference:{...ok.reference,capabilities:[]}},{pixelWidth:1000}],[mm,{...ok,bounds:[1,2,3]},{pixelWidth:1000}],[mm,ok,{pixelWidth:0}]])
    assert.deepEqual(F.planRasterUnderlay(p,v,ras,o),{ok:false,reason:'unsupported'});
  assert.deepEqual(F.planRasterUnderlay(mm,{...v,w:0},ok,{pixelWidth:1000}),{ok:false,reason:'unsupported'});
});
