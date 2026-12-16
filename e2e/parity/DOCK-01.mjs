import test from 'node:test';
import {expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {session} from './session.mjs';

test('DOCK-01 · fixed left tree with AI, table, contextual digitizing and ten right closures per desktop size',async t=>{
  const {page,button}=await session(t);
  const client=await page.context().newCDPSession(page);
  const left=page.locator('.ovg-layer-dock'),browser=page.locator('.ovg-browser');
  const map=page.locator('.ovg-project-map'),right=page.locator('.ovg-quick-style');
  const table=page.locator('.ovg-table'),digits=page.locator('.ovg-advanced');
  const box=async loc=>{const r=await loc.boundingBox();assert.ok(r);return r};
  const stable=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))));
  const splitter=await box(page.locator('.dv-sash.dv-enabled').first());
  const x=splitter.x+2,y=splitter.y+90;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+236-(await box(left)).width,y,{steps:5});
  await page.mouse.up();
  await expect.poll(async()=>(await box(left)).width).toBe(236);
  await expect(digits).toHaveCount(0);
  await button('Đo khoảng cách').click();
  await expect(digits).toBeVisible();
  assert.ok((await box(digits)).y>=(await box(left)).y+(await box(left)).height);
  await button('Đo khoảng cách').click();
  await expect(digits).toHaveCount(0);
  await page.keyboard.press('F6');
  await expect(table).toBeVisible();
  const ai=button('OpenViet AI');
  const original=(await box(map)).width;
  await ai.click();
  await expect.poll(async()=>(await box(map)).width).toBeLessThan(original-260);
  for(const [name,color,theme,palette] of [
    ['Sáng','Mặc định','light','classic'],['Tối','Mặc định','dark','classic'],['Sáng','Hồng phấn','light','rose']
  ]){
    await button('Màu chủ đề').click();
    const dialog=page.locator('dialog[open]').filter({has:button('Hồng phấn')});
    for(const label of [color,name])await dialog.getByRole('button',{name:label,exact:true}).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.ovf-workbench')).toHaveAttribute('data-theme',theme);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.ovfPalette??'classic'),palette);
    for(const [width,height,deviceScaleFactor] of [[1440,870,1.25],[1920,1080,1.5]]){
      await client.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false});
      await stable();
      assert.equal(await page.evaluate(()=>devicePixelRatio),deviceScaleFactor);
      const a=await box(browser),b=await box(left),c=await box(map),d=await box(table);
      assert.ok(Math.abs(b.width-236)<=1&&a.width===b.width&&a.y+a.height<=b.y);
      assert.ok(d.y>=c.y+c.height&&Math.abs(d.x-c.x)<=1);
      let drift=0;
      for(let n=0;n<10;n++){
        await button('Kiểu lớp Điểm khảo sát').click();
        await expect(right).toBeVisible();
        await stable();
        const split=await box(map);
        assert.ok((await box(right)).x>=split.x+split.width&&split.width<c.width);
        await page.locator('.ovf-dock-tab').filter({hasText:'Kiểu lớp'}).locator('button').last().click();
        await expect(right).toHaveCount(0);
        await stable();
        const mapAfter=await box(map);
        assert.ok(mapAfter.width>split.width);
        for(const [base,now] of [[a,await box(browser)],[b,await box(left)],[c,mapAfter],[d,await box(table)]]){
          for(const key of ['x','y','width','height'])drift=Math.max(drift,Math.abs(base[key]-now[key]));
        }
        assert.ok(drift<=1,'drift '+drift+'px at '+width+' on cycle '+(n+1));
      }
      t.diagnostic(name+' '+color+' '+width+' × '+height+' at '+deviceScaleFactor+' drift '+drift+'px');
    }
  }
  await page.reload();
  await expect(left).toBeVisible();
  await expect.poll(async()=>Math.abs((await box(left)).width-236)).toBeLessThanOrEqual(1);
  await expect(table).toBeVisible();
});

test('DOCK-01 · preview and cancel drag, keyboard steps and fixed opposite edges',async t=>{
  const {page,button}=await session(t);
  const edge=name=>page.getByRole('separator',{name,exact:true});
  const left=edge('Chiều rộng Lớp dữ liệu'),top=edge('Chiều cao Trình duyệt');
  const layer=page.locator('.ovg-layer-dock');
  await expect(left).toHaveAttribute('aria-valuenow','300');
  await left.press('ArrowRight');
  await expect(left).toHaveAttribute('aria-valuenow','320');
  await left.press('Shift+ArrowLeft');
  await expect(left).toHaveAttribute('aria-valuenow','315');
  await top.press('ArrowUp');
  await expect(top).toHaveAttribute('aria-valuenow','154');
  await top.dblclick();
  await expect(top).toHaveAttribute('aria-valuenow','174');
  const start=(await layer.boundingBox()).width;
  const rect=await left.boundingBox();
  await page.mouse.move(rect.x+2,rect.y+60);
  await page.mouse.down();
  await page.mouse.move(rect.x-68,rect.y+60,{steps:5});
  await expect(page.locator('.ovg-split-guide')).toBeVisible();
  assert.equal((await layer.boundingBox()).width,start);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.ovg-split-guide')).toHaveCount(0);
  await expect(left).toBeFocused();
  assert.equal((await layer.boundingBox()).width,start);
  await button('Kiểu lớp Điểm khảo sát').click();
  const right=edge('Chiều rộng Kiểu lớp');
  await right.press('ArrowLeft');
  await expect(right).toHaveAttribute('aria-valuenow','320');
  await left.press('ArrowLeft');
  await expect(left).toHaveAttribute('aria-valuenow','295');
  await expect(right).toHaveAttribute('aria-valuenow','320');
  await page.keyboard.press('F6');
  const bottom=edge('Chiều cao Bảng dữ liệu');
  await bottom.press('Shift+ArrowUp');
  await expect(bottom).toHaveAttribute('aria-valuenow','251');
  await expect(top).toHaveAttribute('aria-valuenow','174');
  await page.reload();
  await expect(bottom).toHaveAttribute('aria-valuenow','251');
  await expect(left).toHaveAttribute('aria-valuenow','295');
  await expect(right).toHaveAttribute('aria-valuenow','320');
  await right.press('Home');
  await expect(right).toHaveAttribute('aria-valuenow','170');
  await right.press('End');
  await expect(right).toHaveAttribute('aria-valuenow',await right.getAttribute('aria-valuemax'));
  await page.setViewportSize({width:1024,height:560});
  const map=page.locator('.ovg-project-map');
  await expect.poll(async()=>(await map.boundingBox()).width).toBeGreaterThanOrEqual(259);
  await expect.poll(async()=>(await map.boundingBox()).height).toBeGreaterThanOrEqual(180);
  await expect(left).toHaveAttribute('aria-valuenow','295');
  await right.press('ArrowRight');
  await expect.poll(async()=>(await map.boundingBox()).width).toBeGreaterThanOrEqual(279);
});

test('DOCK-01 · overview follows the active project without a second editor and closes on leaving',async t=>{
  const {page,button,find,service}=await session(t);
  const card=page.locator('.ovg-status-window');
  const command=async id=>{
    await button('Xem').click();
    await page.locator('[data-command="gis:window.'+id+'"][role=menuitem]').click();
  };
  const width=async()=>(await page.locator('.ovg-layer-dock').boundingBox()).width;
  const before=await width();
  await page.evaluate(()=>Object.defineProperty(window,'documentPictureInPicture',{value:undefined,configurable:true}));
  await command('detach_overview');
  await expect(card).toContainText(service.projects[0].name);
  await expect(card).toContainText('2D');
  await expect(card.locator('input,textarea,canvas,a')).toHaveCount(0);
  await button('Địa cầu').click();
  await expect(card).toContainText('Địa cầu');
  await button('2D').click();
  await expect(card).toContainText('2D');
  await (await find('window.close_detached')).first().click();
  await expect(card).toHaveCount(0);
  await page.evaluate(()=>{
    const iframe=document.createElement('iframe');
    iframe.hidden=true;document.body.append(iframe);
    const child=iframe.contentWindow;
    window.closedOverview=0;
    child.close=()=>{window.closedOverview++;child.dispatchEvent(new Event('pagehide'))};
    Object.defineProperty(window,'documentPictureInPicture',{configurable:true,value:{requestWindow:async()=>child}});
  });
  await (await find('window.detach_overview')).first().click();
  const summary=page.frameLocator('iframe[hidden]').last().locator('aside');
  await expect(summary).toContainText(service.projects[0].name);
  await expect(summary.locator('input,textarea,canvas,script,a')).toHaveCount(0);
  assert.equal((await summary.innerText()).includes(service.projects[0].id),false);
  await command('close_detached');
  await expect(summary).toHaveCount(0);
  await command('detach_overview');
  await expect(summary).toContainText('Chỉ đọc');
  assert.equal(await width(),before);
  await page.locator('.ovg-desktop nav').getByRole('button',{name:'Dự án',exact:true}).click();
  await page.locator('[data-command="gis:project.open"][role=menuitem]').click();
  await expect(page.locator('.ovg-welcome')).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>window.closedOverview)).toBe(2);
  await expect(summary).toHaveCount(0);
});

test('DOCK-01 · late overview response cannot display the previous project',async t=>{
  const {page,button,find}=await session(t);
  await page.evaluate(()=>{
    Object.defineProperty(window,'documentPictureInPicture',{value:{requestWindow:()=>new Promise(resolve=>{
      window.deliver=()=>resolve({close:()=>{window.discarded=true}});
    })}});
  });
  await (await find('window.detach_overview')).first().click();
  await page.locator('.ovg-desktop nav').getByRole('button',{name:'Dự án',exact:true}).click();
  await page.locator('[data-command="gis:project.open"][role=menuitem]').click();
  await expect(page.locator('.ovg-welcome')).toBeVisible();
  await page.evaluate(()=>window.deliver());
  await expect.poll(()=>page.evaluate(()=>window.discarded)).toBe(true);
  await expect(page.locator('.ovg-status-window')).toHaveCount(0);
});

test('DOCK-01 · actual Chromium picture-in-picture contains only a synchronized status card',async t=>{
  const {page,button,service}=await session(t);
  const command=async id=>{
    await button('Xem').click();
    await page.locator('[data-command="gis:window.'+id+'"][role=menuitem]').click();
  };
  await command('detach_overview');
  const summary=()=>page.evaluate(()=>window.documentPictureInPicture.window?.document.body.innerText);
  await expect.poll(summary).toContain(service.projects[0].name);
  assert.equal(await page.evaluate(()=>documentPictureInPicture.window.document.querySelectorAll('script,input,iframe,a,canvas,textarea,form').length),0);
  await button('Địa cầu').click();
  await expect.poll(summary).toContain('Địa cầu');
  await button('2D').click();
  await expect.poll(summary).toContain('2D');
  await command('close_detached');
  await expect.poll(summary).toBeUndefined();
  await command('detach_overview');
  await expect.poll(summary).toContain(service.projects[0].name);
  service.projects.splice(0);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect.poll(summary).toBeUndefined();
});
