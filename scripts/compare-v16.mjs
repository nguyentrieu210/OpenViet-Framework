// Local comparison of REST behavior. Both inputs must be disposable fixtures.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const env = process.env;
assert.equal(env.OVF_DISPOSABLE_DB, 'yes');
const base = new URL(env.OVF_API_PROXY);
const reference = new URL(env.FRAPPE_QA_ORIGIN);
for (const url of [base, reference]) {
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.protocol,'http:');
  assert(!url.username && !url.password);
}
assert(env.FRAPPE_QA_TOKEN && env.OVF_AUTH_SECRET);
const tenant = '3cd5a831-98a0-4029-a5c0-b262e0f0498d';
const token = execFileSync(process.argv[2],['mint-token',tenant,'fixture','admin'],{encoding:'utf8'}).trim();
const ov = '/api/docs/demo/Task';
const fr = '/api/resource/OVF%20Bench%20Task';
const client = (origin,authorization) => async(path, method='GET', data) => {
  const response = await fetch(new URL(path,origin),{method,redirect:'error',
    headers:{...(origin===reference?{'X-Frappe-Site-Name':'localhost'}:{}),Authorization:authorization,'Content-Type':'application/json'},
    body:JSON.stringify(data),signal:AbortSignal.timeout(15000)});
  const bytes=await response.arrayBuffer();
  assert.equal(response.status,200,method+' '+path+' HTTP '+response.status);
  return JSON.parse(Buffer.from(bytes));
};
const f=client(reference,'token '+env.FRAPPE_QA_TOKEN), o=client(base,'Bearer '+token);
const fq=(start=0,filtered=false)=>fr+'?'+new URLSearchParams({
  fields:JSON.stringify(['name','subject','priority','state']),limit_start:start,limit_page_length:25,
  order_by:'modified desc',filters:JSON.stringify(filtered?[['priority','>=',4]]:[])});
const oq=(start=0,filtered=false)=>ov+'?'+new URLSearchParams({
  limit:25,offset:start,filters:JSON.stringify(filtered?[{field:'priority',op:'gte',value:4}]:[])});
// Prove dataset equality before timing. Select the same record for the write stream.
const records=[];
for(const isF of [true,false]) {
  const rows=[];
  for(let start=0;start<1024;start+=25) {
    const part=isF?(await f(fq(start))).data:(await o(oq(start))).items;
    rows.push(...part);
  }
  assert.equal(rows.length,1024);
  const byName=new Map(rows.map(r=>[isF?r.subject:r.data.subject,r]));
  for(let i=0;i<1024;i++){
    const r=byName.get('Fixture '+i);
    assert(r);
    assert.equal(isF?r.priority:r.data.priority,i%4+1);
    assert.equal(isF?r.state:r.data.status,'open');
  }
  records.push(byName.get('Fixture 11'));
}
assert.equal((await f(fq(250,true))).data.length,6);
assert.equal((await o(oq(250,true))).total,256);
const fp=fr+'/'+encodeURIComponent(records[0].name),op=ov+'/'+records[1].id;
let version=records[1].version;
const results={rows:1024,filtered:256,warmup:8,n:60,frappe:{},openviet:{}};
for(const action of ['list','filter','form','save']){
  const samples={frappe:[],openviet:[]};
  async function run(key,i) {
    const isF=key==='frappe';
    const start=performance.now();
    if(action==='list'||action==='filter'){
      const filter=action==='filter';
      const rows=isF?(await f(fq(0,filter))).data:(await o(oq(0,filter))).items;
      assert.equal(rows.length,25);
      if(filter) assert(rows.every(r=>(isF?r.priority:r.data.priority)===4));
    }else if(action==='form'){
      const value=isF?(await f(fp)).data:(await o(op)).data;
      assert.equal(value.subject,'Fixture 11');
    }else{
      const subject='Edited '+i;
      const record=isF?(await f(fp,'PUT',{subject})).data:
        await o(op,'PATCH',{expected_version:version,data:{subject}});
      if(!isF) assert.equal(record.version,++version);
      assert.equal(isF?record.subject:record.data.subject,subject);
    }
    if(i>=0) samples[key].push(+(performance.now()-start).toFixed(3));
  }
  for(let i=-results.warmup;i<results.n;i++){
    for(const key of (i%2?['frappe','openviet']:['openviet','frappe'])) await run(key,i);
  }
  for(const [key,values] of Object.entries(samples)){
    const sorted=values.toSorted((a,b)=>a-b);
    results[key][action]={p50:sorted[29],p95:sorted[56],samples:values};
  }
}
console.log(JSON.stringify(results,null,2));
