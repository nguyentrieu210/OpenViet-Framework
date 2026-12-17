import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

const merc=([lon,lat])=>[lon*Math.PI/180*6378137,6378137*Math.asinh(Math.tan(lat*Math.PI/180))];
const mercator=c=>typeof c[0]==='number'?merc(c):c.map(mercator);
// 1×1 PNG tile; the route under test only checks type and size.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');

test('COLLAB-02 · reference by version, typed refusals, map identify with links, GIS and raster under the drawing, read only',async t=>{
  const {page,button,service}=await session(t);
  const id=crypto.randomUUID(),doc={id,filename:'Thửa.dxf',format:'dxf',version:1,sha256:'a'.repeat(64)};
  const T=merc([108.438,11.942]),wire=service.layers[0].wire;
  let mismatch=true,revoked=false;
  const ref={ok:true,survey_grade:false,document_id:id,version:1,crs_code:3857,read_only:true,declared_insunits:6,entity_counts:{POINT:2},
    placement:{crs_code:3857,algorithm:'similarity-grid-2d-v1',survey_grade:false,units:'meter',scale:1,rotation_radians:0,
      origin_m:[0,0],translation:T,rmse_grid_m:0,cad_document_id:id,cad_document_version:1},
    features:[0,1].map(i=>({handle:'A'+i,entity:'POINT',layer:'Khảo sát',geometry:{type:'Point',coordinates:[T[0]+i*10,T[1]]}}))};
  const link={document_id:id,version:1,filename:doc.filename,source_id:wire.source.id,layer_id:wire.id,feature_id:'a',handle:'A1',layer_name:wire.name,
    original_revision:true,conversion_id:crypto.randomUUID(),content_revision:wire.source.content_revision,schema_revision:wire.source.schema_revision};
  const raster={id:crypto.randomUUID(),name:'Ảnh nền',method:'band',width:10,height:10,epsg:3857,bands:1,
    stats:{valid:100,nodata:0,min:0,max:1,mean:.5,std:.1},bounds:[108.43,11.93,108.45,11.95],legend:[0,1],maxzoom:18,tile_count:4,byte_size:1024};
  for(const {wire:w} of service.layers)w.capabilities.push({name:'render',available:true,actor_authorized:true,technical_supported:true,required_permission:'project.read'});
  const requests=[];
  page.on('request',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/gis/api/'))requests.push(r.method()+' '+u.pathname)});
  await page.route('**/cad/documents**',r=>r.fulfill(revoked?{status:403,json:{}}:{json:{items:[doc]}}));
  await page.route('**/cad/documents/*/versions/1/reference',r=>{
    assert.equal(r.request().method(),'POST');
    const {georef}=r.request().postDataJSON();
    if(!georef)return r.fulfill({status:409,json:{code:'CAD_PLACEMENT_REQUIRED'}});
    assert.equal(georef.controls.length,3);
    return r.fulfill({json:{...ref,sha256:mismatch?'f'.repeat(64):doc.sha256}});
  });
  await page.route(u=>u.pathname.endsWith('/versions/1/links'),r=>
    r.fulfill({json:{items:new URL(r.request().url()).searchParams.get('handle')==='A1'?[link]:[]}}));
  await page.route(u=>u.pathname.endsWith('/features')&&u.searchParams.get('response_crs')==='3857',r=>{
    const u=new URL(r.request().url()),entry=service.layers.find(l=>u.pathname.includes('/layers/'+l.wire.id+'/')),s=entry.wire.source;
    if(u.searchParams.get('content_revision')!==s.content_revision)return r.fulfill({status:409,json:{code:'STALE_READ_PIN'}});
    return r.fulfill({json:{context:{organization_id:s.organization_id,project_id:s.project_id,layer_id:entry.wire.id,source_id:s.id,
      content_revision:s.content_revision,schema_revision:s.schema_revision,geometry_included:true,response_crs:{code:3857},transformation:null},
      items:entry.items.map(f=>({...f,geometry:{type:f.geometry.type,coordinates:mercator(f.geometry.coordinates)}})),next_after_feature_id:null}});
  });
  await page.route(u=>u.pathname.endsWith('/raster/layers'),r=>r.fulfill({json:{items:[raster]}}));
  await page.route(u=>/\/raster\/layers\/[^/]+\/tiles\/\d+\/\d+\/\d+\.png$/.test(u.pathname),r=>r.fulfill({body:png,contentType:'image/png'}));

  const map=page.getByTestId('gis-map-canvas');
  await map.evaluate(e=>{e.probe='same-canvas'});
  const camera=async()=>[await map.getAttribute('data-center'),await map.getAttribute('data-resolution')];
  // A camera the user set, not the initial fit that follows the canvas size.
  const fitted=await camera();
  await map.press('+');
  await expect.poll(camera).not.toEqual(fitted);
  // FR-006: an unsaved GIS sketch survives opening and closing the panel.
  const vertices=map.locator('[data-vertex-index]');
  const sketch=async()=>{
    await page.locator('.gis-layer button[title="'+wire.name+'"]').click();
    await button('Vẽ đối tượng').click();await page.getByLabel('Chốt nhanh').uncheck();
    await map.click({position:{x:234,y:211}});await expect(vertices).toHaveCount(1);
  };
  await sketch();
  let before=await camera();
  await button('Xem').click();await page.getByRole('menuitem',{name:'Tham chiếu CAD'}).click();
  const box=page.locator('.ovg-ref-form'),cad=page.locator('[data-cad-version]');
  await expect(box).toBeVisible();
  assert.deepEqual(await camera(),before,'opening the panel keeps the map camera');
  await expect(vertices).toHaveCount(1);
  const a=await map.boundingBox(),b=await box.boundingBox();
  assert.ok(a.x+a.width<=b.x+1||b.x+b.width<=a.x+1||a.y+a.height<=b.y+1||b.y+b.height<=a.y+1,'map and reference panel overlap');
  await map.press('Escape');await expect(vertices).toHaveCount(0);

  // FR-002: a missing placement and a changed SHA-256 are different refusals.
  await button('Hiện trên bản đồ').click();await expect(box).toContainText('Bản vẽ chưa có phép đặt đã duyệt');
  await box.getByLabel('Đặt bằng điểm khống chế').check();
  await box.getByLabel('Điểm khống chế CAD').fill(`0 0 ${T[0]} ${T[1]}\n10 0 ${T[0]+10} ${T[1]}\n0 10 ${T[0]} ${T[1]+10}`);
  await button('Hiện trên bản đồ').click();await expect(box).toContainText('Bản tham chiếu đã thay đổi');
  await expect(cad).toHaveCount(0);mismatch=false;
  await button('Hiện trên bản đồ').click();await expect(cad).toHaveCount(1);
  await expect(box).toContainText('EPSG:3857 chỉ để hiển thị, không đo');
  await box.getByLabel('Phần tử CAD').selectOption('A0');
  await expect(box).toContainText('X 0.000 Y 0.000');

  // FR-003: a click on the map overlay identifies the CAD element and reads its links, the map keeps the click.
  const dot=await page.locator('[data-cad-handle="A1"] circle').boundingBox();
  await page.mouse.click(dot.x+dot.width/2,dot.y+dot.height/2);
  await expect(box).toContainText('Handle A1 · lớp Khảo sát · POINT');
  // The select tool also got the click and chose the boundary polygon under the element.
  await expect(page.locator('.gis-layer[data-active=true] strong')).toHaveText(service.layers[1].wire.name);
  await expect(box.getByRole('list',{name:'Liên kết CAD và GIS'})).toContainText(wire.name+' · a');
  await button('Ẩn lớp phủ').click();await expect(cad).toHaveCount(0);
  await button('Hiện lớp phủ').click();await expect(cad).toHaveCount(1);

  // FR-004, FR-005: one project layer and raster tiles drawn under the drawing.
  await box.getByLabel('Lớp GIS dưới bản vẽ').selectOption({label:wire.name});
  await button('Vẽ dưới bản vẽ').click();
  await expect(box.locator('[data-gis-layer="'+wire.id+'"] > g')).toHaveCount(2);
  await button('Nền raster…').click();
  await box.getByLabel('Nền raster').selectOption({label:'Ảnh nền'});
  await expect(box.locator('[data-raster-underlay] image')).not.toHaveCount(0);
  const order=await box.locator('.ovg-ref-model > g').evaluateAll(gs=>gs.map(g=>g.hasAttribute('data-raster-underlay')?'raster':g.hasAttribute('data-gis-layer')?'gis':'cad'));
  assert.deepEqual([...new Set(order)],['raster','gis','cad'],'raster and GIS paint before the drawing');
  const pin=wire.source.content_revision,row=box.locator('[data-gis-underlay="'+wire.id+'"]');
  wire.source.content_revision='9'.repeat(64);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(row).toContainText('· cũ');
  await button('Làm mới '+wire.name).click();
  await expect(row).not.toContainText('· cũ');await expect(row).toContainText('(2)');
  wire.source.content_revision=pin;

  // Session renewal on focus is sign-in state, not a data write.
  const writes=requests.filter(r=>!r.startsWith('GET ')&&r!=='POST /gis/api/v1/session/start');
  assert.ok(writes.length&&writes.every(r=>/^POST \/gis\/api\/v1\/organizations\/[^/]+\/projects\/[^/]+\/cad\/documents\/[^/]+\/versions\/1\/reference$/.test(r)),writes.join('\n'));
  assert.ok(requests.some(r=>/\/versions\/1\/links$/.test(r)),'links read through the version route');

  revoked=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(cad).toHaveCount(0);await expect(box).not.toContainText('Thửa.dxf');
  await sketch();
  before=await camera();
  await page.locator('.dv-tab',{hasText:'Tham chiếu CAD'}).locator('.dv-default-tab-action').click();
  await expect(box).toHaveCount(0);
  assert.deepEqual(await camera(),before,'closing the panel keeps the map camera');
  assert.equal(await map.evaluate(e=>e.probe),'same-canvas','the map canvas is not remounted');
  await expect(vertices).toHaveCount(1);
  await map.press('Escape');await expect(vertices).toHaveCount(0);
});
