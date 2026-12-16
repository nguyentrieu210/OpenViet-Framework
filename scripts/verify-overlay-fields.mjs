import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {expect} from '@playwright/test';
import {session} from '../e2e/parity/session.mjs';
const binary=readFileSync('packages/workbench/src/gis/overlay.wasm');
const module=await WebAssembly.compile(binary);
const box=(x,y,w=1,h=w)=>({type:'Polygon',coordinates:[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]]});
function run(op,a,b){
  const k=new WebAssembly.Instance(module).exports,p=k.address();
  for(const [side,data] of [a,b].entries()){
    const bytes=Buffer.from(JSON.stringify(data));
    new Uint8Array(k.memory.buffer,p,bytes.length).set(bytes);
    assert.equal(k.add(bytes.length,side),1);
  }
  assert.equal(k.prepare(op),1);
  const out=[];
  for(;;){
    const n=k.next();
    if(!n)return out;
    if(n===-4)continue;
    assert(n>0);
    out.push(JSON.parse(Buffer.from(k.memory.buffer,p,n)));
  }
}
import {columns,combine} from '../packages/workbench/src/gis/overlayFields.ts';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(id,c,next){return next(id==='./overlayPages'?id+'.ts':id,c)}});
const {saveOverlay}=await import('../packages/workbench/src/gis/overlaySave.ts');
hook.deregister();
if(!process.argv.includes('--fixtures'))execFileSync(process.execPath,['scripts/verify-overlay.mjs'],{stdio:'inherit'});
test('Attributed WASM operations and collisions',()=>{
  const ids=op=>run(op+5,[box(0,0,3)],[box(-1,0,2),box(2,0,2)]).map(([i,j])=>[i,j]);
  assert.deepEqual(ids(0),[[0,null]]);
  assert.deepEqual(ids(1),[[0,1],[0,2]]);
  assert.deepEqual(ids(2),[[0,null]]);
  assert.deepEqual(ids(3),[[0,1],[0,2],[0,null],[null,1],[null,2]]);
  assert.deepEqual(ids(4),[[0,null],[null,1],[null,2]]);
  const hole=box(0,0,5);hole.coordinates.push(box(1,1,3).coordinates[0].reverse());
  assert.deepEqual(run(6,[box(2,2)],[hole]),[]);
  const fields=['fid','n','s','v'].map(id=>({id,name:id}));
  assert.deepEqual(combine(columns([{fields},{fields}],1),{id:'1',properties:{fid:false,n:0,s:'',v:null}}),
    {a_fid:'1',a_fid_2:false,a_n:0,a_s:'',a_v:null,b_fid:null,b_fid_2:null,b_n:null,b_s:null,b_v:null});
});
process.env.OVF_GIS_DIST='apps/web/dist';
test('Save joined attributes through the hosted UI',async t=>{
  const {page,button,service}=await session(t);
  const original=structuredClone(service.layers);
  await page.route('**/processing/algorithms',r=>r.fulfill({json:{items:[]}}));
  let ops;
  await page.route('**/sources/*/changesets',route=>{
    const body=route.request().postDataJSON(),{wire,items}=service.layers[2];
    assert(route.request().url().endsWith('/sources/'+wire.source_id+'/changesets'));
    ops=body.operations;
    items.push(...ops.map(o=>({feature_id:o.feature_id,attributes:o.properties,geometry_state:'present',geometry:o.geometry})));
    wire.source.feature_count=items.length;
    wire.source.content_revision='a'.repeat(64);
    return route.fulfill({json:{organization_id:wire.organization_id,project_id:wire.project_id,id:crypto.randomUUID(),
      source_id:wire.source_id,operation_id:body.operation_id,base_content_revision:body.base_content_revision,
      resulting_content_revision:wire.source.content_revision,status:'committed',operation_count:ops.length}});
  });
  await button('Công cụ PostGIS').click();await button('Trên máy').click();
  const d=page.locator('.ovg-process');
  await d.getByRole('button',{name:'Chồng lớp',exact:true}).click();
  await d.locator('[name=overlayOp]').selectOption('1');
  await button('Chạy chồng lớp').click();
  await d.getByLabel('Tên lớp mới').fill('Kết quả giao');
  await button('Lưu lớp mới vào PostGIS').click();
  await expect.poll(async()=>await d.innerText()).toMatch(/Đã lưu Kết quả giao|Đã xác nhận|không có quyền/i);
  assert.match(await d.innerText(),/Đã lưu Kết quả giao · 2/);
  assert.equal(ops.length,2);
  assert.deepEqual(ops[0].properties,{a_fid:'a',a_name:'Mốc A',b_fid:'boundary',b_name:'Khu khảo sát'});
  assert.deepEqual(service.layers.slice(0,2),original);
});
test('Lost second receipt, resume, recheck pins and deny stale or read-only saves',async()=>{
  const layers=['a','b'].map(id=>({id,name:id,sourceId:id,geometryType:'MultiPoint',readable:true,canExport:true,
    processable:true,contentRevision:'1',featureCount:1,fields:[{id:'key',name:'Tên',type:'text'}]}));
  const values=new Map(),log=new Map(),created=new Set();
  let dest,edit=true,attempts=0;
  const client={
    layers:async()=>layers,rights:async()=>({edit}),
    resolveSource:async(_,id)=>id==='dest'?dest:layers.find(l=>l.id===id),
    createLayer:async(_,input,operation)=>{
      created.add(operation);
      dest??={...input,id:'dest',sourceId:'new',featureCount:0,nativeCrs:4326,canCreate:true,contentRevision:'0',schemaRevision:'1'};
      return {layerId:dest.id,sourceId:dest.sourceId};
    },
    createOverlayBatch:async(target,key,rows)=>{
      attempts++;
      assert.equal(target.sourceId,'new');
      assert.equal(rows[0].properties.a_key,'bí mật');
      if(log.has(key))return log.get(key);
      assert.equal(target.contentRevision,dest.contentRevision);
      dest.featureCount+=rows.length;
      dest.contentRevision=String(dest.featureCount);
      log.set(key,dest.contentRevision);
      if(attempts===2)throw Error('lost');
      return dest.contentRevision;
    }
  };
  const feature={type:'Feature',properties:{a_fid:'1',a_key:'bí mật'},
    geometry:{type:'MultiPoint',coordinates:Array(1001).fill([106,11])}};
  const blob=new Blob(['{"type":"FeatureCollection","features":[\n',JSON.stringify(feature),'\n]}']);
  const save=()=>saveOverlay({client,scope:{},layers,blob,columns:columns(layers,0),name:'new',key:'actor',
    signal:new AbortController().signal,storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},report:()=>{}});
  edit=false;await assert.rejects(save(),/quyền/);assert.equal(created.size,0);
  edit=true;await assert.rejects(save(),/lost.*1000\/1001/);
  assert.equal((await save()).count,1001);
  assert.equal((await save()).count,1001);
  assert.equal(created.size,1);assert.equal(attempts,3);assert.equal(log.size,2);
  assert(!JSON.stringify([...values]).includes('bí mật'));
  dest.contentRevision='changed';await assert.rejects(save(),/chỉnh sửa/);
});
