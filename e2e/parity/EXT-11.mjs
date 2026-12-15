import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {registerHooks} from 'node:module';
import {session} from './session.mjs';
import {gisFixture} from '../gis-fixtures.mjs';
import {GisClient} from '../../packages/workbench/src/gis/api.ts';
import {mapPlane,fromScreen,project} from '../../packages/workbench/src/gis/mapGeometry.ts';
const loader=registerHooks({resolve(name,ctx,next){
  return next(name==='./mapGeometry'?'./mapGeometry.ts':name,ctx);
}});
const {visibleBounds,mergeFeatures,canWindow}=await import('../../packages/workbench/src/gis/mapWindow.ts');
loader.deregister();

test('EXT-11 · projected footprint, zoom, latitude limits and canonical page merge',()=>{
  const size={width:1440,height:750},view={center:project([106,10]),resolution:20};
  const [w,s,e,n]=visibleBounds(view,size,89.4,20);
  const plane=mapPlane(size,89.4,20);
  for(const pixel of [[0,0],[size.width,0],[size.width,size.height],[0,size.height]]){
    const [x,y]=fromScreen(plane.ground(pixel),view,size);
    assert.ok(x>=w&&x<=e&&y>=s&&y<=n);
  }
  const narrow=visibleBounds({...view,resolution:10},size,89.4,20);
  assert.ok(narrow[0]>w&&narrow[2]<e);
  const world=visibleBounds({...view,resolution:500000},size,0,0);
  assert.deepEqual(world,[-180,-85.0511287798066,180,85.0511287798066]);
  for(const n of [1000,1001,50000,50001])assert.equal(canWindow({readable:true,processable:true,windowSource:true,featureCount:n}),n>1000&&n<=50000);
  assert.deepEqual(mergeFeatures([{id:'last'}],[{id:'a'},{id:'last'}]),[{id:'last'},{id:'a'}]);
});

test('EXT-11 · reject stale or foreign geometry before displaying and editing',async()=>{
  const fx=gisFixture(),wire=fx.layers[0].wire,scope={organizationId:wire.organization_id,projectId:wire.project_id};
  let reply;
  const gis=new GisClient(async url=>Response.json(reply??fx.respond(url).json));
  const layer=(await gis.catalog(scope)).layers[0],signal=new AbortController().signal;
  assert.equal(canWindow({...layer,processable:true,featureCount:1201}),false,'manual sources stay on canonical pages');
  const box=[106,10,108,12];
  const context={organization_id:scope.organizationId,project_id:scope.projectId,layer_id:layer.id,source_id:layer.sourceId,
    content_revision:layer.contentRevision,schema_revision:layer.schemaRevision,geometry_included:true,response_crs:{code:4326}};
  for(const key of Object.keys(context)){
    reply={context:{...context,[key]:null},state:'available',bounds:box,items:[],complete:true,limitation:null,feature:fx.layers[0].items[0]};
    await assert.rejects(gis.displayExtent(scope,layer,signal),e=>e.status===502);
    await assert.rejects(gis.viewport(scope,layer,box,signal),e=>e.status===502);
    await assert.rejects(gis.original(scope,layer,'a',signal),e=>e.status===502);
  }
  reply={context,feature:fx.layers[0].items[0]};
  await assert.rejects(gis.original(scope,layer,'b',signal),e=>e.status===502);
  await assert.rejects(gis.original(scope,layer,'../',signal),e=>e.status===502);
  await assert.rejects(gis.viewport(scope,layer,[180,20,181,21],signal),e=>e.status===502);
});

test('EXT-11 · stale pan, viewport-only point, original attributes, permission revocation',async t=>{
  const {service,page,open,button}=await session(t);
  const {wire,items}=service.layers[0],source=wire.source;
  const context={organization_id:wire.organization_id,project_id:wire.project_id,layer_id:wire.id,source_id:source.id,
    content_revision:source.content_revision,schema_revision:source.schema_revision,geometry_included:true,response_crs:source.stored_crs};
  const point={feature_id:'z-last',attributes:{name:'Trạm cuối'},geometry_state:'present',
    geometry:{type:'Point',coordinates:[108.4415,11.9405]}};
  while(items.length<1200)items.push({...items[0],feature_id:'m'+String(items.length).padStart(4,'0')});
  items.push(point);source.kind='derived_processing';source.feature_count=items.length;
  let permit=true,reads=0,extents=0,originals=0,release;
  const waiting=new Promise(r=>{release=r});
  const route='**/layers/'+wire.id+'/';
  await page.route(route+'display-extent?*',r=>{
    extents++;return r.fulfill({json:{context,state:'available',bounds:[108.43,11.93,108.453,11.951]}});
  });
  await page.route(route+'viewport?*',async r=>{
    const query=new URL(r.request().url()).searchParams;
    assert.equal(query.get('content_revision'),source.content_revision);
    assert.equal(query.get('schema_revision'),source.schema_revision);
    assert.equal(query.get('limit'),'1000');
    assert.ok(Number(query.get('east'))>Number(query.get('west')));
    const first=++reads===1;
    if(first)await waiting;
    if(!permit)return r.fulfill({status:403,json:{}});
    return r.fulfill({json:{context,complete:true,limitation:null,items:[{
      feature_id:first?'obsolete':point.feature_id,geometry:{...point.geometry,coordinate_reference:source.stored_crs}
    }]}}).catch(()=>{});
  });
  await page.route(route+'features/z-last?*',r=>{
    originals++;return r.fulfill({json:{context,feature:point}});
  });
  await page.addInitScript(()=>{
    const orig=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...rest){
      return type.startsWith('webgl')?null:orig.call(this,type,...rest);
    };
  });
  await open();
  const canvas=page.getByTestId('gis-map-canvas');
  try{
    await expect.poll(()=>reads).toBeGreaterThan(0);
    await canvas.press('ArrowLeft');
    await expect.poll(()=>reads).toBeGreaterThan(1);
  }finally{release()}
  const dot=canvas.locator('[data-feature-id=z-last]');
  await expect(dot).toHaveAttribute('data-preview','true');
  await expect(canvas.locator('[data-feature-id=obsolete]')).toHaveCount(0);
  assert.equal(originals,0);assert.ok(extents>0);
  const b=await dot.boundingBox();
  await page.mouse.click(b.x+b.width/2,b.y+b.height/2);
  await expect(page.locator('.gis-inspect h3')).toHaveText('Trạm cuối');
  assert.equal(originals,1);
  await expect(dot).not.toHaveAttribute('data-preview','true');
  await button('Sửa thuộc tính').click();
  const dialog=page.getByRole('dialog',{name:'Sửa thuộc tính'});
  await expect(dialog.getByLabel(/^Tên/)).toHaveValue('Trạm cuối');
  await dialog.getByRole('button',{name:'Hủy',exact:true}).click();
  permit=false;
  await canvas.press('ArrowRight');
  await expect(dot).toHaveCount(0);
  await expect(canvas.locator('[data-layer-id="'+wire.id+'"]')).toHaveCount(0);
});
