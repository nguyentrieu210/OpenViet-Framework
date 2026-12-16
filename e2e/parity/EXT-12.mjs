import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
test('EXT-12 · Help shares PWA prompt, copies a separate project link and allowlisted diagnostic',async t=>{
  const {page,button,service}=await session(t);
  await page.evaluate(()=>{
    window.copied=[];window.installs=0;
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>window.copied.push(s)}});
    const e=new Event('beforeinstallprompt',{cancelable:true});
    Object.assign(e,{prompt:async()=>window.installs++,userChoice:Promise.resolve({outcome:'dismissed'})});
    window.dispatchEvent(e);
  });
  await button('Trợ giúp').click();await page.getByRole('menuitem',{name:'Hướng dẫn GIS'}).click();
  const dlg=page.getByRole('dialog',{name:'Hướng dẫn GIS'});
  await dlg.getByText('Liên kết dự án',{exact:true}).click();await button('Sao chép liên kết').click();
  await dlg.getByText('Chẩn đoán',{exact:true}).click();await button('Sao chép chẩn đoán').click();
  const [link,report]=await page.evaluate(()=>window.copied);
  assert.equal(new URL(link).searchParams.get('ovg_project'),service.projects[0].id);
  assert.equal(JSON.parse(report).layers,2);
  for(const text of [service.projects[0].id,service.projects[0].organization_id,'Mốc A','test-session','http','108.438'])
    assert.ok(!report.includes(text));
  await dlg.getByText('Giới thiệu và cài đặt').click();await dlg.getByRole('button',{name:'Tải xuống'}).click();
  assert.equal(await page.evaluate(()=>window.installs),1);
});
