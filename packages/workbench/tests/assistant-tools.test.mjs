import test from 'node:test';
import assert from 'node:assert/strict';
import {mapTools} from '../src/gis/assistant.ts';
import {readStream,safeTool} from '../src/assistantTools.ts';

test('Map search respects visible, readable layers, paging, edits and scope',()=>{
  const chosen=[];
  const layer=(id,visible,readable)=>({visible,meta:{id,name:id,readable,fields:[{name:'Tên',id:'name'}]},
    features:[{id:'x',properties:{name:'Đồng Nai'},geometry:{type:'Point'}}],next:'more'});
  const m={layers:[layer('visible',true,true),layer('hidden',false,true),layer('restricted',true,false)],choose:(...args)=>chosen.push(args)};
  const ask=mapTools();
  const summary=ask(m,{name:'list_layers'}).message;
  assert.match(summary,/1 lớp hiển thị · 1 đối tượng/);
  assert.match(summary,/chưa tải hết/);
  assert.doesNotMatch(summary,/restricted|hidden/);
  const {hits}=ask(m,{name:'find_features',query:'dong'});
  assert.equal(hits.length,1);
  const select={name:'focus_feature',query:hits[0].key};
  assert.equal(safeTool(select),false);
  ask({...m,busy:true},select);
  mapTools()(m,select);
  ask({...m,layers:[]},select);
  assert.equal(chosen.length,0);
  ask(m,select);
  assert.deepEqual(chosen,[[{layerId:'visible',featureId:'x'},true]]);
  assert.match(ask({...m,selected:chosen[0][0]},{name:'read_selection'}).message,/Tên · Đồng Nai/);
  assert.throws(()=>ask(m,{name:'delete'}));
});

test('Streaming publishes partial text, rejects unfinished replies, unknown or unrequested actions',async()=>{
  const chunks=[];
  const respond=data=>new Response(data.map(s=>'data: '+s+'\r\n\r\n').join(''));
  const step=JSON.stringify({choices:[{delta:{content:'Việt'}}]});
  const result=await readStream(respond([step,step,'[DONE]']),s=>chunks.push(s),false);
  assert.deepEqual(chunks,['Việt','ViệtViệt']);
  assert.equal(result.choices[0].message.content,'ViệtViệt');
  await assert.rejects(readStream(respond([step]),()=>{},false));
  await assert.rejects(readStream(respond(['{"proposal":[{"name":"remove"}]}']),()=>{},true));
  await assert.rejects(readStream(respond(['{"proposal":[{"name":"list_layers"}]}']),()=>{},false));
});
