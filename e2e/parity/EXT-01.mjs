import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import {registerHooks} from 'node:module';
import {gisFixture} from '../gis-fixtures.mjs';
const hooks=registerHooks({resolve(id,c,next){return next(['./api','./mapGeometry'].includes(id)?id+'.ts':id,c)}});
const {snapshot,inspectArchive,restoreArchive}=await import('../../packages/workbench/src/gis/archive.ts');
const {GisClient}=await import('../../packages/workbench/src/gis/api.ts');
hooks.deregister();
async function fixture(){
  const svc=gisFixture();svc.layers[0].items.pop();svc.layers[0].wire.source.feature_count=1;
  const scope={organizationId:svc.projects[0].organization_id,projectId:svc.projects[0].id};
  const client=new GisClient(async(path,init)=>{
    const result=svc.respond(path,init.method,init.headers,init.body?JSON.parse(init.body):undefined);
    return Response.json(result.json,{status:result.status});
  });
  const signal=new AbortController().signal,base=await client.readMap(scope);
  const {blob,sha}=await snapshot(client,base,signal);
  return {client,svc,scope,signal,blob,sha};
}
test('EXT-01 · two layers restored into an isolated project with new source IDs and preserved features',async()=>{
  const {client,svc,scope,blob,sha,signal}=await fixture();
  const before=structuredClone(svc.layers);
  const out=await restoreArchive(client,scope,blob,sha,'Bản sao 01',signal);
  assert.notEqual(out.id,scope.projectId);
  assert.deepEqual(svc.layers.slice(0,2),before);
  assert.deepEqual(svc.layers[2].items,before[1].items);
  assert.deepEqual(svc.layers[3].items,before[0].items);
  assert.equal(svc.maps.get(out.id).configuration.layers.length,2);
  assert.equal(svc.writes.length,2);
});
test('EXT-01 · corrupted file, tenant boundary, revoked export and changed SHA stop before creating a project',async()=>{
  const {client,svc,scope,blob,sha,signal}=await fixture();
  const copy=(file,hash=sha)=>restoreArchive(client,scope,file,hash,'Chưa tạo',signal);
  await assert.rejects(copy(new Blob([(await blob.text()).replace('Mốc A','Mốc B')])),/hỏng/);
  await assert.rejects(copy(blob,'0'.repeat(64)),/phiên bản/);
  await assert.rejects(inspectArchive(client,{...scope,organizationId:crypto.randomUUID()},blob,signal),/tổ chức/);
  svc.layers[0].wire.capabilities.find(c=>c.name==='export').actor_authorized=false;
  await assert.rejects(copy(blob),/quyền xuất/);
  assert.equal(svc.projects.length,1);assert.equal(svc.writes.length,0);
});
