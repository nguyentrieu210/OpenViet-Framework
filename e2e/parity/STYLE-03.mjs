import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

test('STYLE-03 · first matching rule, fallback, data-driven radius and persisted order',async t=>{
  const {page,button,service}=await session(t);
  const [points]=service.layers;
  points.wire.source.schema.fields=[{...points.wire.source.schema.fields[0],nullable:true}];
  points.items.push({feature_id:'c',attributes:{name:null},geometry_state:'present',geometry:{type:'Point',coordinates:[108.449,11.943]}});
  points.wire.source.feature_count=3;
  service.layers.splice(1);
  await page.reload();
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  const open=async()=>{
    await name.dblclick();
    await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
    await dlg.locator('summary').filter({hasText:'Ký hiệu theo quy tắc'}).click();
  };
  await open();
  for(const [title,when,color] of [['Có tên','"name" IS NOT NULL','#123456'],['Riêng A',`"name" = 'Mốc A'`,'#abcdef']]){
    await button('+ Quy tắc').click();
    await dlg.getByLabel('Tên quy tắc').fill(title);
    await dlg.getByLabel('Điều kiện ký hiệu').fill(when);
    await dlg.getByLabel('Màu',{exact:true}).fill(color);
  }
  await expect(dlg.getByText('1 · Có tên (2)')).toBeVisible();
  await expect(dlg.getByText('2 · Riêng A (0)')).toBeVisible();
  await button('Ưu tiên hơn').click();
  await dlg.locator('summary').filter({hasText:'Ghi đè theo thuộc tính'}).click();
  await dlg.getByLabel('Thuộc tính ký hiệu').selectOption('size');
  await dlg.getByLabel('Giá trị ký hiệu').fill(`if("name" = 'Mốc A', 11, 4)`);
  await expect(dlg.getByText('Số · 11')).toBeVisible();
  await button('Dùng quy tắc').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  const list=page.locator('.ovg-layer-dock .ovg-class-legend');
  await expect(list.locator('small')).toHaveText(['1','1','1']);
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await expect(list.locator('em')).toContainText('Ký hiệu thay đổi theo dữ liệu');
  await expect(list.locator('i').first()).toHaveCSS('color','rgb(171, 205, 239)');
  await expect(list.locator('span')).toHaveText(['Riêng A','Có tên','Mặc định']);
  await expect(list.locator('small')).toHaveText(['1','1','1']);
  const surface=page.locator('.ovg-surface').first();
  await expect(surface).toHaveAttribute('data-engine','maplibre');
  await expect.poll(async()=>page.evaluate(async data=>{
    const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();
    const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
    const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
    const rgba=ctx.getImageData(0,0,c.width,c.height).data;
    let a=0,b=0;
    for(let i=0;i<rgba.length;i+=4){
      const rgb=rgba[i]*65536+rgba[i+1]*256+rgba[i+2];
      if(rgb===0xabcdef)a++;
      if(rgb===0x123456)b++;
    }
    return a>150&&b>10&&b*3<a;
  },(await surface.screenshot()).toString('base64'))).toBe(true);
  await open();
  await button('Xóa quy tắc').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await expect(list).toHaveCount(0);
});

import {glyph,glyphOptions,patchStyle} from '../../packages/workbench/src/gis/mapLabels.ts';
import {marker,hatch,dash} from '../../packages/workbench/src/gis/symbolGeometry.ts';
test('STYLE-03 · supported shapes, unknown IDs and reset without losing unrelated display settings',()=>{
  for(const [geometryType,n,convert] of [['Point',12,marker],['LineString',6,dash],['Polygon',9,hatch]]){
    const {options,base}=glyphOptions(geometryType);
    assert.equal(Object.keys(options).length,n);
    const start={meta:{geometryType,id:'row',readable:true},visible:true,color:'#aaaaaa'};
    for(const v of Object.keys(options)){
      if(v===base)continue;
      const row=patchStyle(start,{glyph:v});
      assert.equal(glyph(row),v);
      if(v==='none')assert.equal(convert(v),undefined);
      else assert.ok(convert(v),geometryType+' '+v);
      assert.equal(patchStyle(row,{glyph:'__proto__'}),row);
      assert.equal(glyph(patchStyle(row,{glyph:base})),undefined);
    }
  }
});

test('STYLE-03 · after reload GL renders a marker and hatch, print keys and fallback preserve shapes',async t=>{
  const {page,button}=await session(t);
  const dlg=page.locator('.ovg-layer-dialog');
  const choose=async(i,label,value)=>{
    await page.locator('[data-tree-layer]').nth(i).dblclick();
    await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
    await dlg.getByLabel(label,{exact:true}).selectOption(value);
    await dlg.getByRole('button',{name:'OK',exact:true}).click();
  };
  await choose(0,'Mẫu điểm','diamond');
  await choose(1,'Kiểu tô','diagonal-cross');
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  const surface=page.locator('.ovg-surface').first();
  await expect(surface).toHaveAttribute('data-engine','maplibre');
  await expect(page.locator('.gis-layer .ovg-layer-key path[fill-rule="evenodd"]').first()).toBeAttached();
  await expect(page.locator('.gis-layer .ovg-layer-key pattern').first()).toBeAttached();
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const art=page.locator('.ovg-print-preview');
  await expect(art.locator('pattern')).toHaveCount(2);
  await expect(art.locator('path[d^="M0 -11L10 0"]')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ovg-print-preview')).toHaveCount(0);
  await choose(1,'Kiểu tô','none');
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  await expect(art.locator('g[stroke] path[fill="none"][fill-rule="evenodd"]')).toHaveCount(1);
  await expect(art.locator('pattern')).toHaveCount(0);
  await expect(art.locator('g[stroke]:has(path[fill="none"])')).toHaveAttribute('stroke',/^#[0-9a-f]{6}$/i);
  await page.keyboard.press('Escape');
  await expect(art).toHaveCount(0);
  await choose(1,'Kiểu tô','diagonal-cross');
  await expect(surface).toHaveAttribute('data-engine','maplibre');
  await surface.evaluate(el=>el.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await expect(surface).toHaveAttribute('data-engine','svg');
  await expect(page.locator('.ovg-map-feature pattern').first()).toBeAttached();
  await expect(page.locator('.ovg-map-feature path[d^="M0 -11L10 0"]').first()).toBeAttached();
});

test('STYLE-03 · line dash is removed when reverting the layer to solid',async t=>{
  const {page,service}=await session(t);
  const l=service.layers[1];
  l.wire.source.schema.geometry_family='LineString';
  l.items[0].geometry={type:'LineString',coordinates:[[108.432,11.935],[108.451,11.946]]};
  await page.reload();
  const dlg=page.locator('.ovg-layer-dialog');
  for(const v of ['dash-dot','solid']){
    await page.locator('[data-tree-layer]').last().dblclick();
    await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
    await dlg.getByLabel('Kiểu nét',{exact:true}).selectOption(v);
    await dlg.getByRole('button',{name:'OK',exact:true}).click();
    await expect(page.locator('.gis-layer svg.ovg-layer-key [stroke-dasharray]')).toHaveCount(v==='solid'?0:1);
    await expect(page.locator('.ovg-surface').first()).toHaveAttribute('data-engine','maplibre');
  }
});

import {density,groupPoints,weightOf} from '../../packages/workbench/src/gis/density.ts';

test('STYLE-03 · point grouping respects source, thresholds, partial MultiPoints and numeric weights',()=>{
  const row={meta:{geometryType:'MultiPoint',readable:true,fields:[{id:'v',type:'decimal'}]}};
  const d={mode:'cluster',radius:40,limit:14,minimum:2};
  const heat={mode:'heat',intensity:2,radius:20,weight:'v'};
  assert.deepEqual(density(row,heat),heat);
  for(const invalid of [{...heat,weight:'missing'},{...heat,intensity:Infinity},{...d,limit:22},{...d,radius:1},{...d,minimum:1}]){
    assert.equal(density(row,invalid),undefined);
  }
  assert.equal(density({...row,meta:{...row.meta,readable:false}},d),undefined);
  assert.deepEqual([null,'-2',-1,0,true,'2.5',Infinity,'9px',4].map(weightOf),[0,0,0,0,0,2.5,0,0,4]);
  const point=(layerId,...points)=>({ref:{layerId},style:{density:d},shape:{points}});
  const items=[point('a',[106,10],[109,10]),point('b',[106,10]),point('a',[106.0001,10])];
  const result=groupPoints(items,14);
  assert.equal(result.bubbles.length,1);
  assert.equal(result.bubbles[0].count,2);
  assert.deepEqual(result.visible[0].geometry,{type:'MultiPoint',coordinates:[[109,10]]});
  assert.equal(result.visible[1],items[1]);
  assert.equal(items[0].shape.points.length,2);
  assert.equal(groupPoints(items,15).visible,items);
  d.minimum=3;
  assert.equal(groupPoints(items,14).visible,items);
});

test('STYLE-03 · saved clusters zoom in, heatmap reuses the source and falls back to individual points',async t=>{
  const {page,button,service}=await session(t);
  const [a,b]=service.layers[0].items;
  b.geometry.coordinates=[...a.geometry.coordinates];
  await page.reload();
  const dlg=page.locator('.ovg-layer-dialog'),surface=page.locator('.ovg-surface').first();
  const choose=async mode=>{
    await page.locator('[data-tree-layer]').first().dblclick();
    await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
    await dlg.getByLabel('Hiển thị điểm',{exact:true}).selectOption(mode);
    if(mode==='cluster')await dlg.getByLabel('Gom đến mức zoom',{exact:true}).press('End');
    else await dlg.getByLabel('Cường độ',{exact:true}).press('ArrowRight');
    await dlg.getByRole('button',{name:'OK',exact:true}).click();
  };
  await choose('cluster');
  await button('Lưu bản đồ').click();
  await expect(page.locator('.gis-status')).toContainText('Đã lưu bản đồ');
  await page.reload();
  await expect(surface).toHaveAttribute('data-engine','maplibre');
  const cluster=button('Phóng tới cụm 2 điểm'),canvas=page.getByTestId('gis-map-canvas');
  await expect(cluster).toBeVisible();
  const before=Number(await canvas.getAttribute('data-resolution'));
  await cluster.click();
  await expect.poll(async()=>Number(await canvas.getAttribute('data-resolution'))).toBeLessThan(before);
  await choose('heat');
  await expect(cluster).toHaveCount(0);
  await expect(page.locator('.gis-layer .ovg-rule').first()).toContainText('Nhiệt');
  await expect(surface).toHaveAttribute('data-engine','maplibre');
  await surface.evaluate(el=>el.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await expect(surface).toHaveAttribute('data-engine','svg');
  await expect(page.locator('.ovg-map-feature[data-feature-id]')).toHaveCount(3);
});
