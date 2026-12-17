import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {unzipSync,strFromU8} from 'fflate';
import {GisClient} from '../src/gis/api.ts';

// layerExport.ts imports its siblings without an extension, as Vite resolves them.
const hooks=registerHooks({resolve(specifier,context,next){
  return next(/^\.\.?\/[\w/]+$/.test(specifier)&&context.parentURL?.includes('/src/gis/')?specifier+'.ts':specifier,context);
}});
const {encode,offered}=await import('../src/gis/layerExport.ts');
hooks.deregister();

const pin=c=>c.repeat(64);
const layer=(nativeCrs,extra={})=>({organizationId:crypto.randomUUID(),projectId:crypto.randomUUID(),id:crypto.randomUUID(),
  sourceId:crypto.randomUUID(),contentRevision:pin('a'),schemaRevision:pin('b'),nativeCrs,canExport:true,featureCount:2,...extra});
const hex=async bytes=>Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
function server(l,format,bytes,patch={}){
  const calls=[];
  const client=new GisClient(async(url,opts)=>{
    calls.push({url,opts});
    const headers={'content-type':format==='flatgeobuf'?'application/flatgeobuf':'application/vnd.apache.parquet',
      'content-length':String(bytes.length),'x-content-sha256':patch.sha??undefined,
      'x-openvietgis-crs':'EPSG:'+(format==='geoparquet'?4326:l.nativeCrs),'x-openvietgis-content-revision':l.contentRevision,
      'x-openvietgis-schema-revision':l.schemaRevision,'x-openvietgis-feature-count':'2',...patch.headers};
    return new Response(bytes,{headers:Object.fromEntries(Object.entries(headers).filter(([,v])=>v!==undefined))});
  });
  return {client,calls};
}

test('whole-layer FlatGeobuf and GeoParquet come from the hub and are checked byte for byte',async()=>{
  const bytes=new Uint8Array([102,103,98,3,1,2,3]),sha=await hex(bytes),signal=new AbortController().signal;
  const fgb=layer(5899),{client,calls}=server(fgb,'flatgeobuf',bytes,{sha});
  const blob=await client.hubExport(fgb,'flatgeobuf',signal);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()),bytes);
  assert.equal(calls[0].url,'/api/v1/organizations/'+fgb.organizationId+'/projects/'+fgb.projectId+
    '/integration-hub/adapters/qgis/layers/'+fgb.id+'/export?format=flatgeobuf');
  assert.equal(calls[0].opts.mode,'same-origin');assert.equal(calls[0].opts.redirect,'error');
  const parquet=layer(3857);
  assert.equal((await server(parquet,'geoparquet',bytes,{sha}).client.hubExport(parquet,'geoparquet',signal)).type,'application/vnd.apache.parquet');
  const refuse=(patch,l=fgb,format='flatgeobuf')=>assert.rejects(server(l,format,bytes,{sha,...patch}).client.hubExport(l,format,signal));
  await refuse({sha:pin('c')});
  await refuse({headers:{'content-length':'8'}});
  await refuse({headers:{'content-type':'application/octet-stream'}});
  await refuse({headers:{'x-openvietgis-crs':'EPSG:4326'}});
  await refuse({headers:{'x-openvietgis-content-revision':pin('d')}});
  await refuse({headers:{'x-openvietgis-feature-count':'3'}});
  const native=layer(5899),blocked=server(native,'geoparquet',bytes,{sha});
  await assert.rejects(blocked.client.hubExport(native,'geoparquet',signal),{status:422});
  assert.equal(blocked.calls.length,0);
  assert.ok(!offered(5899).includes('parquet')&&offered(5899).includes('fgb'));
  assert.ok(offered(4326).includes('parquet')&&offered(3857).includes('parquet'));
});

test('KMZ holds only doc.kml and it equals the KML export',async()=>{
  const features=[{type:'Feature',id:'a1',properties:{name:'Thửa <1>',dien_tich:12.5},geometry:{type:'Point',coordinates:[106.7,10.78]}},
    {type:'Feature',id:'a2',properties:{name:'Ranh',dien_tich:null},geometry:{type:'LineString',coordinates:[[106.7,10.78],[106.71,10.79]]}}];
  const fields=['name','dien_tich'];
  const kmz=encode('kmz',features,fields);
  assert.equal(kmz.type,'application/vnd.google-earth.kmz');
  const files=unzipSync(new Uint8Array(await kmz.arrayBuffer()));
  assert.deepEqual(Object.keys(files),['doc.kml']);
  assert.equal(strFromU8(files['doc.kml']),await encode('kml',features,fields).text());
});
