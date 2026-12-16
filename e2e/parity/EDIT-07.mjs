import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {registerHooks} from 'node:module';
import {project,unproject} from '../../packages/workbench/src/gis/mapGeometry.ts';
const hooks=registerHooks({resolve(name,ctx,next){
  return next(name==='./sketchConstraints'?'./sketchConstraints.ts':name==='./mapGeometry'?'./mapGeometry.ts':name,ctx);
}});
const {body,readResult}=await import('../../packages/workbench/src/gis/cogo.ts');
const {relativeXY,orthoPoint,gridEndpoint,gridReading,constrain}=await import('../../packages/workbench/src/gis/sketchConstraints.ts');
hooks.deregister();

test('projected delta keeps sign at high latitude and rejects invalid projected positions',()=>{
  const origin=[108,72];
  const [x,y]=project(origin),[u,v]=project(relativeXY(origin,-550.25,1150));
  assert.ok(Math.abs(u-x+550.25)<1e-5&&Math.abs(v-y-1150)<1e-5);
  assert.equal(relativeXY([180,0],1,0),null);
  assert.equal(relativeXY(origin,NaN,0),null);
});
test('relative coordinates, temporary continuation line and undo do not change the layer',async t=>{
  const {page,button}=await session(t);
  await button('Đo khoảng cách').click();
  const panel=page.locator('.ovg-advanced'),canvas=page.getByTestId('gis-map-canvas');
  const vertices=canvas.locator('[data-vertex-index]');
  const field=name=>panel.getByLabel(name,{exact:true});
  const add=button('Thêm đỉnh theo thông số');
  await expect(button('Tọa độ tương đối')).toBeDisabled();
  await field('X').fill('108,44');await field('Y').fill('11.941');
  await add.click();
  await button('Tọa độ tương đối').click();
  await field('ΔX').fill('-100,5');
  await expect(add).toBeDisabled();
  await field('ΔY').fill('25');
  await field('ΔY').press('Enter');
  await expect(vertices).toHaveCount(2);
  await button('Đường dựng').click();
  await canvas.hover({position:{x:240,y:240}});
  await expect(canvas.locator('.ovg-construction')).toHaveCount(1);
  await expect(vertices).toHaveCount(2);
  await button('Đường dựng').click();
  await expect(canvas.locator('.ovg-construction')).toHaveCount(0);
  await button('Hoàn tác đỉnh').click();await expect(vertices).toHaveCount(1);
  await button('Làm lại đỉnh').click();await expect(vertices).toHaveCount(2);
  await canvas.press('x');
  await expect(field('X')).toBeFocused();
  await expect(field('X')).toHaveValue('');
});

test('ORTHO from 0c49d376 chooses local axes at latitude, independent of rotation',()=>{
  assert.deepEqual(orthoPoint([2,1],[0,0]),[2,0]);
  assert.deepEqual(orthoPoint([2,76],[0,75]),[0,76]);
  assert.deepEqual(orthoPoint([-1,-1],[0,0]),[-1,0]);
  assert.deepEqual(orthoPoint([5,1]),[5,1]);
});
test('COGO validates operation, bounds, preview contract, and point priority outcomes',()=>{
  assert.throws(()=>body('traverse',{ax:'',ay:'1',distance:'2',angle:'30'},[]));
  assert.throws(()=>body('offset',{ax:'0',ay:'0',bx:'0',by:'0',offset:'10'},[]));
  assert.throws(()=>body('snap',{targetx:'1',targety:'0',tolerance:'-1'},[]));
  assert.throws(()=>body('traverse',{ax:'0',ay:'-1000000001',distance:'5',angle:'1'},[]));
  const common={coordinate_reference:'unreferenced_planar_input',units:'input_coordinate_units',published:false,survey_grade:false};
  for(const kind of ['vertex','midpoint','perpendicular']){
    const result={...common,snapped:true,kind,distance:1,point:[5,6]};
    assert.deepEqual(readResult('snap',result).points[0][1],[5,6]);
    for(const other of [{published:true},{survey_grade:true},{point:[Infinity,0]},{units:'m'},{kind:'other'}])
      assert.throws(()=>readResult('snap',{...result,...other}));
  }
  assert.match(readResult('intersection',{...common,parallel:true,intersects:false,point:null,within_segments:false}).message,/Song song/);
  assert.match(readResult('snap',{...common,snapped:false,kind:'none',point:[5,6],distance:null}).message,/Không có điểm/);
});
for(const role of ['editor','reader'])test('EDIT-07 · ORTHO preview, commit, undo, typed coordinates, snap and rotation · '+role,async t=>{
  const {page,find,button,service,open}=await session(t);
  if(role==='reader'){
    service.readOnly=true;
    service.layers[0].wire.capabilities.find(c=>c.name==='edit').actor_authorized=false;
    await open();
    await expect(button('Lớp mới')).toBeDisabled();
  }
  const ortho=button('Khóa trục ORTHO');
  await expect(ortho).toHaveAttribute('aria-pressed','false');
  await button('Biên tập').click();
  await page.getByRole('menuitem',{name:/Bật khóa trục ORTHO/}).click();
  await expect(ortho).toHaveAttribute('aria-pressed','true');
  await expect((await find('ORTHO')).first()).toHaveAttribute('data-command','gis:edit.ortho');
  await page.keyboard.press('Enter');
  await expect(ortho).toHaveAttribute('aria-pressed','false');
  await ortho.click();
  await button('Đo khoảng cách').click();
  const canvas=page.getByTestId('gis-map-canvas');
  const vertices=canvas.locator('[data-vertex-index]');
  const points=()=>vertices.evaluateAll(nodes=>nodes.map(c=>[+c.getAttribute('cx'),+c.getAttribute('cy')]));
  await canvas.click({position:{x:220,y:210}});
  await canvas.hover({position:{x:420,y:255}});
  const guide=canvas.locator('.ovg-map-guide');
  // Horizontal SVG lines have zero bounding-box height. Check their actual stroke and path.
  await expect(guide).toHaveAttribute('d',/^M[\d.]+ [\d.]+L/);
  await expect(guide).toHaveCSS('visibility','visible');
  await expect(guide).not.toHaveCSS('stroke','none');
  assert.ok(await guide.evaluate(el=>el.getTotalLength()>195&&parseFloat(getComputedStyle(el).strokeWidth)>0));
  const end=()=>guide.evaluate(el=>{const p=el.getPointAtLength(el.getTotalLength());return [p.x,p.y]});
  const before=await end();
  await canvas.click({position:{x:420,y:255}});
  await expect(vertices).toHaveCount(2);
  const [a,b]=await points();
  assert.ok(Math.abs(a[1]-b[1])<.01&&Math.abs(a[0]-b[0])>195);
  assert.ok(Math.hypot(b[0]-before[0],b[1]-before[1])<.05);
  await canvas.click({position:{x:450,y:350}});
  await expect(vertices).toHaveCount(3);
  assert.ok(Math.abs((await points())[2][0]-b[0])<.01);
  await button('Hoàn tác đỉnh').click();await expect(vertices).toHaveCount(2);
  await button('Làm lại đỉnh').click();await expect(vertices).toHaveCount(3);
  await button('Thiết lập bắt dính').click();
  const snap=page.locator('.ovg-snap-settings');
  await snap.getByLabel('Bật bắt dính').check();
  await snap.getByLabel('Điểm bắt').selectOption('midpoint');
  await snap.getByLabel('Bắt vào nét đang vẽ').check();
  await page.locator('.ovf-dock-tab').filter({hasText:'Thiết lập bắt dính'}).locator('button').last().click();
  await canvas.hover({position:{x:320,y:210}});
  await expect(canvas.locator('.ovg-snap[data-kind=midpoint]')).toBeVisible();
  await canvas.click({position:{x:320,y:210}});
  await expect(vertices).toHaveCount(4);
  const fourth=(await points())[3];
  assert.ok(Math.abs(fourth[0]-(a[0]+b[0])/2)<.05&&Math.abs(fourth[1]-a[1])<.05);
  await button('Bắt dính đỉnh').click();
  await canvas.press(']');
  await expect(canvas).toHaveAttribute('data-bearing','15');
  await canvas.hover({position:{x:470,y:212}});
  const rotated=await end();
  await canvas.click({position:{x:470,y:212}});
  await expect(vertices).toHaveCount(5);
  const [,,,d,e]=await points();
  assert.ok(Math.hypot(e[0]-rotated[0],e[1]-rotated[1])<.05);
  const angle=Math.atan2(e[1]-d[1],e[0]-d[0])*180/Math.PI;
  assert.ok(Math.abs(Math.sin(2*(Math.abs(angle)-15)*Math.PI/180))<.001);
  await canvas.press('n');
  await button('Tọa độ tương đối').click();
  for(const name of ['ΔX','ΔY'])await page.locator('.ovg-advanced').getByLabel(name,{exact:true}).fill('80');
  await button('Thêm đỉnh theo thông số').click();
  await expect(vertices).toHaveCount(6);
  const last=await points();
  assert.ok(Math.abs(last[5][0]-last[4][0])>.01&&Math.abs(last[5][1]-last[4][1])>.01);
  await expect(ortho).toHaveAttribute('aria-pressed','true');
});

for(const role of ['reader','editor'])test('EDIT-07 · COGO four previews, CSRF, cancel, refusal and expired session · '+role,async t=>{
  const {page,button,find,service,open}=await session(t);
  if(role==='reader'){
    service.readOnly=true;service.layers[0].wire.capabilities.find(c=>c.name==='edit').actor_authorized=false;await open();
    await expect(button('Lớp mới')).toBeDisabled();
  }
  const base={coordinate_reference:'unreferenced_planar_input',units:'input_coordinate_units',survey_grade:false,published:false};
  const replies={
    traverse:{operation:'traverse',endpoint:[103.5,200],delta:[3,0],distance:3,azimuth_degrees:90},
    intersection:{parallel:false,intersects:true,within_segments:false,point:[4,0]},
    offset:{operation:'parallel_offset',offset_distance:-2,segment:[[0,2],[3,2]]},
    snap:{snapped:true,distance:0,kind:'vertex',point:[7,8]}
  };
  const calls=[];
  let denied=0,delay=false,release;
  await page.route('**/cad/precision/*',async r=>{
    const req=r.request(),op=req.url().split('/').at(-1);
    calls.push({path:new URL(req.url()).pathname,op,body:req.postDataJSON(),method:req.method(),csrf:req.headers()['x-openvietgis-csrf']});
    if(delay)await new Promise(resolve=>{release=resolve});
    await r.fulfill(denied?{status:denied,json:{}}:{json:{...base,...replies[op]}}).catch(()=>{});
  });
  const dialog=page.getByRole('dialog',{name:'Tính tọa độ COGO'}),output=dialog.locator('output');
  const fill=async values=>{
    const fields=dialog.locator('input');
    await expect(fields).toHaveCount(values.length);
    for(const [i,v] of values.entries())await fields.nth(i).fill(String(v));
  };
  await button('Xử lý').click();
  await page.getByRole('menuitem',{name:'Tính tọa độ COGO'}).click();
  await expect(dialog).toBeVisible();
  await button('Tính').click();await expect(dialog.getByRole('alert')).toBeVisible();assert.equal(calls.length,0);
  await fill(['100,5',200,3,90]);await button('Tính').click();
  await expect(output).toContainText('103.5');
  assert.deepEqual(calls[0].body,{origin:[100.5,200],distance:3,azimuth_degrees:90});
  await button('Giao điểm').click();await expect(output).toHaveCount(0);
  await fill([0,0,3,0,4,-1,4,1]);await button('Tính').click();
  await expect(output).toContainText('phần kéo dài');
  assert.deepEqual(calls[1].body,{seg_a:[[0,0],[3,0]],seg_b:[[4,-1],[4,1]]});
  await button('Dịch song song').click();await fill([0,0,3,0,-2]);await button('Tính').click();
  await expect(output).toContainText('Y = 2');
  assert.deepEqual(calls[2].body,{segment:[[0,0],[3,0]],offset_distance:-2});
  await dialog.getByRole('button',{name:'Bắt điểm',exact:true}).click();await button('Thêm đoạn').click();
  await fill([7,8,1,0,0,3,0,7,8,10,12]);await button('Tính').click();
  await expect(output).toContainText('Đỉnh');
  assert.deepEqual(calls[3].body,{target:[7,8],tolerance:1,segments:[[[0,0],[3,0]],[[7,8],[10,12]]]});
  assert.deepEqual(calls.map(c=>c.op),Object.keys(replies));
  for(const c of calls){
    const p=service.projects[0];
    assert.equal(c.path,'/gis/api/v1/organizations/'+p.organization_id+'/projects/'+p.id+'/cad/precision/'+c.op);
    assert.equal(c.method,'POST');assert.equal(c.csrf,'csrf-local-gis-test');
  }
  await button('Bỏ đoạn 1').click();await expect(output).toHaveCount(0);
  await button('Đóng COGO').click();
  await expect((await find('COGO')).first()).toHaveAttribute('data-command','gis:workspace.cogo');
  await page.keyboard.press('Enter');
  await fill(['100,5',200,3,90]);
  delay=true;await button('Tính').click();
  await expect.poll(()=>!!release).toBe(true);
  await dialog.locator('input').first().fill('501');
  delay=false;release();
  await expect(button('Tính')).toBeEnabled();
  denied=403;await button('Tính').click();
  await expect(dialog.getByRole('alert')).toContainText('Không có quyền');
  await expect(dialog.locator('input').first()).toHaveValue('');
  await expect(output).toHaveCount(0);
  denied=401;await fill([2,3,4,5]);await button('Tính').click();
  await expect(dialog).toHaveCount(0);
});

test('EDIT-07 · QgsCadUtils 3.44.16 on the nine projected reference cases',()=>{
  const origin=unproject([100,200]),cursor=unproject([107,210]),prior=unproject([100,199]);
  function check(point,expected){
    const [x,y]=project(point);
    assert.ok(Math.hypot(x-expected[0],y-expected[1])<1e-7,JSON.stringify({x,y,expected}));
  }
  check(relativeXY(origin,2,-4),[102,196]);
  for(const [azimuth,distance,expected] of [[0,undefined,[107,200]],[45,undefined,[108.5,208.5]],[90,undefined,[100,210]],
    [180,10,[110,200]],[270,10,[100,210]],[undefined,10,[105.73462344363328,208.1923192051904]]]){
    check(constrain(cursor,{frame:'grid',azimuth,distance},origin),expected);
  }
  check(constrain(cursor,{frame:'relative',azimuth:0},origin,prior),[100,210]);
  check(constrain(cursor,{frame:'relative',azimuth:90},origin,prior),[107,200]);
  assert.equal(constrain(cursor,{frame:'relative',azimuth:0},origin),null);
  const southeast=gridEndpoint(origin,100,-45);
  check(southeast,[100+Math.sqrt(5000),200-Math.sqrt(5000)]);
  assert.ok(Math.abs(gridReading(origin,southeast).azimuth+45)<1e-6);
  assert.equal(constrain(cursor,{frame:'bearing',azimuth:-45},origin),null);
  check(gridEndpoint(origin,10,180),[90,200]);
  check(gridEndpoint(origin,10,90,prior),[90,200]);
  check(constrain(cursor,{frame:'grid',direction:'parallel',distance:2},origin,prior),[100,202]);
  check(constrain(cursor,{frame:'grid',direction:'perpendicular',distance:2},origin,prior),[102,200]);
  const measured=gridReading(origin,gridEndpoint(origin,15,78,prior),prior);
  assert.ok(Math.abs(measured.distance-15)<1e-6&&Math.abs(measured.azimuth-78)<1e-6);
});

test('EDIT-07 · grid and relative directions in the digitizing panel keep typed points',async t=>{
  const {page,button}=await session(t);
  await button('Đo khoảng cách').click();
  const panel=page.locator('.ovg-advanced'),canvas=page.getByTestId('gis-map-canvas');
  const vertices=canvas.locator('[data-vertex-index]');
  const field=name=>panel.getByLabel(name,{exact:true});
  const add=button('Thêm đỉnh theo thông số');
  await field('X').fill('108,44');await field('Y').fill('11.941');await add.click();
  await panel.getByRole('button',{name:'d / α'}).click();
  const frame=field('Quy ước góc');
  await expect(frame).toHaveValue('bearing');
  await expect(frame.locator('option[value="relative"]')).toBeDisabled();
  await frame.selectOption('grid');
  async function segment(direction){
    await field('d (m)').fill('100');await field('α (°)').fill(String(direction));await add.click();
  }
  await canvas.press('d');await expect(field('d (m)')).toBeFocused();
  await field('d (m)').fill('100');await field('d (m)').press('Enter');
  await canvas.press('a');await expect(field('α (°)')).toBeFocused();
  await field('α (°)').fill('-45');await field('α (°)').press('Enter');
  await expect(button('Mở khóa α (°)')).toBeVisible();
  await add.click();
  await expect(vertices).toHaveCount(2);
  const se=await vertices.evaluateAll(nodes=>nodes.map(v=>[+v.getAttribute('cx'),+v.getAttribute('cy')]));
  assert.ok(se[1][0]>se[0][0]&&se[1][1]>se[0][1]&&Math.abs((se[1][0]-se[0][0])-(se[1][1]-se[0][1]))<.01);
  await button('Hoàn tác đỉnh').click();
  await expect(vertices).toHaveCount(1);
  await segment(0);await expect(vertices).toHaveCount(2);
  await frame.selectOption('relative');await segment(90);await expect(vertices).toHaveCount(3);
  const [a,b,c]=await vertices.evaluateAll(nodes=>nodes.map(v=>[+v.getAttribute('cx'),+v.getAttribute('cy')]));
  assert.ok(b[0]>a[0]&&Math.abs(a[1]-b[1])<.01&&Math.abs(c[0]-b[0])<.01&&c[1]<b[1]);
  await field('α (°)').fill('45');await button('Khóa α (°)').click();
  await expect(field('α (°)')).toHaveJSProperty('readOnly',true);
  await frame.selectOption('bearing');
  await expect(field('α (°)')).toHaveValue('');
  await expect(field('α (°)')).toHaveJSProperty('readOnly',false);
  await expect(vertices).toHaveCount(3);
});

test('EDIT-07 · COGO fits desktop, keeps readable contrast and closes on scope loss',async t=>{
  const {page,button,service,open}=await session(t);
  await page.setViewportSize({width:1180,height:740});
  const dialog=page.getByRole('dialog',{name:'Tính tọa độ COGO'});
  for(const [theme,palette] of [['light','classic'],['dark','classic'],['light','rose']]){
    await page.evaluate(([a,b])=>{
      localStorage.setItem('ovf:appearance:v1',a);localStorage.setItem('ovf:palette:v1',b);
    },[theme,palette]);
    await open();
    await button('Xử lý').click();
    await page.getByRole('menuitem',{name:'Tính tọa độ COGO'}).click();
    await expect(dialog.locator('input').first()).toBeFocused();
    await expect(page.locator('body')).toHaveAttribute('arco-theme',theme);
    if(palette!=='classic')await expect(page.locator('html')).toHaveAttribute('data-ovf-palette',palette);
    const stats=await dialog.evaluate(d=>{
      const light=color=>color.match(/\d+/g).slice(0,3).reduce((sum,n,i)=>{
        const c=Number(n)/255;
        return sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
      },0);
      return [d,d.querySelector('input'),d.querySelector('.gis-primary')].map(el=>{
        const style=getComputedStyle(el),fg=light(style.color),bg=light(style.backgroundColor);
        return {bg,ratio:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)};
      });
    });
    assert.equal(stats[0].bg<.25,theme==='dark');
    for(const sample of stats)assert.ok(sample.ratio>=4.5,JSON.stringify(stats));
    const box=await dialog.boundingBox();
    assert.ok(box.height<500&&box.x>=0&&box.y>=0&&box.y+box.height<=740);
    await dialog.getByRole('button',{name:'Bắt điểm',exact:true}).click();
    for(let n=0;n<5;n++)await button('Thêm đoạn').click();
    await expect(button('Tính')).toBeInViewport();
    await expect(button('Đóng COGO')).toBeInViewport();
    assert.ok(await dialog.locator('section').evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollWidth===el.clientWidth));
    if(palette==='rose'){
      await dialog.locator('input').first().fill('119.52');
      service.projects.splice(0);
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('[data-tree-layer]')).toHaveCount(0);
    }else{
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(button('Xử lý')).toBeFocused();
    }
  }
});
test('EDIT-07 · ORTHO in polygon capture, manual X and vertex drag take precedence, cancel writes nothing',async t=>{
  const {page,button,service}=await session(t);
  const row=service.layers[1];
  row.wire.capabilities=structuredClone(service.layers[0].wire.capabilities);
  row.wire.source.kind='manual';row.items=[];row.wire.source.feature_count=0;
  await page.reload();
  await button('Khóa trục ORTHO').click();
  await button('Chỉnh sửa Ranh giới').click();
  const canvas=page.getByTestId('gis-map-canvas');
  const vertices=canvas.locator('[data-vertex-index]');
  const points=()=>vertices.evaluateAll(nodes=>nodes.map(c=>[+c.getAttribute('cx'),+c.getAttribute('cy')]));
  await canvas.click({position:{x:215,y:187}});
  await canvas.click({position:{x:365,y:204}});
  const [a,b]=await points();assert.ok(Math.abs(a[1]-b[1])<.01);
  const x=page.locator('.ovg-advanced').getByLabel('X',{exact:true});
  await canvas.hover({position:{x:450,y:200}});
  const target=await x.getAttribute('placeholder');
  assert.ok(Number.isFinite(Number(target)));
  await x.fill(target);await button('Khóa X').click();
  await canvas.click({position:{x:404,y:320}});
  const last=(await points())[2];assert.ok(Math.abs(last[0]-450)<1&&Math.abs(last[1]-320)<1);
  const box=await canvas.boundingBox();
  await page.mouse.move(box.x+b[0],box.y+b[1]);await page.mouse.down();
  await page.mouse.move(box.x+333,box.y+252,{steps:4});await page.mouse.up();
  const moved=(await points())[1];
  assert.ok(Math.hypot(moved[0]-333,moved[1]-252)<1.5);
  await button('Hủy thao tác').click();
  await expect(vertices).toHaveCount(0);
  assert.equal(service.writes.length,0);
});

test('EDIT-07 · projected axes with independent units retain metre offsets and reject missing origins',()=>{
  const origin=unproject([100,200]),raw=unproject([107,210]);
  const cases=[
    [{x:2,relativeX:true},102,210],
    [{y:-4,relativeY:true},107,196],
    [{x:2,relativeX:true,y:unproject([0,190])[1]},102,190],
    [{x:unproject([108,0])[0],y:-4,relativeY:true},108,196],
  ];
  for(const [locks,x,y] of cases){
    const [a,b]=project(constrain(raw,locks,origin));
    assert.ok(Math.hypot(a-x,b-y)<1e-7);
  }
  for(const lat of [-84,-60,-10,0,11,60,84]){
    let last=[108,lat];
    for(let step=0;step<30;step++){
      const next=constrain(raw,{x:-480.25,y:1120.125,relativeX:true,relativeY:true},last);
      const [a,b]=project(next),[x,y]=project(last);
      assert.ok(Math.hypot(a-x+480.25,b-y-1120.125)<1e-7);
      last=next;
    }
  }
  assert.equal(constrain(raw,{x:1,relativeX:true}),null);
  assert.equal(constrain(raw,{x:2,relativeX:true},[180,0]),null);
  assert.equal(constrain(raw,{x:2,y:90,relativeX:true},origin),null);
  assert.equal(constrain(raw,{x:2,relativeX:true,distance:2},origin),null);
  assert.equal(constrain(raw,{y:Infinity,relativeY:true},origin),null);
});

for(const role of ['editor','reader'])test('EDIT-07 · pointer locks, independent axes, signed angles and redo · '+role,async t=>{
  const {page,button,service,open}=await session(t);
  if(role==='reader'){
    service.readOnly=true;
    service.layers[0].wire.capabilities.find(c=>c.name==='edit').actor_authorized=false;
    await open();
    await expect(button('Lớp mới')).toBeDisabled();
  }
  await button('Đo khoảng cách').click();
  const panel=page.locator('.ovg-advanced'),canvas=page.getByTestId('gis-map-canvas');
  const vertices=canvas.locator('[data-vertex-index]');
  const field=name=>panel.getByLabel(name,{exact:true});
  const pos=()=>vertices.evaluateAll(nodes=>nodes.map(el=>[+el.getAttribute('cx'),+el.getAttribute('cy')]));
  const put=(x,y)=>canvas.click({position:{x,y}});
  const move=(x,y)=>canvas.hover({position:{x,y}});
  const key=k=>canvas.press(k);
  await key('Shift+x');await expect(field('X')).toBeVisible();
  await put(220,220);await move(330,260);
  await key('Control+x');
  await expect(field('X')).toHaveAttribute('readonly','');
  await move(370,280);await key('Control+y');
  await expect(field('Y')).toHaveAttribute('readonly','');
  await expect(vertices).toHaveCount(1);
  await put(410,300);await expect(vertices).toHaveCount(2);
  const locked=(await pos())[1];
  assert.ok(Math.hypot(locked[0]-330,locked[1]-280)<1,JSON.stringify(locked));
  await expect(field('X')).toBeEditable();
  await key('Control+z');await expect(vertices).toHaveCount(1);
  await key('Control+y');await expect(vertices).toHaveCount(2);
  await key('Control+z');await key('Control+Shift+z');await expect(vertices).toHaveCount(2);
  await move(415,201);
  await key('Shift+x');
  await expect(field('ΔX')).toBeEditable();await expect(field('Y')).toBeEditable();
  await key('y');await expect(field('Y')).toBeFocused();
  await field('Y').fill('10.75');
  await key('x');await expect(field('ΔX')).toBeFocused();
  await expect(field('Y')).toHaveValue('10.75');
  await field('Y').fill('');
  await move(415,201);
  await key('Control+x');
  await expect(button('Mở khóa ΔX')).toBeVisible();
  const dx=Number(await field('ΔX').inputValue());
  assert.ok(dx>0);
  await key('Shift+y');await expect(field('ΔY')).toBeEditable();
  assert.equal(Number(await field('ΔX').inputValue()),dx);
  await key('Shift+y');await expect(field('Y')).toBeEditable();
  await button('Giữ khóa').click();
  await put(454,189);await put(420,249);
  await expect(vertices).toHaveCount(4);
  const [,a,b,c]=await pos();
  assert.ok(Math.abs((b[0]-a[0])-(c[0]-b[0]))<.05&&Math.abs(b[0]-415)<1);
  await key('Control+x');await expect(field('ΔX')).toBeEditable();
  await key('Shift+x');await expect(field('X')).toHaveValue('');
  await key('Shift+a');await expect(field('Quy ước góc')).toHaveValue('relative');
  await key('Shift+a');await expect(field('Quy ước góc')).toHaveValue('grid');
  await move(555,328);await key('Control+d');
  await expect(button('Mở khóa d (m)')).toBeVisible();
  const distance=Number(await field('d (m)').inputValue());
  assert.ok(distance>0);
  await key('Control+a');await expect(button('Mở khóa α (°)')).toBeVisible();
  await move(590,358);
  assert.equal(Number(await field('d (m)').inputValue()),distance);
  await key('Control+a');await expect(field('α (°)')).toBeEditable();
  await key('Control+d');await expect(field('d (m)')).toBeEditable();
  await key('x');await field('X').fill('108');
  await field('X').press('Control+a');
  await expect(field('X')).toBeFocused();
  await expect(field('X')).toBeEditable();
  assert.equal(await field('X').evaluate(el=>el.selectionEnd-el.selectionStart),3);
  await canvas.focus();
  for(const opts of [{repeat:true},{isComposing:true}])
    await canvas.dispatchEvent('keydown',{key:'x',ctrlKey:true,bubbles:true,cancelable:true,...opts});
  await expect(field('X')).toBeEditable();
  await page.keyboard.down('Space');
  try{await page.keyboard.press('Control+x')}finally{await page.keyboard.up('Space')}
  await expect(field('X')).toBeEditable();
  await expect(vertices).toHaveCount(4);
  assert.equal(service.writes.length,0);
});
