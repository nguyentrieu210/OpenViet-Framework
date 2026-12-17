import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rasterForm,methods,vectorLimit} from '../src/gis/raster.ts';
import {catalog} from '../src/gis/displayCrs.ts';
import {GisClient} from '../src/gis/api.ts';

const crs=catalog.filter(c=>c.code!==4326).map(c=>c.code);
const point=(lon,lat,props)=>({type:'Feature',id:crypto.randomUUID(),geometry:{type:'Point',coordinates:[lon,lat]},properties:props});
const form=entries=>{const f=new FormData();for(const [k,v] of Object.entries(entries))f.set(k,String(v));return f};
const params=data=>JSON.parse(data.get('params'));

test('interpolate and rasterize send the vector layer as params within the worker bounds',()=>{
  assert.ok(methods.interpolate&&methods.rasterize);
  const pts=[point(106.7,10.7,{z:1.5}),point(106.71,10.7,{z:2}),point(106.7,10.71,{z:3})];
  const dem=rasterForm(form({method:'interpolate',name:'DEM',field:'z',algorithm:'tin',pixel_size:5,epsg:9210}),undefined,null,[],{features:pts,crs});
  assert.equal(dem.get('method'),'interpolate');
  assert.ok(!dem.has('file')&&!dem.has('source_id')&&!dem.has('band_a'));
  assert.deepEqual(params(dem),{algorithm:'tin',pixel_size:5,epsg:9210,points:[[106.7,10.7,1.5],[106.71,10.7,2],[106.7,10.71,3]]});
  const poly={type:'Feature',id:'p',geometry:{type:'Polygon',coordinates:[[[106,10],[106.1,10],[106.1,10.1],[106,10]]]},properties:{h:4,name:'x'}};
  const burn=rasterForm(form({method:'rasterize',name:'R',field:'h',all_touched:'on',pixel_size:1,epsg:5899}),undefined,null,[],
    {features:[poly,{...poly,id:'n',geometry:null}],crs});
  assert.deepEqual(params(burn),{pixel_size:1,epsg:5899,all_touched:true,field:'h',
    features:[{type:'Feature',geometry:poly.geometry,properties:{h:4}}]});
  assert.deepEqual(params(rasterForm(form({method:'rasterize',name:'R',field:'',pixel_size:1,epsg:3857}),undefined,null,[],{features:[poly],crs})),
    {pixel_size:1,epsg:3857,all_touched:false,features:[{type:'Feature',geometry:poly.geometry,properties:{}}]});
  const base={method:'interpolate',name:'DEM',field:'z',algorithm:'idw',pixel_size:5,epsg:9210};
  const refuse=(entries,features=pts)=>assert.throws(()=>rasterForm(form({...base,...entries}),undefined,null,[],{features,crs}));
  refuse({},pts.slice(0,2));
  refuse({},Array.from({length:vectorLimit.interpolate+1},(_,i)=>point(106+i*1e-6,10,{z:i})));
  for(const epsg of [4326,4756,0])refuse({epsg});
  refuse({pixel_size:.001});refuse({pixel_size:100001});refuse({algorithm:'kriging'});refuse({field:''});
  refuse({},[...pts.slice(0,2),point(106.72,10.7,{z:'cao'})]);
  refuse({},[...pts.slice(0,2),{...poly,properties:{z:1}}]);
  refuse({method:'rasterize',field:''},[]);
  refuse({method:'rasterize',field:''},Array.from({length:vectorLimit.rasterize+1},()=>poly));
  refuse({method:'rasterize',field:'name'},[poly]);
});

const scope={organizationId:crypto.randomUUID(),projectId:crypto.randomUUID()};
const source=crypto.randomUUID(),signal=new AbortController().signal;
function server(reply){
  const calls=[];
  const client=new GisClient(async(url,opts)=>{
    if(url==='/api/v1/auth/csrf')return Response.json({token:'t'});
    calls.push({url,opts});
    return Response.json(typeof reply==='function'?reply(opts.body):reply);
  });
  return {client,calls};
}
const line={type:'LineString',coordinates:[[106.7,10.7],[106.71,10.71]]};
const square={type:'Polygon',coordinates:[[[106,10],[106.1,10],[106.1,10.1],[106,10]]]};

test('raster reports post the method, source, band and params and check every answer',async()=>{
  const profile={method:'profile',step_m:5,points:[{distance_m:0,lon:106.7,lat:10.7,elevation_m:3.5},{distance_m:5,lon:106.70004,lat:10.70003,elevation_m:null}]};
  const {client,calls}=server(profile);
  const r=await client.rasterReport(scope,'profile',source,1,{line:line.coordinates,step_m:5},signal);
  assert.deepEqual(r,{method:'profile',samples:[{distance:0,lon:106.7,lat:10.7,elevation:3.5},{distance:5,lon:106.70004,lat:10.70003,elevation:null}]});
  const {url,opts}=calls[0];
  assert.equal(url,'/api/v1/organizations/'+scope.organizationId+'/projects/'+scope.projectId+'/raster/reports');
  assert.equal(opts.method,'POST');assert.equal(opts.mode,'same-origin');assert.equal(opts.headers['X-OpenVietGIS-CSRF'],'t');
  assert.deepEqual([...opts.body.entries()],[['method','profile'],['source_id',source],['band','1'],['params',JSON.stringify({line:line.coordinates,step_m:5})]]);
  const fails=async(method,reply)=>assert.rejects(server(reply).client.rasterReport(scope,method,source,1,undefined,signal));
  await fails('profile',{...profile,method:'streams'});
  await fails('profile',{...profile,points:[]});
  for(const p of [{distance_m:null},{lon:'106'},{lat:95},{elevation_m:'NaN'}])
    await fails('profile',{...profile,points:[{...profile.points[0],...p}]});
  const fc=(geometry,properties)=>({type:'FeatureCollection',features:[{type:'Feature',geometry,properties}]});
  const streams=await server({method:'streams',geojson:fc(line,{length_m:12})}).client.rasterReport(scope,'streams',source,1,{min_area_m2:100},signal);
  assert.equal(streams.geojson.features[0].properties.length_m,12);
  const polys=await server({method:'polygonize',geojson:fc(square,{value:2})}).client.rasterReport(scope,'polygonize',source,2,undefined,signal);
  assert.equal(polys.geojson.features[0].properties.value,2);
  await fails('streams',{method:'streams',geojson:{type:'Feature',features:[]}});
  await fails('streams',{method:'streams',geojson:fc(square,{})});
  await fails('streams',{method:'streams',geojson:fc({type:'LineString',coordinates:[[200,10],[201,10]]},{})});
  await fails('polygonize',{method:'polygonize',geojson:fc(square,{})});
  await fails('polygonize',{method:'polygonize',geojson:fc(square,{value:null})});
  await assert.rejects(server(profile).client.rasterReport({...scope,projectId:'other'},'profile',source,1,{},signal));
  await assert.rejects(server(profile).client.rasterReport(scope,'profile','not-an-id',1,{},signal));
  await assert.rejects(server(profile).client.rasterReport(scope,'profile',source,0,{},signal));
});
