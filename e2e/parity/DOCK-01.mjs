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
    t.diagnostic(width+' × '+height+' at '+deviceScaleFactor+' drift '+drift+'px');
  }
  await page.reload();
  await expect(left).toBeVisible();
  await expect.poll(async()=>Math.abs((await box(left)).width-236)).toBeLessThanOrEqual(1);
  await expect(table).toBeVisible();
});
