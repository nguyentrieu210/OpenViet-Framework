import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function studio(t){
  const {page,button,service}=await session(t);
  const rows=[];
  await page.route('**/cartography/designer',r=>{
    const req=r.request();
    if(req.method()==='GET')return r.fulfill({json:{items:rows}});
    assert.equal(req.headers()['x-openvietgis-csrf'],'csrf-local-gis-test');
    const entry={...req.postDataJSON(),id:crypto.randomUUID(),revision:1};rows.push(entry);
    return r.fulfill({json:entry,status:201});
  });
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const dialog=page.locator('dialog.ovg-paper');
  await expect(dialog.getByText(/2 lớp vector/)).toBeVisible();
  const btn=name=>dialog.getByRole('button',{name,exact:true}),input=name=>dialog.getByLabel(name,{exact:true});
  return {page,dialog,btn,input,rows,service,preview:dialog.locator('.ovg-print-preview')};
}
import {readFile} from 'node:fs/promises';
test('OUTPUT-05 · SVG, transparent PNG crop and print document agree at 150 dpi',async t=>{
  const {page,input,btn,service,dialog}=await studio(t);
  const file=async label=>{
    const got=page.waitForEvent('download',{timeout:10000});await btn(label).click();
    return readFile(await (await got).path());
  };
  await btn('1 · Bản đồ').click();
  await input('Cắt theo mục chọn').check();await input('Nền trong SVG, PNG').check();
  const svg=(await file('SVG')).toString();
  assert.match(svg,/width="277mm" height="161mm"/);
  assert.match(svg,/Bitstream Vera is a trademark/);
  assert.match(svg,/font\/ttf;base64/);assert.ok(!svg.includes('fill="white"/><svg'));
  const png=await file('PNG');
  assert.equal(png.readUInt32BE(16),Math.round(277*150/25.4));assert.equal(png.readUInt32BE(20),Math.round(161*150/25.4));
  assert.equal(png.readUInt32BE(png.indexOf('pHYs')+4),5906);
  await page.evaluate(()=>{
    window.paper=[];
    const watch=new MutationObserver(()=>{
      const win=document.querySelector('iframe[title="Bản in PDF"]')?.contentWindow;
      if(!win)return;
      watch.disconnect();
      win.addEventListener('beforeprint',()=>window.paper.push(win.document.documentElement.outerHTML));
    });
    watch.observe(document.body,{childList:true});
  });
  await btn('In / PDF').click();
  await expect.poll(()=>page.evaluate(()=>window.paper.length)).toBe(1);
  const html=await page.evaluate(()=>window.paper[0]);
  const printer=await page.context().browser().newPage();
  await printer.setContent(html);
  const root=printer.locator('body > svg');
  await expect(root).toHaveAttribute('width','277mm');await expect(root).toHaveAttribute('height','161mm');
  await printer.evaluate(()=>document.fonts.ready.then(()=>true));
  const pdf=await printer.pdf({preferCSSPageSize:true,printBackground:true});
  await printer.close();
  const {getDocument}=await import('../../packages/workbench/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:new Uint8Array(pdf),useSystemFonts:false});
  try{
    const doc=await task.promise;
    assert.equal(doc.numPages,1);
    const sheet=await doc.getPage(1),view=sheet.getViewport({scale:25.4/72});
    assert.ok(Math.abs(view.width-277)<1&&Math.abs(view.height-161)<1);
    const content=await sheet.getTextContent();
    assert.match(content.items.map(i=>i.str).join(' '),/Điểm khảo sát/);
    assert.ok(pdf.includes(Buffer.from('/FontFile')));
  }finally{await task.destroy()}
  service.layers[0].wire.capabilities.find(v=>v.name==='export').available=false;
  await btn('SVG').click();await expect(dialog.getByRole('alert')).toBeVisible();
});
