import test from 'node:test';
import assert from 'node:assert/strict';
import {cpus} from 'node:os';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('COLLAB-08 · isolated frame samples during a pitched map pan',async t=>{
  const {open,page}=await session(t);
  const full=process.env.OVF_PERF_FULL==='1';
  const canvas=page.getByTestId('gis-map-canvas');
  const loaded=page.getByTestId('gis-google-tiles').locator('image[data-loaded]');
  const engine=page.locator('.ovg-surface[data-engine=maplibre]').first();
  let tiles=0;
  page.on('request',req=>{if(new URL(req.url()).hostname==='mt0.google.com')tiles++});
  await page.addInitScript(()=>{
    // Isolated fixture origin. The saved pitch of the previous run would accumulate.
    localStorage.clear();
    function first(){
      if(document.querySelector('[data-testid=gis-google-tiles] image[data-loaded]'))window.firstTileFrame=performance.now();
      else requestAnimationFrame(first);
    }
    requestAnimationFrame(first);
  });
  for(const [width,height] of [[1280,800],[1440,900],[1920,1080]]){
    await page.setViewportSize({width,height});
    tiles=0;
    await open();
    await expect(loaded.first()).toBeAttached();
    await expect(engine).toBeVisible();
    await page.waitForFunction(()=>window.firstTileFrame>0);
    const info=await engine.evaluate(el=>{
      const gl=el.querySelector('canvas').getContext('webgl2');
      const ext=gl?.getExtension('WEBGL_debug_renderer_info');
      return {firstLoadedFrameMs:Math.round(window.firstTileFrame),browser:navigator.userAgent,
        renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'};
    });
    const angle=page.getByLabel('Góc xoay bản đồ');
    await angle.fill('89.4');await angle.press('Enter');
    await expect(canvas).toHaveAttribute('data-pitch','0');
    for(let i=0;i<4;i++)await canvas.press('Shift+ArrowUp');
    await expect(canvas).toHaveAttribute('data-pitch','20');
    assert.ok(Math.abs(Number(await canvas.getAttribute('data-bearing'))-89.4)<.01);
    const framebuffer=engine.locator('canvas').first();
    const rest=await framebuffer.evaluate(c=>[c.width,c.height]);
    const box=await canvas.boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2;
    console.log('GIS load',JSON.stringify({width,height,box,tiles,cpu:cpus()[0].model,...info}));
    for(let run=0;run<=(full?3:1);run++){
      const duration=run===0?500:full?10000:450;
      const startTiles=tiles;
      const before=await canvas.getAttribute('data-center');
      await page.mouse.move(x,y);
      await page.mouse.down({button:'middle'});
      const result=await canvas.evaluate(async (el,{x,y,duration})=>{
        const samples=[];
        let last=performance.now(),start=last,empty=0;
        const root=el.closest('.ovg-map');
        while(last-start<duration){
          const now=await new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now())));
          samples.push(now-last);
          last=now;
          if(!root.querySelector('[data-testid=gis-google-tiles] image[data-loaded]'))empty++;
          const phase=(now-start)/330;
          el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,isPrimary:true,pointerType:'mouse',pointerId:1,
            buttons:4,clientX:x+100*Math.sin(phase),clientY:y+40*Math.sin(phase*.65)}));
        }
        samples.sort((a,b)=>a-b);
        return {ms:Math.round(last-start),frames:samples.length,empty,
          p95:+samples[Math.ceil(.95*samples.length)-1].toFixed(2),worst:+samples.at(-1).toFixed(2)};
      },{x,y,duration});
      const drag=await framebuffer.evaluate(c=>[c.width,c.height]);
      await page.mouse.up({button:'middle'});
      if(width===1920)assert.ok(drag.every((v,i)=>v<rest[i]));
      await expect.poll(()=>framebuffer.evaluate(c=>[c.width,c.height])).toEqual(rest);
      await expect(canvas).not.toHaveAttribute('data-center',before);
      assert.ok(result.frames>1);
      if(run)console.log('GIS drag',JSON.stringify({width,run,requests:tiles-startTiles,...result}));
      assert.equal(result.empty,0);
    }
  }
  const center=await canvas.getAttribute('data-center');
  const lost=await engine.evaluate(el=>{
    const gl=el.querySelector('canvas').getContext('webgl2');
    const ext=gl?.getExtension('WEBGL_lose_context');
    if(!ext)return false;
    ext.loseContext();return true;
  });
  assert.ok(lost,'Need WEBGL_lose_context in the test browser');
  await expect(page.locator('.ovg-surface[data-engine=svg]')).toBeAttached();
  await expect(canvas.locator('[data-feature-id]').first()).toBeAttached();
  await expect(canvas).toHaveAttribute('data-center',center);
  await canvas.press('ArrowLeft');
  await expect(canvas).not.toHaveAttribute('data-center',center);
});
