import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('STYLE-02 · category, NULL, interval edge, legend and rendered colors after save and reload',async t=>{
  const {page,button,service}=await session(t);
  const l=service.layers[0];
  l.wire.source.schema.fields=[...l.wire.source.schema.fields,
    {field_id:'cat',name:'Loại',type:'text',nullable:true,ordinal:1},
    {field_id:'n',name:'Giá trị',type:'float',nullable:true,ordinal:2}];
  l.items=[[0,'A'],[10,'B'],[10.01,'A'],[20,null],[null,null]].map(([n,cat],i)=>({
    feature_id:'p'+i,attributes:{name:'Mốc '+i,cat,n},geometry_state:'present',
    geometry:{type:'Point',coordinates:[108.434+i*.0035,11.942]}}));
  l.wire.source.feature_count=5;
  await page.reload();
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  const edit=async()=>{
    await name.dblclick();
    await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
  };
  const mode=dlg.getByLabel('Kiểu ký hiệu');
  await edit();
  await expect(mode).toHaveValue('single');
  await mode.selectOption('category');
  await dlg.getByLabel('Trường phân loại').selectOption('cat');
  const palette=dlg.getByRole('group',{name:'Bảng màu'});
  const colors=palette.locator('input');
  await colors.nth(0).fill('#123456');await colors.nth(1).fill('#abcdef');await colors.nth(2).fill('#999999');
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  const list=page.locator('.ovg-layer-dock .ovg-class-legend');
  await expect(list.locator('small')).toHaveText(['2','1','2']);
  const surface=page.locator('.ovg-surface').first();
  await expect(surface).toHaveAttribute('data-engine','maplibre');
  const pixels=async()=>{
    const png=await surface.screenshot({timeout:3500});
    return page.evaluate(async data=>{
      const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();
      const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
      const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
      const rgba=ctx.getImageData(0,0,c.width,c.height).data;
      const colors=[0x123456,0xabcdef,0x999999],counts=[0,0,0];
      for(let i=0;i<rgba.length;i+=4){
        const ix=colors.indexOf(rgba[i]*65536+rgba[i+1]*256+rgba[i+2]);
        if(ix>=0&&rgba[i+3]===255)counts[ix]++;
      }
      return counts;
    },png.toString('base64'));
  };
  await expect(list.locator('span')).toHaveText(['A','B','NULL']);
  const checkPaint=async expected=>expect.poll(async()=>{
    const counts=await pixels();
    return counts.map(n=>Math.round(n/52));
  },{timeout:10000}).toEqual(expected);
  await checkPaint([2,1,2]);
  await name.click({button:'right'});
  await page.keyboard.press('Escape');
  await expect(name).toBeFocused();
  const fold=button('Chú giải lớp Điểm khảo sát');
  await fold.click();await expect(list).toHaveCount(0);
  await fold.click();await expect(list).toBeVisible();
  const save=async()=>{
    await button('Lưu bản đồ').click();
    await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
    await page.reload();
    await expect(list).toBeVisible();
  };
  await save();
  await expect(list.locator('span')).toHaveText(['A','B','NULL']);
  await expect(list.locator('small')).toHaveText(['2','1','2']);
  await checkPaint([2,1,2]);
  // The globe fills each feature with the same class colour after reload.
  await page.evaluate(()=>{
    const fill=CanvasRenderingContext2D.prototype.fill;
    window.globeFills=new Set();
    CanvasRenderingContext2D.prototype.fill=function(...args){
      if(this.canvas.dataset.testid==='gis-globe-canvas')window.globeFills.add(this.fillStyle);
      return fill.apply(this,args);
    };
  });
  await button('Địa cầu').click();
  await button('Về Việt Nam').click();
  await expect.poll(()=>page.evaluate(()=>['#123456','#abcdef','#999999'].every(c=>window.globeFills.has(c)))).toBe(true);
  await button('2D').click();
  await checkPaint([2,1,2]);
  await edit();
  await mode.selectOption('equal');
  await dlg.getByLabel('Số khoảng').selectOption('2');
  await colors.nth(0).fill('#123456');await colors.nth(1).fill('#abcdef');await colors.nth(2).fill('#999999');
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await expect(list.locator('span')).toHaveText(['[0 – 10]','(10 – 20]','Giá trị khác']);
  await expect(list.locator('small')).toHaveText(['2','2','1']);
  await checkPaint([2,2,1]);
  await save();
  await expect(list.locator('small')).toHaveText(['2','2','1']);
  await checkPaint([2,2,1]);
  // QgsClassificationJenks keeps 0 alone: [0, 0] then (0, 20].
  await edit();
  await mode.selectOption('jenks');
  await dlg.getByLabel('Số khoảng').selectOption('2');
  await colors.nth(0).fill('#123456');await colors.nth(1).fill('#abcdef');await colors.nth(2).fill('#999999');
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  const jenks=['[0 – 0]','(0 – 20]','Giá trị khác'];
  await expect(list.locator('span')).toHaveText(jenks);
  await expect(list.locator('small')).toHaveText(['1','3','1']);
  await checkPaint([1,3,1]);
  await edit();
  await expect(mode).toHaveValue('jenks');
  await dlg.locator('summary').filter({hasText:'Trao đổi kiểu'}).click();
  await dlg.getByRole('button',{name:'QML',exact:true}).click();
  const [download]=await Promise.all([page.waitForEvent('download'),button('Tải kiểu').click()]);
  const qml=await readFile(await download.path(),'utf8');
  assert.match(qml,/<range lower="0" upper="0" symbol="0"/);
  if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,'jenks.qml'),qml,{flag:'wx'});
  await dlg.getByLabel('Chọn tệp kiểu').setInputFiles({name:'jenks.qml',mimeType:'application/octet-stream',buffer:Buffer.from(qml)});
  await button('Dùng kiểu này').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await expect(list.locator('span')).toHaveText(jenks);
  await expect(list.locator('small')).toHaveText(['1','3','1']);
  await edit();await mode.selectOption('single');
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await expect(list).toHaveCount(0);
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await expect(name).toBeEnabled();await expect(list).toHaveCount(0);
});
