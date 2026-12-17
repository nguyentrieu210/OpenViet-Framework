import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

import {execFileSync} from 'node:child_process';
import {collector,lasHeader,limits} from '../../packages/workbench/src/gis/cloudLoad.ts';
function las(n=3){
  const b=Buffer.alloc(227+n*20);
  b.write('LASF');b[24]=1;b[25]=2;b.writeUInt16LE(227,94);b.writeUInt32LE(227,96);
  b.writeUInt16LE(20,105);b.writeUInt32LE(n,107);
  for(let j=0;j<3;j++)b.writeDoubleLE(0.01,131+j*8);
  for(let i=0;i<n;i++)for(let j=0;j<3;j++)b.writeInt32LE(i*100,227+i*20+j*4);
  return b;
}
function glbPoint(){
  const doc=JSON.stringify({buffers:[{byteLength:12}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    accessors:[{componentType:5126,type:'VEC3',count:1,bufferView:0}],bufferViews:[{buffer:0,byteLength:12}]});
  const l=Math.ceil(doc.length/4)*4;
  const raw=Buffer.alloc(40+l,32);raw.write('glTF');raw.writeUInt32LE(2,4);raw.writeUInt32LE(raw.length,8);
  raw.writeUInt32LE(l,12);raw.write('JSON',16);raw.write(doc,20);raw.writeUInt32LE(12,20+l);raw.writeUInt32LE(0x004e4942,24+l);
  for(let j=0;j<3;j++)raw.writeFloatLE(j*2,28+l+j*4);
  return raw;
}
test('EXT-08 · LAS byte bounds and stable bounded region sample',()=>{
  const b=las(),v=new DataView(b.buffer,b.byteOffset,b.length);assert.equal(lasHeader(v).count,3);
  b.writeUInt32LE(2000001,107);assert.throws(()=>lasHeader(v));
  assert.throws(()=>limits('3 2 1 0'));
  const out=collector(100000,100,'test',limits('0 0 1000 1000'));
  for(let i=0;i<100000;i++)out.add(i,i,i);
  const c=out.finish();assert.equal(c.inside,1001);assert.equal(c.points.byteLength,2400);
});
test('EXT-08 · worker decodes LAS, LAZ, COPC, EPT and 3D Tiles roots, region and cancellation',async t=>{
  const {page,button}=await session(t);
  await button('Xem').click();await page.getByRole('menuitem',{name:'Đám mây điểm và lưới'}).click();
  const input=page.getByLabel('Mở dữ liệu 3D');
  const panel=page.locator('.ovg-spatial-review').filter({has:input});
  const file=(name,buffer)=>({name,mimeType:'application/octet-stream',buffer});
  const fixture=name=>execFileSync('git',['-C',process.env.OVF_LEGACY_GIS||'../legacy-gis','show','0c49d376:apps/frontend/src/fixtures/point-cloud/'+name],{maxBuffer:2000000});
  await input.setInputFiles(file('test.las',las()));await expect(panel).toContainText('LAS · 3 hiển thị');
  await page.getByLabel('Vùng dữ liệu 3D').fill('0.5 0.5 1.5 1.5');await button('Lọc vùng').click();
  await expect(panel).toContainText('1 trong vùng / 3');
  const laz=fixture('ellipsoid-1.4.laz');
  await input.setInputFiles(file('test.laz',laz));await expect(panel).toContainText('LAZ ·',{timeout:15000});
  const copc=fixture('ellipsoid.copc.laz');
  await input.setInputFiles(file('test.copc.laz',copc));await expect(panel).toContainText('COPC ·',{timeout:15000});
  await input.setInputFiles([file('ept.json',Buffer.from(JSON.stringify({dataType:'laszip',bounds:[0,0,0,1,1,1]}))),file('0-0-0-0.laz',laz)]);
  await expect(panel).toContainText('EPT · ô gốc');
  const tileset=uri=>file('tileset.json',Buffer.from(JSON.stringify({asset:{version:'1.0'},root:{content:{uri}}})));
  await input.setInputFiles([tileset('../0.glb'),file('0.glb',glbPoint())]);
  await expect(panel.getByRole('alert')).toContainText('cùng thư mục');
  await input.setInputFiles([tileset('0.glb'),file('0.glb',glbPoint())]);
  await expect(panel).toContainText('3D Tiles · ô gốc · tọa độ cục bộ · 1 hiển thị');
  await input.setInputFiles(file('slow.las',las(120000)));
  await input.setInputFiles(file('new.las',las(7)));await expect(panel).toContainText('LAS · 7 hiển thị');
});

test('EXT-08 · fixed-size triangular CDF1, local GLB positions, truncated input rejected',async()=>{
  const {registerHooks}=await import('node:module');
  const hook=registerHooks({resolve(id,c,next){return next(id==='./cloudLoad'?id+'.ts':id,c)}});
  const {netcdf,glb}=await import('../../packages/workbench/src/gis/cloudMesh.ts');hook.deregister();
  const b=new ArrayBuffer(1024),v=new DataView(b);
  let p=0;
  function w(...values){for(const n of values){v.setUint32(p,n);p+=4}}
  function s(name){w(name.length);new Uint8Array(b,p,name.length).set(Buffer.from(name));p+=4*Math.ceil(name.length/4)}
  w(0x43444601,0,10,2);s('nodes');w(3);s('faces');w(1,0,0,11,4);
  for(const [i,name] of ['x','y','z'].entries()){
    s(name);w(1,0,0,0,5,12,512+i*12);
    for(let j=0;j<3;j++)v.setFloat32(512+i*12+j*4,i===j?1:0);
  }
  s('face_nodes');w(2,1,0,0,0,4,12,548);
  p=548;w(0,1,2);
  assert.deepEqual([...netcdf(v,100).faces],[0,1,2]);
  assert.throws(()=>netcdf(new DataView(b,0,512),100));
  const raw=glbPoint();
  assert.deepEqual([...glb(new DataView(raw.buffer,raw.byteOffset,raw.length),100).points],[0,2,4]);
});
