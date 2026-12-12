// Restore scripts/metadata-benchmark.mjs --seed into a fresh loopback DB for each run.
import {execFileSync} from 'node:child_process';
import {strict as assert} from 'node:assert';
const url=new URL(process.env.OVF_API_PROXY);
assert.equal(url.hostname,'127.0.0.1');
assert.equal(process.env.OVF_DISPOSABLE_DB,'yes');
assert.equal(process.env.PGHOST,'127.0.0.1');
const cli=process.argv[2];
const count=Number(process.argv[3]);
assert.ok([1,8].includes(count));
const tenant='3cd5a831-98a0-4029-a5c0-b262e0f0498d';
const path='/api/docs/demo/Task';
const stats=()=>Number(execFileSync('psql',['-XAt','-v','ON_ERROR_STOP=1','-c',
  "SELECT coalesce(sum(calls),0) FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND userid='ovf_app'::regrole"
],{encoding:'utf8'}));
const clients=Array.from({length:count},(_,i)=>{
  const token=execFileSync(cli,['mint-token',tenant,'bench'+i,'admin'],{encoding:'utf8'}).trim();
  return async function api(suffix,data,status=200) {
    const res=await fetch(new URL(path+suffix,url),{method:data?'PATCH':'GET',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:data?JSON.stringify(data):undefined});
    const payload=await res.json();
    if(status) assert.equal(res.status,status);
    return {payload,status:res.status};
  };
});
const first=(await clients[0]('?limit=10&sort_by=id&sort_dir=asc')).payload;
assert.equal(first.total,1024);
const docs=first.items.slice(0,count);
assert.ok(docs.every(r=>r.version===1));
const filter=encodeURIComponent(JSON.stringify([{field:'priority',op:'gte',value:4}]));
const report={clients:count,rows:first.total,warmupPerUser:4,samplesPerUser:40};
for(const [key,action] of Object.entries({
  list: async api=>assert.equal((await api('?limit=25')).payload.total,1024),
  filter:async api=>assert.equal((await api('?limit=25&filters='+filter)).payload.total,256),
  form:async (api,r)=>assert.equal((await api('/'+r.id)).payload.id,r.id),
  save:async (api,r)=>{const next=(await api('/'+r.id,{expected_version:r.version,data:{subject:'Updated '+r.version}})).payload;
    assert.equal(next.version,++r.version);}
})){
  const samples=[];
  async function run(n,collect){
    await Promise.all(clients.map(async (api,i)=>{
      for(let j=0;j<n;j++){
        const start=performance.now();
        await action(api,docs[i]);
        if(collect) samples.push(+(performance.now()-start).toFixed(3));
      }
    }));
  }
  await run(report.warmupPerUser,false);
  const before=stats(), start=performance.now();
  await run(report.samplesPerUser,true);
  const elapsed=performance.now()-start;
  const sorted=samples.toSorted((a,b)=>a-b);
  const p=f=>sorted[Math.ceil(f*samples.length)-1];
  report[key]={p50:p(.5),p95:p(.95),rps:+(1000*samples.length/elapsed).toFixed(2),
    statements:(stats()-before)/samples.length,samples};
}
if(count>1) {
  const target=first.items.at(-1);
  const results=await Promise.all(clients.map((api,i)=>api('/'+target.id,
    {expected_version:1,data:{subject:'Winner '+i}},0)));
  assert.equal(results.filter(r=>r.status===200).length,1);
  assert.equal(results.filter(r=>r.status===409).length,count-1);
  assert.equal((await clients[0]('/'+target.id)).payload.version,2);
  report.sharedDraft={success:1,conflicts:count-1};
}
console.log(JSON.stringify(report,null,2));
