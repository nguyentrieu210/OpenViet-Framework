// Disposable local PostgreSQL + dev API only. Never collect SQL texts or credentials.
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
const base = new URL(process.env.OVF_API_PROXY);
assert.equal(base.hostname, '127.0.0.1');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.OVF_DISPOSABLE_DB, 'yes');
const tenant = '3cd5a831-98a0-4029-a5c0-b262e0f0498d';
const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const now = Math.floor(Date.now()/1000);
const signed = encode({alg:'HS256',typ:'JWT'}) + '.' + encode({
  iss:'openviet-framework',aud:'ovf-api',sub:'fixture',tenant_id:tenant,roles:['admin'],iat:now,exp:now+3600
});
const token = signed + '.' + createHmac('sha256',process.env.OVF_AUTH_SECRET).update(signed).digest('base64url');
async function api(path, method='GET', data, key) {
  const res = await fetch(new URL(path,base), {method,headers:{
    Authorization:'Bearer '+token, 'Content-Type':'application/json', ...(key?{'Idempotency-Key':key}:{})
  }, body:JSON.stringify(data)});
  const body = await res.text();
  assert.ok(res.ok, res.status+' '+body.slice(0,300));
  return JSON.parse(body);
}
const path = '/api/docs/demo/Task';
if (process.argv.includes('--seed')) {
  for(let batch=0;batch<32;batch++) {
    await api('/api/document-batches','POST',Array.from({length:32},(_,index)=>({
      app:'demo',doctype:'Task',data:{subject:'Fixture '+(batch*32+index),status:'open',priority:index%4+1}
    })), 'fixture-'+batch);
  }
  process.exit(0);
}
const stats = () => Number(execFileSync('psql',['-XAt','-v','ON_ERROR_STOP=1','-c',
  "SELECT coalesce(sum(calls),0) FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND userid='ovf_app'::regrole"
],{encoding:'utf8'}));
const first = await api(path+'?limit=1');
assert.equal(first.total,1024);
const id = first.items[0].id;
let version = first.items[0].version;
const filter = encodeURIComponent(JSON.stringify([{field:'priority',op:'gte',value:4}]));
const results={id,version};
for(const [label,run] of Object.entries({
  list:async()=>assert.equal((await api(path+'?limit=25')).total,1024),
  filter:async()=>assert.equal((await api(path+'?limit=25&filters='+filter)).total,256),
  form:async()=>assert.equal((await api(path+'/'+id)).id,id),
  save:async()=>assert.equal((await api(path+'/'+id,'PATCH',{
    expected_version:version,data:{subject:'Edited '+version}
  })).version,++version)
})){
  for(let i=0;i<8;i++) await run();
  const before=stats(), samples=[];
  for(let i=0;i<60;i++){
    const start=performance.now();
    await run();
    samples.push(+(performance.now()-start).toFixed(3));
  }
  const statements=(stats()-before)/samples.length;
  const sorted=samples.toSorted((a,b)=>a-b);
  results[label]={p50:sorted[29],p95:sorted[56],statements,samples};
  console.error(label,sorted[29],sorted[56],statements);
}
console.log(JSON.stringify(results,null,2));
