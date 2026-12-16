import test from 'node:test';
import {expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {session} from './session.mjs';

test('DOCK-02 · stack, float, resize, exchange profiles, reload and reattach inside the viewport',async t=>{
  const {page,button}=await session(t);
  const layers=page.locator('.ovg-layer-dock'),browser=page.locator('.ovg-browser');
  const source=page.locator('.ovg-dock-title').filter({hasText:'Trình duyệt'});
  const stack=page.locator('.dv-tabs-container').filter({hasText:'Lớp dữ liệu'});
  const frame=page.locator('.ovg-online .dv-resize-container');
  const map=page.locator('.ovg-project-map');
  const dialog=page.getByRole('dialog',{name:'Bố cục làm việc'});
  const name=dialog.getByLabel('Tên bố cục');
  const library=async()=>{
    await button('Thiết lập').click();
    await page.getByRole('menuitem',{name:'Bố cục làm việc',exact:true}).click();
    await expect(dialog).toBeVisible();
  };
  async function contained(){
    await expect(frame).toBeVisible();
    await expect.poll(()=>frame.evaluate(el=>{
      const r=el.getBoundingClientRect(),box=el.closest('.dv-shell').getBoundingClientRect();
      return r.left>=box.left-1&&r.top>=box.top-1&&r.right<=box.right+1&&r.bottom<=box.bottom+1;
    })).toBe(true);
    await expect(button('Gắn lại Trình duyệt')).toBeInViewport();
    assert.ok((await map.boundingBox()).width>255);
  }
  await source.dragTo(layers,{sourcePosition:{x:18,y:11}});
  await expect(stack).toContainText('Trình duyệt');
  await page.reload();
  await expect(stack).toContainText('Trình duyệt');
  await button('Tách khung Trình duyệt').click();
  await contained();
  await expect(layers).toBeVisible();
  const grip=await frame.locator('.dv-resize-handle-right').boundingBox();
  const w=(await frame.boundingBox()).width;
  await page.mouse.move(grip.x+grip.width/2,grip.y+70);
  await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2+72,grip.y+70,{steps:8});
  await page.mouse.up();
  await expect.poll(async()=>(await frame.boundingBox()).width).toBeGreaterThan(w+60);
  await library();
  await name.fill('Lớp và nguồn');
  await button('Lưu bố cục').click();
  await dialog.getByTitle('Đổi tên Lớp và nguồn').click();
  await name.fill('Biên tập');
  await button('Đổi tên').click();
  const pending=page.waitForEvent('download');
  await dialog.getByTitle('Xuất Biên tập').click();
  const file=await pending;
  await button('Đóng thư viện').click();
  await page.setViewportSize({width:1024,height:560});
  await contained();
  t.diagnostic('Narrow desktop '+JSON.stringify(await frame.boundingBox()));
  await page.reload();
  await contained();
  await button('Gắn lại Trình duyệt').click();
  await expect(frame).toHaveCount(0);
  await library();
  await name.fill('Nhập lại');
  await dialog.getByLabel('Tệp bố cục').setInputFiles(await file.path());
  await dialog.getByTitle('Mở Nhập lại').click();
  await file.delete();
  await contained();
  await expect.poll(async()=>(await frame.boundingBox()).width).toBeGreaterThan(w+60);
  await page.setViewportSize({width:1440,height:870});
  await button('Khôi phục bố cục QGIS').click();
  await expect(frame).toHaveCount(0);
  await expect(map).toBeVisible();
  await expect(browser).toBeVisible();
  await expect(layers).toBeVisible();
  assert.ok((await browser.boundingBox()).y<(await layers.boundingBox()).y);
  await library();
  await dialog.getByTitle('Mở Biên tập').click();
  await contained();
});

test('DOCK-02 · built-in layouts keep the selected point and camera, with a separate named layout',async t=>{
  const {page,button,find}=await session(t);
  const library=async()=>{
    await button('Thiết lập').click();
    await page.getByRole('menuitem',{name:'Bố cục làm việc',exact:true}).click();
  };
  await expect((await find('feature: moc a')).first()).toContainText('Mốc A');
  await page.locator('dialog[open] [role=option]').first().click();
  const selected=page.locator('.ovg-selection circle').last();
  await expect(selected).toHaveAttribute('r','7');
  const pos=page.getByLabel('Giá trị tọa độ');
  const scale=page.getByLabel('Mẫu số tỷ lệ');
  const center=await pos.inputValue(),denominator=await scale.inputValue();
  const map=page.locator('.ovg-project-map'),table=page.locator('.ovg-table');
  const details=page.locator('.gis-inspect'),layers=page.locator('.ovg-layer-dock');
  const box=async node=>{await expect(node).toBeVisible();return node.boundingBox()};
  const analysis=async()=>{
    const a=await box(details),b=await box(map),c=await box(layers),d=await box(table);
    assert.ok(a.x+a.width<=b.x&&b.x+b.width<=c.x&&c.y+c.height<=d.y&&d.x===c.x);
  };
  await library();
  await page.getByLabel('Tên bố cục').fill('Khảo sát');
  await button('Lưu bố cục').click();
  for(const choice of ['QGIS','Bản đồ','Phân tích']){
    await button('Dùng bố cục '+choice).click();
    await expect(page.getByRole('dialog',{name:'Bố cục làm việc'})).toHaveCount(0);
    await expect(selected).toHaveAttribute('r','7');
    await expect(pos).toHaveValue(center);
    await expect(scale).toHaveValue(denominator);
    if(choice==='QGIS'){
      const a=await box(page.locator('.ovg-browser')),b=await box(layers),c=await box(map),d=await box(table);
      assert.ok(a.y+a.height<=b.y&&b.x+b.width<=c.x&&d.x===c.x&&d.y>=c.y+c.height);
    }else if(choice==='Bản đồ'){
      await expect(page.locator('.ovg-browser,.gis-inspect,.ovg-table')).toHaveCount(0);
      await expect(page.locator('.ovg-desktop')).toHaveAttribute('data-icons','small');
    }else await analysis();
    if(choice!=='Phân tích')await library();
  }
  await page.reload();
  await analysis();
  await library();
  await page.getByTitle('Mở Khảo sát',{exact:true}).click();
  await expect(table).toHaveCount(0);
  const canvas=await box(map);
  assert.ok((await box(details)).x>=canvas.x+canvas.width);
});

test('DOCK-02 · explicit authorization, unplugged and ignored targets, switch and exit',async t=>{
  const {page,button,find}=await session(t);
  await page.evaluate(()=>{
    const home={left:0,top:0,width:1440,height:900,label:'A',isPrimary:true};
    const other={left:1440,top:0,width:1920,height:1080,label:'B',isPrimary:false};
    const details=Object.assign(new EventTarget(),{screens:[home,other],currentScreen:home});
    const state=window.displayFixture={calls:0,requests:0,details,home,other};
    Object.defineProperty(window,'getScreenDetails',{configurable:true,value:async()=>{
      if(++state.calls===1)throw Error('denied');
      return details;
    }});
    const main=document.querySelector('.ovg-online');
    const fullscreen=main.requestFullscreen.bind(main);
    main.requestFullscreen=async({screen})=>{
      if(screen!==other)throw Error('wrong display');
      if(++state.requests===2)setTimeout(()=>{details.currentScreen=screen},180);
      await fullscreen();
    };
  });
  const picker=page.getByRole('dialog',{name:'Chuyển màn hình GIS'});
  const command=async()=>{await (await find('window.move_display')).first().click();await expect(picker).toBeVisible()};
  const read=k=>page.evaluate(key=>window.displayFixture[key],k);
  const current=picker.getByRole('button',{name:/Hiện tại/});
  const second=picker.getByRole('button',{name:/1920/});
  const canvas=page.getByTestId('gis-map-canvas');
  const center=await canvas.getAttribute('data-center');
  await command();
  assert.equal(await read('calls'),0);
  await button('Xem danh sách màn hình').click();
  await expect(picker).toContainText('Kiểm tra quyền');
  await button('Xem danh sách màn hình').click();
  await expect(current).toBeDisabled();
  // Simulate an unplug after the button is rendered, before React receives this click.
  await second.evaluate(el=>el.addEventListener('click',()=>{
    const {details,home}=window.displayFixture;details.screens=[home];
  },{once:true,capture:true}));
  await second.click();
  await expect(picker).toContainText('Màn hình đích đã thay đổi');
  await expect(second).toHaveCount(0);
  assert.equal(await read('requests'),0);
  await page.evaluate(()=>{
    const {details,other}=window.displayFixture;
    details.screens.push(other);details.dispatchEvent(new Event('screenschange'));
  });
  await second.click();
  await expect(picker).toContainText('Chưa xác nhận được');
  assert.equal(await page.evaluate(()=>!!document.fullscreenElement),false);
  await second.click();
  await expect(picker).toHaveCount(0);
  assert.equal(await read('requests'),2);
  await expect.poll(()=>page.evaluate(()=>document.fullscreenElement?.matches('.ovg-online'))).toBe(true);
  await button('Thoát toàn màn hình').click();
  await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(false);
  await expect(canvas).toHaveAttribute('data-center',center);
  await page.evaluate(()=>{
    const {details,home,other}=window.displayFixture;
    details.currentScreen=home;
    Object.assign(other,{availLeft:-1920,availTop:40});
    window.moveTo=(x,y)=>{
      window.displayFixture.position=[x,y];
      setTimeout(()=>{details.currentScreen=other},160);
    };
  });
  await command();
  await button('Xem danh sách màn hình').click();
  await picker.getByLabel('Cách chuyển').selectOption('move');
  await second.click();
  await expect(picker).toHaveCount(0);
  assert.deepEqual(await read('position'),[-1920,40]);
  assert.equal(await read('requests'),2);
  await expect(canvas).toHaveAttribute('data-center',center);
  await page.evaluate(()=>Object.defineProperty(window,'getScreenDetails',{value:undefined}));
  await command();
  await expect(picker).toContainText('Trình duyệt chưa hỗ trợ');
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
});

test('DOCK-02 · Chromium actually moves one allowed GIS window between virtual displays',async t=>{
  const {page,button}=await session(t,{twoDisplays:true});
  const browser=await page.context().browser().newBrowserCDPSession();
  const client=await page.context().newCDPSession(page);
  const {targetId,browserContextId}=(await client.send('Target.getTargetInfo')).targetInfo;
  await browser.send('Browser.grantPermissions',{browserContextId,origin:new URL(page.url()).origin,permissions:['windowManagement']});
  const bounds=async()=> (await browser.send('Browser.getWindowForTarget',{targetId})).bounds;
  const before=await bounds();
  const map=page.getByTestId('gis-map-canvas');
  const center=await map.getAttribute('data-center');
  for(const x of [1920,0]){
    await button('Xem').click();
    await page.getByRole('menuitem',{name:'Chuyển màn hình GIS…'}).click();
    const d=page.getByRole('dialog',{name:'Chuyển màn hình GIS'});
    await button('Xem danh sách màn hình').click();
    await d.getByLabel('Cách chuyển').selectOption('move');
    const screens=d.locator('.ovg-screen-list button');
    await expect(screens).toHaveCount(2);
    await d.locator('.ovg-screen-list button:enabled').click();
    await expect(d).toHaveCount(0);
    await expect.poll(async()=>(await bounds()).left).toBe(x);
    const after=await bounds();
    assert.equal(after.width,before.width);
    assert.equal(after.height,before.height);
    await expect(map).toHaveAttribute('data-center',center);
    assert.equal(await page.evaluate(async()=>(await window.getScreenDetails()).currentScreen.left),x);
    console.log('GIS display',x,after.width,after.height);
  }
});

for(const first of ['Trình duyệt','Lớp dữ liệu'])test('DOCK-02 · T174 two floating groups, first '+first+' and lost access during resize',async t=>{
  const {page,button,service,open}=await session(t);
  const second=first==='Trình duyệt'?'Lớp dữ liệu':'Trình duyệt';
  const frame=page.locator('.ovg-online .dv-resize-container');
  const pin=name=>button('Gắn lại '+name);
  const accessible=async name=>{
    await expect(pin(name)).toBeInViewport();
    await pin(name).click({trial:true,timeout:3500});
  };
  await button('Tách khung '+first).click();
  await expect(frame).toHaveCount(1);
  const before=await pin(first).boundingBox();
  await button('Tách khung '+second).click();
  await expect(frame).toHaveCount(2);
  await accessible(first);
  await accessible(second);
  const after=await pin(first).boundingBox();
  assert.ok(Math.abs(before.x-after.x)<=1&&Math.abs(before.y-after.y)<=1);
  t.diagnostic(first+' '+JSON.stringify(after)+' / '+second+' '+JSON.stringify(await pin(second).boundingBox()));
  await page.reload();
  await expect(frame).toHaveCount(2);
  await accessible(first);
  await accessible(second);
  await page.setViewportSize({width:1024,height:560});
  await accessible(first);
  await accessible(second);
  const grip=await frame.filter({has:pin(second)}).locator('.dv-resize-handle-right').boundingBox();
  await page.mouse.move(grip.x+grip.width/2,grip.y+45);
  await page.mouse.down();
  const saved=service.projects.splice(0);
  try{
    await page.mouse.move(grip.x-20,grip.y+45,{steps:4});
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect(frame).toHaveCount(0);
    await expect(page.locator('[data-tree-layer]')).toHaveCount(0);
  }finally{await page.mouse.up()}
  service.projects.push(...saved);
  service.readOnly=true;
  service.layers[0].wire.capabilities.find(c=>c.name==='edit').actor_authorized=false;
  await open();
  await expect(button('Lớp mới')).toBeDisabled();
  await expect(frame).toHaveCount(2);
  for(const name of [second,first])await pin(name).click();
  await expect(frame).toHaveCount(0);
  await expect(page.locator('.ovg-layer-dock')).toBeVisible();
  await expect(page.locator('.ovg-browser')).toBeVisible();
  await expect(page.getByTestId('gis-map-canvas')).toBeVisible();
});
