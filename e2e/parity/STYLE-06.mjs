import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function properties(page,title){
  const name=page.locator('[data-tree-layer]').first(),dlg=page.locator('.ovg-layer-dialog');
  await name.dblclick();
  await dlg.getByRole('button',{name:title,exact:true}).click();
  return dlg;
}

import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
test('STYLE-06 · inspect each style, explicit apply, XML guard, QML, SLD and template round trips',async t=>{
  const {page,button,service}=await session(t);
  const dlg=await properties(page,'Ký hiệu');
  const color=dlg.getByLabel('Màu ký hiệu');
  const select=async name=>{
    const toggle=dlg.locator('summary').filter({hasText:'Trao đổi kiểu'});
    if(name==='Trao đổi kiểu'){
      if(!await dlg.locator('.ovg-subform[open]').count())await toggle.click();
    }else if(name==='Ký hiệu'){
      if(await dlg.locator('.ovg-subform[open]').count())await toggle.click();
    }else await dlg.getByRole('button',{name,exact:true}).click();
  };
  const marker=dlg.getByLabel('Mẫu điểm',{exact:true});
  const points=dlg.getByLabel('Hiển thị điểm',{exact:true});
  await color.fill('#6a3388');
  await select('Trao đổi kiểu');
  const file=dlg.getByLabel('Chọn tệp kiểu'),accept=button('Dùng kiểu này');
  const upload=(name,buffer)=>file.setInputFiles({name,mimeType:'application/octet-stream',buffer});
  await upload('bad.qml',Buffer.from('<!DOCTYPE qgis [<!ENTITY e "hi">]><qgis/>'));
  await expect(dlg.locator('.ovg-style-io [role=alert]')).toContainText('thực thể');
  await expect(accept).toHaveCount(0);
  for(const [title,ext] of [['QML','qml'],['SLD','sld'],['Mẫu OpenViệt','ovstyle']]){
    if(ext==='ovstyle'){
      await select('Ký hiệu');await marker.selectOption('gnss');await points.selectOption('cluster');await select('Trao đổi kiểu');
    }
    await select(title);
    await expect(dlg.locator('.ovg-style-io aside')).toContainText('ky-hieu.'+ext);
    const [download]=await Promise.all([page.waitForEvent('download'),button('Tải kiểu').click()]);
    const data=await readFile(await download.path());
    assert.ok(data.toString().includes(ext==='qml'?'106,51,136':'#6a3388'));
    if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,'ov.'+ext),data,{flag:'wx'});
    if(ext==='ovstyle'){
      const tpl=JSON.parse(data);
      assert.equal(tpl.glyph,'gnss');
      assert.equal(tpl.density.mode,'cluster');
      await upload('invalid.ovstyle',Buffer.from(JSON.stringify({...tpl,density:{...tpl.density,radius:999}})));
      await expect(dlg.locator('.ovg-style-io [role=alert]')).toContainText('trọng số');
      await upload('bad.ovstyle',Buffer.from(JSON.stringify({...tpl,glyph:'url(#fake)'})));
      await expect(dlg.locator('.ovg-style-io [role=alert]')).toContainText('không phù hợp');
    }
    await select('Ký hiệu');await color.fill('#123456');await marker.selectOption('circle');await points.selectOption('single');
    await select('Trao đổi kiểu');await upload('ov.'+ext,data);
    await accept.click();await select('Ký hiệu');
    await expect(color).toHaveValue('#6a3388');
    if(ext==='ovstyle'){await expect(marker).toHaveValue('gnss');await expect(points).toHaveValue('cluster');}
    await select('Trao đổi kiểu');
  }
  await select('Ký hiệu');
  await dlg.getByLabel('Kiểu ký hiệu').selectOption('category');
  await dlg.getByLabel('Trường phân loại').selectOption('name');
  await select('Trao đổi kiểu');
  await select('QML');
  await expect(dlg.locator('.ovg-style-io aside')).toContainText('giá trị trường phân loại');
  const [download]=await Promise.all([page.waitForEvent('download'),button('Tải kiểu').click()]);
  const data=await readFile(await download.path());
  assert.ok(data.toString().includes('Mốc A'));
  if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,'groups.qml'),data,{flag:'wx'});
  await upload('groups.qml',data);await accept.click();
  await select('Ký hiệu');
  await expect(dlg.getByLabel('Kiểu ký hiệu')).toHaveValue('category');
  await select('Trao đổi kiểu');
  service.layers[0].wire.capabilities.find(c=>c.name==='export').actor_authorized=false;
  await select('SLD');await button('Tải kiểu').click();
  await expect(dlg.locator('.ovg-style-io [role=alert]')).toBeVisible();
  await select('Hủy');
});

for(const [kind,label,keys] of [
  ['Point','Mẫu điểm',['circle','square','diamond','triangle','star','cross','x']],
  ['LineString','Kiểu nét',['solid','dot','dash','dash-dot','dash-dot-dot','long-dash']],
  ['Polygon','Kiểu tô',['solid','none','horizontal','vertical','diagonal-up','diagonal-down','cross','diagonal-cross']]
])test('STYLE-06 · native QML and SLD exchange '+kind,async t=>{
  const {page,service,button}=await session(t);
  if(kind==='LineString'){
    const row=service.layers[1];
    row.wire.source.schema.geometry_family=kind;
    row.items[0].geometry={type:kind,coordinates:[[108.432,11.935],[108.451,11.946]]};
    await page.reload();
  }
  await page.locator('[data-tree-layer]').nth(kind==='Point'?0:1).dblclick();
  const dlg=page.locator('.ovg-layer-dialog');
  await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
  const toggle=dlg.locator('summary').filter({hasText:'Trao đổi kiểu'});
  const field=dlg.getByLabel(label,{exact:true});
  const exchange=async open=>{
    if(!!await dlg.locator('.ovg-subform[open]').count()!==open)await toggle.click();
  };
  const upload=(name,buffer)=>dlg.getByLabel('Chọn tệp kiểu').setInputFiles({name,mimeType:'application/xml',buffer});
  for(const value of keys)for(const ext of ['qml','sld']){
    await field.selectOption(value);
    await exchange(true);
    await button(ext.toUpperCase()).click();
    const [download]=await Promise.all([page.waitForEvent('download'),button('Tải kiểu').click()]);
    const data=await readFile(await download.path());
    const name=kind+'-'+value+'.'+ext;
    if(process.env.OVF_QGIS_STYLE_DIR)await writeFile(join(process.env.OVF_QGIS_STYLE_DIR,name),data,{flag:'wx'});
    await exchange(false);
    await field.selectOption(value===keys[0]?keys[1]:keys[0]);
    await exchange(true);
    await upload(name,data);
    await expect(dlg.locator('.ovg-style-io aside')).not.toContainText('chưa hỗ trợ');
    await button('Dùng kiểu này').click();
    await exchange(false);
    await expect(field).toHaveValue(value);
  }
  if(kind==='Point'){
    await field.selectOption('well');
    await exchange(true);
    await button('QML').click();
    await expect(dlg.locator('.ovg-style-io aside')).toContainText('mặc định');
    await upload('external.sld',Buffer.from('<StyledLayerDescriptor><ExternalGraphic/></StyledLayerDescriptor>'));
    await expect(dlg.locator('.ovg-style-io [role=alert]')).toContainText('liên kết');
  }
  await dlg.getByRole('button',{name:'Hủy',exact:true}).click();
});
