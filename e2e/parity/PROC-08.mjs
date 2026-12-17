import test from 'node:test';
import assert from 'node:assert/strict';
import {GisClient} from '../../packages/workbench/src/gis/api.ts';
import {fromVector,methods,rasterForm} from '../../packages/workbench/src/gis/raster.ts';

const id=()=>crypto.randomUUID();
const a={id:id(),output_bands:3},b={id:id(),output_bands:1};
const source={type:'Polygon',coordinates:[[[1,1],[3,1],[3,3],[1,1]],[[2,1.3],[2.3,1.6],[2.3,1.3],[2,1.3]]]};
function form(method,values={}){
  const data=new FormData();
  for(const [k,v] of Object.entries({name:'Kết quả',method,source_id:a.id,band_a:1,band_b:2,band_c:3,
    factor:2,resampling:'bilinear',formula:'B-A',azimuth:315,altitude:45,level:20,deadband:0,epsg:3857,
    classes:'0 10 1',observer:2,target:0,distance:100,snap:2,x:106,y:10,...values}))data.set(k,String(v));
  return rasterForm(data,undefined,source,[a,b]);
}
test('PROC-08 · method-specific plans, no stale parameters, validate bands and clip interior',()=>{
  // interpolate and rasterize read a vector layer; gis-raster.test.mjs covers their forms.
  for(const name of Object.keys(methods).filter(name=>!fromVector(name))){
    const req=form(name,name==='mosaic'?{second_id:b.id,band_b:1}:{});
    assert.equal(req.get('method'),name);assert.equal(req.get('source_id'),a.id);
    assert.equal(req.has('formula'),name==='calculator');assert.equal(req.has('factor'),name==='resample');
  }
  assert.equal(JSON.parse(form('clip').get('clip_geojson')).coordinates.length,2);
  assert.throws(()=>form('mosaic'));assert.throws(()=>form('rgb',{third_id:b.id}));
  assert.throws(()=>form('ndvi',{source_id:id()}));assert.throws(()=>form('resample',{factor:0}));
  assert.throws(()=>form('reclassify',{classes:'9 1 0'}));
});
test('PROC-08 · CSRF gated multipart and no silent retries after lost write',async()=>{
  let attempts=0;
  const gis=new GisClient(async(path,opts)=>{
    if(path.endsWith('/auth/csrf'))return Response.json({token:'project'});
    attempts++;assert.ok(path.endsWith('/raster/layers'));
    assert.equal(opts.headers['X-OpenVietGIS-CSRF'],'project');assert.equal(opts.headers['Content-Type'],undefined);
    assert.ok(opts.body instanceof FormData);throw Error('lost');
  });
  await assert.rejects(gis.computeRaster({organizationId:id(),projectId:id()},'layers',form('rgb'),new AbortController().signal),/lost/);
  assert.equal(attempts,1);
});
