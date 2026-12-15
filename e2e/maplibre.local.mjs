// Run in a separate context to leave the existing file-session scenarios independent.
export async function checkMapLibre(browser,origin,expect){
  const p=await browser.newPage({viewport:{width:1440,height:870}});
  const messages=[],workers=[];
  p.on('pageerror',e=>messages.push(e.message));
  p.on('worker',w=>workers.push(w.url()));
  p.on('console',m=>{if(m.type()==='error')console.log('map',m.text().slice(0,175))});
  try{
    await p.addInitScript(()=>{sessionStorage.setItem('ovf:session:token','framework-only')});
    await p.goto(origin+'/app?app=openviet_gis');
    const host=p.locator('.ovg-surface'),canvas=p.getByTestId('gis-map-canvas');
    await expect(host).toHaveAttribute('data-engine','maplibre',{timeout:16000});
    const file=p.getByLabel('Chọn tệp GeoJSON');
    await file.setInputFiles({name:'Lot.geojson',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
      type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[105.2,10.4]},properties:{name:'Trạm 1'}}]
    }))});
    await expect(p.getByTestId('gis-local-feature')).toContainText('Trạm 1');
    await expect(host.locator('canvas')).toBeVisible();
    await expect(canvas.locator('.ovg-map-feature')).toHaveCount(0);
    await expect.poll(()=>workers.some(url=>url.startsWith(origin+'/assets/maplibre-gl-worker'))).toBe(true);
    // Check the actual WebGL output, without any of the SVG interaction overlays.
    const pixel=()=>host.locator('canvas').evaluate(el=>{
      const gl=el.getContext('webgl2');
      const data=new Uint8Array(4);
      return new Promise(resolve=>{
        let n=0;
        function read(){
          gl.readPixels(Math.floor(el.width/2),Math.floor(el.height/2),1,1,gl.RGBA,gl.UNSIGNED_BYTE,data);
          if(data[3]||n++>15)resolve(data[3]);else requestAnimationFrame(read);
        }
        requestAnimationFrame(read);
      });
    });
    const center=async()=>{
      const box=await canvas.boundingBox();
      return {x:box.width/2,y:box.height/2};
    };
    await expect.poll(async()=>{await canvas.press(']');return pixel()},{timeout:10000}).toBeGreaterThan(0);
    await canvas.click({position:await center()});
    await expect(p.getByTestId('gis-local-properties')).toContainText('Trạm 1');
    await p.getByRole('button',{name:'Bỏ chọn',exact:true}).click();
    if(process.env.OVF_LAYER_SHOTS)await p.screenshot({path:process.env.OVF_LAYER_SHOTS+'/gl6.png'});
    await host.locator('canvas').evaluate(el=>el.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await expect(host).toHaveAttribute('data-engine','svg');
    await expect(canvas.locator('.ovg-map-feature')).toHaveCount(1);
    await canvas.click({position:await center()});
    await expect(p.getByTestId('gis-local-properties')).toContainText('Trạm 1');
    expect(messages).toEqual([]);
    console.log('PASS MapLibre GL pixels, same-origin worker, hit test, context-loss fallback and retained geometry');
  }finally{await p.close()}
}