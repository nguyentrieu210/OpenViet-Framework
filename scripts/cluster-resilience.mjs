// Local integration and soak test using the real generated SDK, two API
// processes and one disposable PostgreSQL cluster. No load against arbitrary URLs.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {lab} from './local-api-lab.mjs';
const seconds=Number(process.env.OVF_SOAK_SECONDS ?? 60);
assert(Number.isInteger(seconds) && seconds>=5 && seconds<=3600);
const t=await lab();
try {
  const connect=await t.sdk('resilience','Ticket');
  const modules=join(t.root,'modules');
  t.app('build',join(t.root,'resilience'),'--modules-dir',modules);
  const passive=await t.start(modules,false);
  assert.equal((await fetch(passive.origin+'/api/health')).status,200);
  await passive.stop();
  console.error('PASS read-only connection: health 200, ready 503');
  const first=await t.start(modules),second=await t.start(modules);
  const token=t.token('maker','editor');
  const origins=[first.origin,second.origin];
  const use=urls=>connect(urls,token)('Ticket');
  const primary=use(first.origin),secondary=use(second.origin);
  const saved=await primary.create({title:'Initial'});
  assert.equal((await secondary.get(saved.id)).version,1);
  // Lose the HTTP response after the transaction commits on the first process.
  let dropped=0;
  const proxy=createServer(async(req,res)=>{
    try {
      assert.equal(req.method,'POST');
      assert.equal(req.url,'/api/docs/resilience/Ticket');
      const chunks=[];
      for await(const part of req) chunks.push(part);
      const r=await fetch(first.origin+req.url,{method:'POST',redirect:'error',
        headers:{Authorization:req.headers.authorization,'Content-Type':'application/json',
          'Idempotency-Key':req.headers['idempotency-key']},body:Buffer.concat(chunks)});
      assert.equal(r.status,201);
      await r.arrayBuffer();
      dropped++;
    } finally {res.destroy();}
  });
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  try {
    const d=await use(['http://127.0.0.1:'+proxy.address().port,second.origin])
      .create({title:'Response lost'},'committed');
    assert.equal(d.version,1);
    assert.equal(dropped,1);
    assert.equal((await secondary.list()).total,2);
    assert.equal((await primary.create({title:'Response lost'},'committed')).id,d.id);
  } finally {proxy.close();}
  console.error('PASS committed response lost, retry on second node produced one document');
  const clients=Array.from({length:8},(_,i)=>use(i%2?origins:origins.toReversed()));
  const race=await Promise.allSettled(clients.map((c,i)=>c.update(saved.id,1,{title:'race'+i})));
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(race.filter(r=>r.reason?.status===409).length,7);
  const docs=await Promise.all(clients.map((c,i)=>c.create({title:'private'+i})));
  const start=performance.now(), samples={get:[],list:[],save:[]};
  let crash=null,restart=null,failover=null,back;
  const duties=clients.map(async(c,i)=>{
    let n=0;
    const doc=docs[i];
    while(performance.now()-start<seconds*1000){
      const kind=['get','list','save'][n++%3];
      const at=performance.now();
      if(kind==='get') assert.equal((await c.get(doc.id)).version,doc.version);
      if(kind==='list') assert.equal((await c.list({limit:10})).total,10);
      if(kind==='save'){
        // During the outage, only write via the known healthy endpoint.
        const writer=i%2 && !crash && at-start<seconds*150 ? primary : secondary;
        const row=await writer.update(doc.id,doc.version,{title:'v'+doc.version});
        assert.equal(row.version,++doc.version);
      }
      const end=performance.now();
      if(i%2 && crash && at>=crash && !failover && kind!=='save') failover=end-crash;
      samples[kind].push(+(end-at).toFixed(3));
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  });
  const outage=(async()=>{
    await new Promise(resolve=>setTimeout(resolve,seconds*300));
    await first.stop();
    crash=performance.now();
    await assert.rejects(use(origins).update(saved.id,2,{title:'unsafe replay'}));
    assert.equal((await secondary.get(saved.id)).version,2);
    await new Promise(resolve=>setTimeout(resolve,seconds*200));
    back=await t.start(modules);
    restart=performance.now();
    assert.equal((await use(back.origin).get(saved.id)).version,2);
  })();
  await Promise.all([...duties,outage]);
  assert(failover>0);
  for (const doc of docs) assert.equal((await use(back.origin).get(doc.id)).version,doc.version);
  const summary={seconds,clients:8,crashMs:Math.round(crash-start),restartMs:Math.round(restart-start),
    firstSuccessfulReadAfterStopMs:Math.round(failover),race:{success:1,conflicts:7}};
  for(const [k,values] of Object.entries(samples)){
    const s=values.toSorted((a,b)=>a-b);
    assert(s.length>0);
    summary[k]={count:s.length,p50:s[Math.ceil(s.length*.5)-1],p95:s[Math.ceil(s.length*.95)-1]};
  }
  console.log(JSON.stringify({summary,samples}));
} finally {await t.close()}
