import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('EDIT-02 · polygon, live cursor, Space, undo, right click and cancel',async t=>{
  const {page,button,service}=await session(t);
  const row=service.layers[1];
  row.wire.capabilities=structuredClone(service.layers[0].wire.capabilities);
  row.wire.source.kind='manual';row.items=[];row.wire.source.feature_count=0;
  await page.reload();
  await button('Chỉnh sửa Ranh giới').click();
  const c=page.getByTestId('gis-map-canvas'),editor=page.locator('.ovg-map-editor');
  const put=(x,y,button='left')=>c.click({position:{x,y},button});
  await put(200,200);await put(435,210);await put(415,390,'right');
  await expect(editor).toContainText('Chọn thêm 1 điểm');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await c.hover({position:{x:408,y:380}});
  await expect(c.locator('.ovg-measure-tags')).toContainText('Dự kiến');
  await put(415,390);
  await expect(editor).toContainText('Diện tích');
  await expect(editor).toContainText('Chu vi');
  const summary=await editor.locator('b').innerText();
  const center=await c.getAttribute('data-center');
  await page.keyboard.down('Space');
  await c.hover({position:{x:458,y:401}});
  await expect(c).not.toHaveAttribute('data-center',center);
  await page.mouse.down();await page.mouse.move(750,424,{steps:3});await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(editor).toContainText('3 đỉnh');
  await expect(editor.locator('b')).toHaveText(summary);
  await c.press('Control+z');await expect(editor).toContainText('2 đỉnh');
  await c.press('Control+y');await expect(editor.locator('b')).toHaveText(summary);
  const box=await c.boundingBox();
  await page.mouse.move(box.x+230,box.y+210);await page.mouse.down({button:'right'});
  await page.mouse.move(box.x+300,box.y+170,{steps:3});await page.mouse.up({button:'right'});
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await put(336,317,'right');
  const dlg=page.getByRole('dialog',{name:'Đối tượng mới'});
  await expect(dlg).toBeVisible();
  const gap=await dlg.evaluate(el=>el.getBoundingClientRect().bottom-el.querySelector('.gis-actions').getBoundingClientRect().bottom);
  assert.ok(gap<4,'unnecessary space after the footer: '+gap);
  await expect(dlg.locator('.ovg-facts')).toHaveText(summary);
  await expect(dlg.locator('details small')).not.toBeVisible();
  await expect(page.locator('.gis-inspect form')).toHaveCount(0);
  await dlg.getByRole('button',{name:'Lưu thay đổi'}).click();
  await expect(dlg).toBeVisible();
  const name=dlg.getByLabel(/^Tên/);
  await name.fill('Lô');await name.press('Space');await name.press('A');
  await expect(name).toHaveValue('Lô A');
  await name.press('Escape');await expect(dlg).toHaveCount(0);
  assert.equal(service.writes.length,0);
});

test('EDIT-02 · point, line, crossed polygon and frozen measure',async t=>{
  const {page,button,service}=await session(t);
  const c=page.getByTestId('gis-map-canvas');
  const click=(x,y,button='left')=>c.click({button,position:{x,y}});
  await button('Chỉnh sửa Điểm khảo sát').click();
  await click(210,200);await expect(page.getByRole('dialog',{name:'Đối tượng mới'})).toBeVisible();
  await expect(page.locator('dialog .ovg-facts')).toContainText('°');
  await page.keyboard.press('Escape');
  const row=service.layers[0];
  row.wire.source.schema={...row.wire.source.schema,geometry_family:'LineString'};
  row.items=[];row.wire.source.feature_count=0;
  await page.reload();
  await button('Chỉnh sửa Điểm khảo sát').click();
  await click(230,220);await click(424,290);await click(432,308,'right');
  await expect(page.locator('dialog .ovg-facts')).toContainText('Dài ≈');
  await page.keyboard.press('Escape');
  await button('Đo diện tích').click();
  for(const [x,y] of [[190,190],[440,410],[432,210],[200,380]])await click(x,y);
  await click(230,226,'right');
  const result=page.getByTestId('gis-measurement');
  await expect(result).toContainText('Kiểm tra');
  await c.press('Control+z');await click(222,230,'right');
  await expect(result).toContainText('Đã chốt');
  const value=await result.innerText();
  await click(245,310);
  assert.equal(await result.innerText(),value);
  await button('Đo lại').click();
  await expect(result).toContainText('Chọn thêm 3 điểm');
});

test('EDIT-02 · vertex history commands vanish with the draft and never write data',async t=>{
  const {page,button,find}=await session(t);
  const undo=button('Hoàn tác nét vẽ'),redo=button('Làm lại nét vẽ');
  await expect(undo).toBeDisabled();await expect(redo).toBeDisabled();
  await button('Đo khoảng cách').click();
  const canvas=page.getByTestId('gis-map-canvas'),v=canvas.locator('[data-vertex-index]');
  for(const x of [160,260,360])await canvas.click({position:{x,y:260}});
  await expect(v).toHaveCount(3);
  await expect(undo).toBeEnabled();
  await expect((await find('UNDO')).first()).toHaveAttribute('data-command','gis:edit.undo');
  await page.keyboard.press('Enter');await expect(v).toHaveCount(2);
  await expect(redo).toBeEnabled();
  await button('Biên tập').click();
  await page.getByRole('menuitem',{name:'Làm lại nét vẽ'}).click();
  await expect(v).toHaveCount(3);await expect(redo).toBeDisabled();
  await undo.click();await expect(v).toHaveCount(2);
  await expect((await find('REDO')).first()).toHaveAttribute('data-command','gis:edit.redo');
  await page.keyboard.press('Enter');await expect(v).toHaveCount(3);
  await canvas.press('Escape');
  await expect(undo).toBeDisabled();await expect(redo).toBeDisabled();
});

test('EDIT-02 · T167 Flycam, capture on the toolbar only, object selection, clipboard and reload',async t=>{
  const {page,button,service,find}=await session(t);
  const points=service.layers[0];
  points.wire.name='Điểm chụp Flycam';
  points.wire.source.schema.fields=[...points.wire.source.schema.fields,
    {field_id:'notes',name:'Ghi chú',type:'text',nullable:true,ordinal:1},
    {field_id:'height',name:'Độ cao',type:'integer',nullable:true,ordinal:2}];
  Object.assign(points.items[0].attributes,{notes:null,height:0,extra:'not in schema'});
  await page.reload();
  const dock=page.locator('.gis-inspect'),add=page.locator('[data-band="edit"] [data-command="gis:edit.add_point"]');
  const inspect=async()=>{
    await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
    await page.keyboard.press('Enter');
    await expect(dock.locator('h3')).toHaveText('Mốc A');
    await expect(dock.getByText('Thêm đối tượng')).toHaveCount(0);
  };
  await expect(add).toBeEnabled();
  await expect(add).toHaveAttribute('title',/^Thêm điểm/);
  await expect(dock).toHaveCount(0);
  await add.click();
  await page.getByTestId('gis-map-canvas').click({position:{x:230,y:210}});
  await expect(page.getByRole('dialog',{name:'Đối tượng mới'})).toBeVisible();
  await expect(dock).toHaveCount(0);
  await page.keyboard.press('Escape');
  assert.equal(service.writes.length,0);
  await inspect();
  const data=dock.locator('.ovg-feature-values');
  await data.getByLabel('Ẩn trống').check();
  await expect(data.locator('dd')).toHaveText(['Mốc A','0']);
  await data.getByLabel('Tìm thuộc tính').fill('do cao');
  await expect(data.locator('dd')).toHaveText(['0']);
  await data.getByLabel('Tìm thuộc tính').clear();
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText:async text=>{window.fixtureText=text}
  }}));
  await data.locator('summary').click();
  await button('Sao chép FID').click();
  assert.equal(await page.evaluate(()=>window.fixtureText),'a');
  await button('Sao chép thuộc tính JSON').click();
  assert.deepEqual(JSON.parse(await page.evaluate(()=>window.fixtureText)),{name:'Mốc A',height:0});
  await button('Bỏ chọn đối tượng').click();
  await expect(dock).toHaveCount(0);
  await inspect();
  await page.locator('[data-tree-layer]').last().click();
  await expect(dock).toHaveCount(0);
  await expect(button('Vẽ đối tượng')).toBeDisabled();
  await expect(button('Vẽ đối tượng')).toHaveAttribute('title',/^Thêm vùng/);
  await inspect();
  points.wire.capabilities.find(c=>c.name==='export').actor_authorized=false;
  await page.reload();
  await expect(button('Vẽ đối tượng')).toBeVisible();
  await expect(dock).toHaveCount(0);
  await inspect();
  await expect(data.locator('summary')).toHaveCount(0);
});

test('EDIT-02 · T168 keep inspector through post-create refresh until the saved feature arrives',async t=>{
  const {page,button,service}=await session(t,{expectedWrites:1});
  const layer=service.layers[0];
  const dock=page.locator('.gis-inspect');
  await expect(button('Vẽ đối tượng')).toBeEnabled();
  await button('Vẽ đối tượng').click();
  await page.getByTestId('gis-map-canvas').click({position:{x:242,y:168}});
  await expect(page.getByRole('dialog',{name:'Đối tượng mới'})).toBeVisible();
  const dialog=page.getByRole('dialog',{name:'Đối tượng mới'});
  await dialog.getByLabel(/^Tên/).fill('Điểm đã lưu');
  let release;
  const delayed=new Promise(resolve=>{release=resolve});
  await page.route('**/layers/'+layer.wire.id+'/features?*',async route=>{
    await delayed;
    await route.fallback();
  },{times:1});
  try{
    await dialog.getByRole('button',{name:'Lưu thay đổi'}).click();
    await expect(dialog).toHaveCount(0);
    await expect(dock.getByRole('heading',{name:'Điểm đã lưu'})).toBeVisible();
    await button('Đồng bộ ngay').click();
    await expect.poll(()=>service.writes.length).toBe(1);
    await expect(button('Bỏ lô')).toHaveCount(0);
  }finally{release()}
  await expect(dock.getByRole('heading',{name:'Điểm đã lưu'})).toBeVisible();
  await expect(dock.locator('.ovg-facts')).toContainText('°');
  await expect(dock.getByText('Thêm đối tượng')).toHaveCount(0);
  await button('Bỏ chọn đối tượng').click();
  await expect(dock).toHaveCount(0);
  assert.equal(service.writes.length,1);
  assert.equal(service.writes[0].operations.length,1);
  const [op]=service.writes[0].operations;
  assert.equal(op.op_type,'create');
  assert.equal(op.properties.name,'Điểm đã lưu');
});

test('EDIT-02 · T169 only a fresh left click captures a point, manual mode keeps vertex editing',async t=>{
  const {page,button,service}=await session(t);
  const c=page.getByTestId('gis-map-canvas'),dialog=page.getByRole('dialog',{name:'Đối tượng mới'});
  const click=()=>c.click({position:{x:241,y:224}});
  await button('Vẽ đối tượng').click();
  await expect(page.getByLabel('Chốt nhanh')).toBeChecked();
  await expect(button('Áp dụng')).toHaveCount(0);
  await c.focus();
  await page.keyboard.down('Space');
  try{await click()}finally{await page.keyboard.up('Space')}
  await expect(dialog).toHaveCount(0);
  await c.click({button:'right',position:{x:222,y:198}});
  await expect(dialog).toHaveCount(0);
  await click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.ovg-facts')).toContainText('°');
  await page.keyboard.press('Escape');
  await button('Vẽ đối tượng').click();
  await page.getByLabel('Chốt nhanh').uncheck();
  await click();
  await expect(dialog).toHaveCount(0);
  await expect(c.locator('[data-vertex-index]')).toHaveCount(1);
  await button('Áp dụng').click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  assert.equal(service.writes.length,0);
});

for(const [kind,id,label,n] of [['Point','point','điểm',1],['LineString','line','đường',3],['Polygon','polygon','vùng',4]]){
  test('EDIT-02 · GIS real clicks, modal and wire '+kind,async t=>{
    const {service,page,button}=await session(t,{expectedWrites:1});
    const row=service.layers[0];row.wire.name='Điểm chụp Flycam';
    row.wire.source.schema={...row.wire.source.schema,geometry_family:kind};
    row.items=[];row.wire.source.feature_count=0;
    await page.reload();
    const add=page.locator('[data-band="edit"] [data-command="gis:edit.add_'+id+'"]');
    const dialog=page.getByRole('dialog',{name:'Đối tượng mới'}),c=page.getByTestId('gis-map-canvas');
    const dock=page.locator('.gis-inspect');
    const points=[[140,130],[430,130],[430,370],[140,370]].slice(0,n);
    for(const save of [false,true]){
      await expect(add).toHaveAttribute('title',new RegExp('^Thêm '+label));
      await add.click();
      for (const [x,y] of points) await c.click({position:{x,y}});
      if(n>1){
        await expect(dialog).toHaveCount(0);
        await c.click({button:'right',position:{x:200,y:260}});
      }
      await expect(dialog).toBeVisible();await expect(dock).toHaveCount(0);
      assert.equal(service.writes.length,0);
      if(!save){await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);continue}
      await dialog.getByLabel(/^Tên/).fill('Test '+kind);
      await dialog.getByRole('button',{name:'Lưu thay đổi'}).click();
      await expect(dialog).toHaveCount(0);
      await expect(dock.getByRole('heading',{name:'Test '+kind})).toBeVisible();
      await button('Đồng bộ ngay').click();
      await expect.poll(()=>service.writes.length).toBe(1);
      await expect(button('Bỏ lô')).toHaveCount(0);
      await expect(dock.getByText('Thêm đối tượng')).toHaveCount(0);
      const [op]=service.writes[0].operations;
      assert.equal(op.geometry.type,kind);
      const coords=kind==='Polygon'?op.geometry.coordinates[0]:kind==='Point'?[op.geometry.coordinates]:op.geometry.coordinates;
      assert.equal(coords.length,n+(kind==='Polygon'?1:0));
      if(kind==='Polygon')assert.deepEqual(coords[0],coords.at(-1));
      assert.deepEqual(row.items[0].geometry,op.geometry);
    }
    await page.reload();await expect(add).toBeEnabled();await expect(dock).toHaveCount(0);
    assert.equal(service.writes.length,1);
  });
}
test('EDIT-02 · Layer digitizing grant, hidden, local lock, reader and reload',async t=>{
 const {service,page,button}=await session(t);
 const name='Điểm chụp Flycam', layer=service.layers[0];layer.wire.name=name;
 await page.reload();
 const add=page.locator('[data-band="edit"] [data-command="gis:edit.add_point"]');
 const dock=page.locator('.gis-inspect');
 const click=()=>page.locator('[data-tree-layer][title="'+name+'"]').click();
 const lock=button('Khóa chỉnh sửa '+name);
 const show=page.getByLabel('Hiển thị '+name,{exact:true});
 await click();
 await expect(add).toBeEnabled();await expect(dock).toHaveCount(0);
 await lock.click();await expect(add).toBeDisabled();
 await page.reload();await expect(add).toBeDisabled();
 await click();await lock.click();await expect(add).toBeEnabled();
 await show.uncheck();await expect(add).toBeDisabled();
 await show.check();await expect(add).toBeEnabled();
 service.readOnly=true;
 layer.wire.capabilities.find(c=>c.name==='edit').actor_authorized=false;
 await page.reload();await click();await expect(add).toBeDisabled();
 await expect(dock).toHaveCount(0);await expect(page.getByRole('dialog')).toHaveCount(0);
 assert.equal(service.writes.length,0);
});
const start=[108.438,11.942],east=[108.448,11.942],north=[108.448,11.952],west=[108.438,11.952];
const hole=[[1,1],[1,2],[2,2],[2,1],[1,1]],outer=[[0,0],[5,0],[5,5],[0,5],[0,0]];
const island=[[7,7],[8,7],[8,8],[7,8],[7,7]];
async function opened(t,kind,coordinates,expectedWrites=1){
  const {page,service,button,find}=await session(t,{expectedWrites});
  const row=service.layers[0];
  row.wire.source.schema={...row.wire.source.schema,geometry_family:kind};
  row.items=[{...row.items[0],geometry:{type:kind,coordinates}}];
  row.wire.source.feature_count=1;
  const inspect=async()=>{
    await page.reload();
    await expect(page.locator('.gis-layer')).toHaveCount(2);
    await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
    await page.keyboard.press('Enter');
    await expect(page.locator('.gis-inspect h3')).toHaveText('Mốc A');
  };
  await inspect();
  const save=async()=>{
    const modal=page.getByRole('dialog',{name:'Cập nhật hình học'});
    await expect(modal).toBeVisible();
    assert.equal(service.writes.length,0);
    await modal.getByRole('button',{name:'Lưu thay đổi'}).click();
    await button('Đồng bộ ngay').click();
    await expect.poll(()=>service.writes.length).toBe(1);
    await expect(button('Bỏ lô')).toHaveCount(0);
    const [op]=service.writes[0].operations;
    assert.equal(op.feature_id,'a');assert.equal(op.op_type,'update');
    assert.equal(row.items[0].attributes.name,'Mốc A');
    assert.deepEqual(row.items[0].geometry,op.geometry);
    await inspect();
    return op.geometry;
  };
  const view=page.locator('.gis-inspect .ovg-v-saved');
  return {page,service,button,view,save};
}

for(const [kind,coordinates] of [['Point',start],['LineString',[start,east,north]],['Polygon',[[start,east,north,west,start]]]]){
  test('EDIT-02 · XY input, history, commit and readback · '+kind,async t=>{
    const {page,button,view,save}=await opened(t,kind,coordinates);
    await button('Sửa hình học').click();
    await button('Bảng đỉnh').click();
    const canvas=page.getByTestId('gis-map-canvas'),box=page.locator('.ovg-v-map');
    const field=box.getByLabel('X · Kinh độ'),y=box.getByLabel('Y · Vĩ độ');
    await box.getByRole('button',{name:'Đỉnh 1',exact:true}).click();
    await expect(field).toHaveValue('108.438');
    await expect(box.getByText(/Cạnh trước/)).toHaveCount(kind==='Polygon'?1:0);
    if(kind==='LineString'){
      await field.fill('108,442');await y.fill('11,943');await button('Chèn sau').click();
      await expect(canvas.locator('[data-vertex-index]')).toHaveCount(4);
      await button('Xóa đỉnh 2').click();
      await expect(canvas.locator('[data-vertex-index]')).toHaveCount(3);
      await box.getByRole('button',{name:'Đỉnh 1',exact:true}).click();
    }
    await field.fill('181');await expect(button('Đổi tọa độ')).toBeDisabled();
    await y.fill('');await expect(button('Đổi tọa độ')).toBeDisabled();
    await field.fill('108,439');await y.fill('11.941');await button('Đổi tọa độ').click();
    await canvas.press('Control+z');
    await box.getByRole('button',{name:'Đỉnh 1',exact:true}).click();
    await expect(field).toHaveValue('108.438');
    await canvas.press('Control+Shift+z');
    await box.getByRole('button',{name:'Đỉnh 1',exact:true}).click();
    await expect(field).toHaveValue('108.439');
    await button('Đóng bảng đỉnh').click();
    await expect(canvas).toBeFocused();
    await button('Áp dụng').click();
    const geometry=await save(),p=[108.439,11.941];
    assert.deepEqual(geometry,{type:kind,coordinates:kind==='Point'?p:kind==='Polygon'?[[p,east,north,west,p]]:[p,east,north]});
    await view.locator('summary').click();
    await expect(view.getByRole('button',{name:'Đỉnh 1',exact:true})).toHaveAttribute('title','108.439 · 11.941');
    await view.getByRole('button',{name:'Đến đỉnh'}).click();
  });
}

test('EDIT-02 · hole start closes, preserves other parts, rejects crossing, cancel never writes',async t=>{
  const {page,view,button,save}=await opened(t,'MultiPolygon',[[outer,hole],[island]]);
  await view.locator('summary').click();
  await view.getByLabel('Phần và vòng').selectOption('1');
  await expect(view.locator('.ovg-v-list button')).toHaveCount(4);
  const set=async(x,y)=>{
    await view.getByLabel('X · Kinh độ').fill(x);
    await view.getByLabel('Y · Vĩ độ').fill(y);
    await view.getByRole('button',{name:'Đổi tọa độ'}).click();
  };
  await set('-1','1');await expect(view.getByRole('alert')).toBeVisible();
  await set('1,25','1,125');
  const dialog=page.getByRole('dialog',{name:'Cập nhật hình học'});
  await expect(dialog).toBeVisible();await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
  if(!await view.evaluate(e=>e.open))await view.locator('summary').click();
  await view.getByLabel('Phần và vòng').selectOption('1');
  await set('1.25','1.125');
  const geometry=await save();
  const a=[1.25,1.125];
  assert.deepEqual(geometry.coordinates,[[outer,[a,...hole.slice(1,-1),a]],[island]]);
  assert.deepEqual(hole[0],[1,1]);
  await button('Khóa chỉnh sửa Điểm khảo sát').click();
  await view.locator('summary').click();
  await expect(view.getByLabel('Phần và vòng')).toBeVisible();
  await expect(view.getByRole('button',{name:'Đổi tọa độ'})).toHaveCount(0);
});

test('EDIT-02 · a long line renders a bounded page and jumps directly to the last vertex',async t=>{
  const {view,button}=await opened(t,'LineString',Array.from({length:2051},(_,i)=>[108+i/100000,11]),0);
  await view.locator('summary').click();
  await expect(view.locator('.ovg-v-list button')).toHaveCount(32);
  const target=view.getByLabel('Số thứ tự đỉnh');
  await target.fill('2051');await target.press('Enter');
  await expect(view.getByRole('button',{name:'Đỉnh 2051'})).toHaveAttribute('aria-pressed','true');
  await expect(view.locator('.ovg-v-list button')).toHaveCount(3);
  await expect(view.getByText(/Cạnh sau/)).toHaveCount(0);
  await expect(button('Đỉnh tiếp')).toBeDisabled();
});

test('EDIT-02 · XY keeps sibling rings, rejects stale indices, overlaps and extra ordinates',async()=>{
  const {registerHooks}=await import('node:module');
  const hooks=registerHooks({resolve(n,c,next){return next(['./mapGeometry','./mapSelection'].includes(n)?n+'.ts':n,c)}});
  let mod;
  try{mod=await import('../../packages/workbench/src/gis/vertexPaths.ts')}finally{hooks.deregister()}
  const {moveXY,pathsOf,neighbours}=mod;
  const g={type:'MultiPolygon',coordinates:[[outer,hole],[island]]};
  const before=structuredClone(g),xy=[1.25,1.125];
  const moved=moveXY(g,1,0,xy);
  assert.deepEqual(g,before);
  assert.deepEqual(moved.coordinates,[[outer,[xy,...hole.slice(1,-1),xy]],[island]]);
  assert.deepEqual(neighbours(pathsOf(moved)[1],0),{previous:hole[3],next:hole[1]});
  for(const p of [-1,3,'1',0.5,NaN])assert.throws(()=>moveXY(g,p,0,xy));
  for(const i of [-1,4,1.5])assert.throws(()=>moveXY(g,1,i,xy));
  for(const p of [[-1,1],[200,0],[1,2],[1,1,3]])assert.throws(()=>moveXY(g,1,0,p));
  for(const p of [[1,1,42],[1,1,42,2]])assert.throws(()=>moveXY({type:'LineString',coordinates:[[0,0],p]},0,0,xy));
  const second=hole.map(([x,y])=>[x+1.5,y]);
  assert.throws(()=>moveXY({type:'Polygon',coordinates:[outer,hole,second]},1,2,[3,1.8]));
  assert.deepEqual(g,before);
});

test('EDIT-02 · midpoint handle, closing edge, undo and single PostGIS update contract',async t=>{
  const {page,button,save}=await opened(t,'Polygon',[[start,east,north,west,start]]);
  await button('Sửa hình học').click();
  const canvas=page.getByTestId('gis-map-canvas'),points=canvas.locator('[data-vertex-index]');
  await expect(points).toHaveCount(4);
  const center=async i=>{
    const r=await points.nth(i).boundingBox();
    return [r.x+r.width/2,r.y+r.height/2];
  };
  async function mid(i,j){
    const a=await center(i),b=await center(j);
    const p=[(a[0]+b[0])/2,(a[1]+b[1])/2];
    await page.mouse.move(...p);
    await expect(canvas.locator('[data-edge-after="'+(i+1)+'"]')).toBeVisible();
    return p;
  }
  const pos=await mid(0,1);
  await page.mouse.click(...pos);
  await expect(points).toHaveCount(5);
  await canvas.press('Delete');
  await expect(points).toHaveCount(4);
  await canvas.press('Control+z');
  await expect(points).toHaveCount(5);
  await canvas.press('Control+z');
  await expect(points).toHaveCount(4);
  const [x,y]=await mid(3,0);
  await page.mouse.down();
  await page.mouse.move(x-22,y,{steps:5});
  await expect(points).toHaveCount(5);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(points).toHaveCount(4);
  await expect(page.locator('.ovg-map-editor [data-command="gis:edit.undo"]')).toBeDisabled();
  const a=await center(0),b=await center(1);
  await mid(3,0);
  await page.mouse.down();
  const dx=(b[0]-a[0])/10;
  await page.mouse.move(x-dx,y,{steps:5});
  await page.mouse.up();
  await expect(points).toHaveCount(5);
  await canvas.press('Control+z');await expect(points).toHaveCount(4);
  await canvas.press('Control+Shift+z');await expect(points).toHaveCount(5);
  await button('Áp dụng').click();
  const [ring]=(await save()).coordinates;
  assert.deepEqual(ring.slice(0,4),[start,east,north,west]);
  assert.equal(ring.length,6);
  assert.deepEqual(ring[5],start);
  const degreePerPixel=.01/Math.abs(b[0]-a[0]);
  assert.ok(Math.abs(ring[4][0]-108.437)<=degreePerPixel,JSON.stringify(ring));
  assert.ok(Math.abs(ring[4][1]-11.947)<=degreePerPixel);
});
