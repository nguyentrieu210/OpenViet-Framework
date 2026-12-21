import { chromium } from '@playwright/test';
import { stripTypeScriptTypes } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Same synthetic scene, CPU path, no network, imports from each revision.
const browser = await chromium.launch({args:['--disable-gpu']});
try {
  for (const ref of [...process.argv.slice(2), 'working']) {
    const page = await browser.newPage();
    const src = ['atlas','radiometry','precision'].map(name => {
      const path = 'apps/web/src/flycam/' + name + '.ts';
      const ts = ref === 'working' ? readFileSync(path,'utf8') :
        execFileSync('git',['show',ref + ':' + path],{encoding:'utf8'});
      return stripTypeScriptTypes(ts).replace(/^import .*$/gm,'').replace(/^export /gm,'');
    }).join('\n');
    await page.addScriptTag({content:src});
    const result = await page.evaluate(async () => {
      const w=17*16, h=13*16, n=w*h, thumbs=[], shifts=[];
      const canvas=new OffscreenCanvas(48,48), ctx=canvas.getContext('2d');
      for(let a=0;a<165;a++) {
        const shift=[-20,0,20][a%3];
        shifts.push(shift);
        ctx.fillStyle='rgb('+(100+shift)+',130,80)';
        ctx.fillRect(0,0,48,48);
        // A saturated moving patch outside the neutral reference strip.
        if(a%7===0){ctx.fillStyle='white';ctx.fillRect(0,0,20,20);}
        thumbs.push(await canvas.convertToBlob());
      }
      const times=[];
      let metrics;
      for(let rep=0;rep<4;rep++){
        const layers=thumbs.map((_,a)=>({x:(a%15)*16,y:Math.floor(a/15)*16,w:48,
          s:new Float32Array(48*48).fill(1),
          uv:Uint32Array.from({length:48*48},(_,i)=>Math.floor((i%48+.5)*65536/48)|
            (Math.floor((Math.floor(i/48)+.5)*65536/48)<<16))}));
        const labels=Uint16Array.from({length:n},(_,i)=>1+Math.min(14,Math.floor(i%w/16))+15*Math.min(10,Math.floor(i/w/16)));
        const t=performance.now();
        const {offsets}=await refine({layers,heights:new Float32Array(n)},labels,w,thumbs,false,true);
        const grid={width:512,height:128,gsd:0.05,left:0,top:3.2};
        const z=Float32Array.from({length:512*128},(_,i)=>5+0.19*Math.sin((i%512)*.105));
        const views=[{center:[-42,0,55]}], ids=new Uint16Array(64*16).fill(1);
        limitRays(z,grid,views,ids,64,.4);
        times.push(performance.now()-t);
        let peak=0,folds=0;
        for(let i=1;i<511;i++){
          const d=(42+(i+.5)*.05)*(z[i+1]-z[i-1])/(.1*(z[i]-55));
          peak=Math.max(peak,Math.abs(d)); if(d>=1) folds++;
        }
        const red=shifts.map((v,i)=>v+offsets[i][0]);
        const pairs=red.flatMap((v,i)=>i%15 ? [Math.abs(v-red[i-1])] : []);
        metrics={redMAE:pairs.reduce((s,x)=>s+x,0)/pairs.length,peak,folds};
      }
      return {...metrics,medianMs:times.slice(1).sort((a,b)=>a-b)[1]};
    });
    console.log(ref, result);
    if(ref==='working'){
      assert.ok(result.redMAE<2 && result.peak<.31 && !result.folds);
    }
    await page.close();
  }
} finally { await browser.close(); }
