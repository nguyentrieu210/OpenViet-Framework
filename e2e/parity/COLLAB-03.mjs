import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('COLLAB-03 · the same shell and one GIS sketch survive CAD and 3D sandbox activation',async t=>{
  const {page,button}=await session(t,{sandbox:true});
  const rail=id=>page.locator('.ovf-installed [data-application=openviet_'+id+']');
  const canvas=page.getByTestId('gis-map-canvas');
  const root=await page.locator('.ovf-workbench').elementHandle();
  await page.route('**/spatial/*/index.html',route=>{
    const id=route.request().url().split('/').at(-2);
    return route.fulfill({contentType:'text/html',body:'<script>parent.postMessage({protocol:"openviet.workspace.v1",id:"openviet_'+id+'",type:"ready"},"*")</script>'});
  });
  await button('Vẽ đối tượng').click();
  await page.getByLabel('Chốt nhanh').uncheck();await canvas.click({position:{x:238,y:178}});
  const vertex=canvas.locator('[data-vertex-index]');
  await expect(vertex).toHaveCount(1);
  for(const id of ['cad','3d']){
    await rail(id).click();
    const frame=page.locator('[data-tool=openviet_'+id+'] iframe');
    await expect(frame).toBeVisible();
    await expect(frame).toHaveAttribute('sandbox','allow-scripts allow-downloads');
    const child=await (await frame.elementHandle()).contentFrame();
    assert.equal(await child.evaluate(()=>self.origin),'null');
    assert.equal(await child.evaluate(()=>{try{return !!sessionStorage.length}catch{return false}}),false);
    await expect(canvas).toBeHidden();
    await rail('gis').click();await expect(canvas).toBeVisible();
    await expect(vertex).toHaveCount(1);await expect(page.locator('.ovg-online')).toHaveCount(1);
    assert.ok(await root.evaluate(el=>el.isConnected));
    // GIS docks live in the Framework Dockview; no nested Dockview appears after switching apps.
    await expect(page.locator('.dv-dockview')).toHaveCount(1);
  }
});
