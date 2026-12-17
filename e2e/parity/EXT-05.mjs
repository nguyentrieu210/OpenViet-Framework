import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';
import {registerHooks} from 'node:module';
import {legacyProject,projectRef} from '../../packages/workbench/src/gis/projectLink.ts';
test('EXT-05 · UUID-only project links, repeated or malformed project references fail closed',()=>{
  const a=crypto.randomUUID(),b=crypto.randomUUID();
  assert.equal(legacyProject('/app/organizations/'+a+'/projects/'+b+'/map'),'/app?app=openviet_gis&ovg_org='+a+'&ovg_project='+b);
  for(const path of ['/app/organizations/invalid/projects/'+b,'//organizations/'+a+'/projects/'+b,'/app/organizations/'+a+'/projects/'+b+'/grant'])
    assert.equal(legacyProject(path),undefined);
  assert.equal(projectRef(new URLSearchParams('ovg_org='+a+'&ovg_project='+b+'&ovg_project='+b)),null);
});
test('EXT-05 · resolve old project inside Framework, refuse another organization even with a recent project',async t=>{
  const {page,service}=await session(t);
  const p=service.projects[0],origin=new URL(page.url()).origin;
  const legacy=org=>origin+'/app/organizations/'+org+'/projects/'+p.id+'/map?token=reject-me';
  await page.goto(legacy(p.organization_id));
  await expect(page.getByTestId('gis-map-canvas')).toBeVisible();
  assert.ok(page.url().includes('ovg_project='+p.id));assert.ok(!page.url().includes('reject-me'));
  await page.goto(legacy(crypto.randomUUID()));
  await expect(page.getByText(/Liên kết không thuộc/)).toBeVisible();
  await expect(page.getByTestId('gis-map-canvas')).toHaveCount(0);
});
test('EXT-05 · sign-in return keeps only canonical GIS and ERP project links',async()=>{
  globalThis.window??={location:{origin:'http://127.0.0.1:17125'}};
  const hook=registerHooks({resolve(id,c,next){return next(id==='../gis/projectLink'?id+'.ts':id,c)}});
  const {safeReturnTo,pendingDestination}=await import('../../packages/workbench/src/identity/navigation.ts');hook.deregister();
  const a=crypto.randomUUID(),b=crypto.randomUUID(),q='ovg_org='+a+'&ovg_project='+b;
  const gis='/app?app=openviet_gis&'+q,erp='/app?app=openviet_erp&module=gis-expenses&'+q;
  assert.equal(safeReturnTo(gis+'&token=reject'),gis);
  assert.equal(safeReturnTo('/app?app=openviet_erp&module=gis-expenses&ovg_org='+a.toUpperCase()+'&ovg_project='+b+'&code=x'),erp);
  assert.equal(safeReturnTo('/organizations/'+a+'/projects/'+b+'/map?token=x'),gis);
  for(const bad of [gis+'&ovg_project='+b,'/app?app=openviet_erp&module=gis-expenses&ovg_org='+a])assert.equal(safeReturnTo(bad),'/');
  assert.equal(pendingDestination(erp,true),'/setup?next='+encodeURIComponent(erp));
  assert.equal(pendingDestination(gis,false),'/setup');
});
