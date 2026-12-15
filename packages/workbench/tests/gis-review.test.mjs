import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completeSeries,instant,timeline} from '../src/gis/timeSeries.ts';
const event=(id,start,end)=>({id,properties:{start,end}});
const a='2024-02-29T00:00:00Z',b='2024-02-29T01:00:00Z',c='2024-02-29T01:30:00Z';
test('UTC timestamps check calendar dates, precision and offsets before parsing',()=>{
  assert.equal(instant('2024-02-29T07:00:00.123456789+07:00'),instant(a)+123);
  for(const raw of ['0000-01-01T00:00:00Z','2023-02-29T00:00:00Z','2024-04-31T01:00:00Z',
    '2024-01-01T24:00:00Z','2020-02-02T00:00:00+00:60',c.slice(0,-1),null,false])assert.equal(instant(raw),null);
  const plan=timeline([event('x',b),event('y','2024-02-29T01:00:00+07:00'),event('z',null)],'start');
  assert.equal(plan.invalid,1);
  assert.deepEqual(plan.frames,[instant(a)-86400000,instant(a)]);
  assert.equal(plan.at(0)[0].id,'y');
});
test('spans and instants respect clipped half-open playback windows',()=>{
  const rows=[event('i',a,a),event('j',b,b),event('p',a,c),event('q',a,b),event('k',c,c),event('bad',b,a)];
  const range={from:a,until:c,minutes:60,endField:'end'};
  const plan=timeline(rows,'start',range);
  assert.equal(plan.invalid,1);
  assert.deepEqual(plan.at(0).map(r=>r.id),['i','p','q']);
  assert.deepEqual(plan.at(1).map(r=>r.id),['j','p']);
  assert.deepEqual(plan.at(2),[]);
  for(const change of [{from:b,until:a},{minutes:0},{minutes:1.5},{minutes:527041},{minutes:1,until:'2024-03-22T01:00:00Z'}])
    assert.throws(()=>timeline(rows,'start',{...range,...change}));
});
test('complete temporal source is bounded, revision-pinned by client, abortable and never truncated',async()=>{
  const layer={readable:true,processable:true,fields:[{type:'timestamp'}],featureCount:2};
  const controller=new AbortController();
  const fetch=(features,patch={})=>completeSeries({features},{projectId:'one'},{...layer,...patch},controller.signal);
  const pages=async(scope,source,after)=>after?{features:[event('b',b)],next:null}:{features:[event('a',a)],next:'a'};
  assert.deepEqual((await fetch(pages)).map(r=>r.id),['a','b']);
  for(const patch of [{featureCount:5001},{featureCount:null},{readable:false},{processable:false},{fields:[]}]){
    await assert.rejects(fetch(()=>assert.fail('unexpected read'),patch),/5.000|sẵn sàng/);
  }
  await assert.rejects(fetch(async()=>({features:[event('a',a)],next:'a'})),/đầy đủ/);
  await assert.rejects(fetch(async()=>({features:[],next:null})),/đầy đủ/);
  await assert.rejects(fetch(async()=>{controller.abort();return {features:[],next:null}}),{name:'AbortError'});
});
