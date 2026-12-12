// Integration fixture. Requires migrated disposable PostgreSQL and local CLI/server binaries.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFile, writeFile, mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {migrateV2} from './migrate-v2.mjs';

assert.equal(process.env.OVF_DISPOSABLE_DB,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const [cli,server,dir] = process.argv.slice(2).map(p=>resolve(p));
const root = await mkdtemp(join(dir,'toolroom-'));
const origin = new URL(process.env.OVF_API_PROXY);
assert.equal(origin.hostname,'127.0.0.1');
const env = {...process.env, OVF_BIND_ADDR:origin.host, OVF_OUTBOX_WORKER:'1',
  OVF_AUTH_SECRET:randomUUID()+randomUUID(), OVF_BLOB_DIR:join(root,'blobs')};
const cmd = (...args) => execFileSync(cli,args,{env,cwd:root,encoding:'utf8'}).trim();
const app = (...args) => JSON.parse(cmd('app',...args));
const tenant = randomUUID();
const token = (user,role,org=tenant) => cmd('mint-token',org,user,role,'1200');
const admin=token('installer','admin'), author=token('maker','editor');
const reviewer=token('checker','approver'), outsider=token('installer','admin',randomUUID());
const base='/api/docs/toolroom/Request';
async function call(who,method,path,body,status=200,extra={}) {
  const binary=Buffer.isBuffer(body);
  const res=await fetch(new URL(path,origin),{method,redirect:'error',
    headers:{Authorization:'Bearer '+who,'Content-Type':'application/json',...extra},
    body:binary?body:JSON.stringify(body)});
  const bytes=Buffer.from(await res.arrayBuffer());
  assert.equal(res.status,status,method+' '+path+' '+res.status+' '+bytes.toString('utf8',0,230));
  if(res.headers.get('content-type')?.includes('application/json')) return JSON.parse(bytes);
  return bytes;
}
const get=(who,path)=>call(who,'GET',path);
const install=()=>call(admin,'POST','/api/admin/apps',{app_id:'toolroom'});
const save=(file,obj)=>writeFile(file,JSON.stringify(obj,null,2));
const project=join(root,'toolroom');
app('new','toolroom','--dir',root,'--label','Kho dụng cụ','--doctype','Request');
const {connect}=await import(pathToFileURL(join(project,'client.mjs')));
const sdk=who=>connect(origin,who)('Request');
const manifest=join(project,'ovf.json'), schema=join(project,'doctypes','Request.json');
const field=(name,field_type='text',extra={})=>({name,label:name,field_type,in_list_view:true,...extra});
const transition=(action,from_state,to_state,role)=>({
  action,label:action,from_state,to_state,allowed_roles:[role],forbid_creator:role==='approver',
  require_comment:role==='approver',after_actions:['notify_creator']
});
const doc={name:'Request',label:'Phiếu mượn',version:1,title_field:'title',
  is_submittable:true,naming_series:'TOOL-.####',
  fields:[field('title','text',{required:true}),field('qty','integer'),field('internal')],
  workflow:{version:1,states:[
    {name:'draft',label:'Nháp',doc_status:'draft',is_initial:true},
    {name:'review',label:'Chờ duyệt',doc_status:'draft'},
    {name:'approved',label:'Đã duyệt',doc_status:'submitted'},
    {name:'cancelled',label:'Đã hủy',doc_status:'cancelled',is_terminal:true}
  ],transitions:[
    transition('send','draft','review','editor'),
    transition('reject','review','draft','approver'),
    transition('approve','review','approved','approver'),
    transition('cancel','approved','cancelled','approver')
  ]}
};
async function release(version,verify){
  const modules=join(root,'modules-'+version);
  await save(schema,{...doc,version});
  await save(manifest,{...JSON.parse(await readFile(manifest,'utf8')),version});
  assert.equal(app('test',project).tests,2);
  app('build',project,'--modules-dir',modules);
  const api=spawn(server,[],{cwd:root,env:{...env,OVF_MODULES_DIR:modules},windowsHide:true,stdio:'inherit'});
  const stopped=once(api,'exit');
  try {
    for(let attempt=0;attempt<100;attempt++){
      if(api.exitCode!==null) throw new Error('Local API stopped');
      const health=await fetch(new URL('/api/health',origin)).catch(()=>null);
      if(health?.ok) {
        assert.equal((await health.json()).storage_backend,'postgres');
        break;
      }
      await delay(150);
    }
    const metadata=await get(admin,'/api/doctypes/toolroom/Request');
    assert.equal(metadata.version,version);
    await verify();
  } finally {
    if(api.exitCode===null) api.kill();
    await stopped;
  }
}
let original;
await release(1,async()=>{
  assert.equal((await install()).installed_version,'1');
  original=await sdk(admin).create({title:'Kìm',qty:2,internal:'test-only'});
  assert.equal(original.doctype_version,1);
  console.log('PASS SDK scaffold, tests, build, v1 install and creation');
});
doc.fields.push(field('origin','select',{options:['legacy','new']}));
await release(2,async()=>{
  const entry=(await get(admin,'/api/admin/apps')).find(a=>a.app_id==='toolroom');
  assert.equal(entry.upgrade_available,true);
  assert.equal(await migrateV2(sdk(admin)),1);
  assert.equal(await migrateV2(sdk(admin)),0);
  assert.equal((await install()).installed_version,'2');
  const migrated=await sdk(admin).get(original.id);
  assert.deepEqual(migrated.data,{...original.data,origin:'legacy'});
  console.log('PASS v2 schema, migration replay, same ID and preserved values');
  await call(admin,'PUT','/api/permissions',{app:'toolroom',doctype:'Request',role:'editor',
    allow_read:true,allow_create:true,allow_update:true,allow_submit:false,allow_cancel:false,
    hidden_fields:['internal'], owner_only:true});
  const maker=sdk(author), checker=sdk(reviewer);
  const denied=async(promise,status=403)=>assert.rejects(promise,err=>err.status===status);
  await denied(maker.get(original.id));
  await denied(maker.create({title:'invalid',internal:'blocked'}));
  await denied(sdk(outsider).get(original.id),404);
  assert.equal((await maker.list()).total,0);
  let current=await maker.create({title:'Búa',qty:3,origin:'new'});
  const path=base+'/'+current.id;
  current=await sdk(admin).update(current.id,current.version,{internal:'private'});
  assert.equal((await maker.get(current.id)).data.internal,undefined);
  await denied(maker.update(current.id,current.version,{internal:'forbidden'}));
  await denied(maker.list({sort_by:'internal'}));
  const evidence=Buffer.from('toolroom evidence');
  const file=await call(author,'POST',path+'/attachments',evidence,201,{'Content-Type':'text/plain','X-Filename':'test.txt'});
  assert.deepEqual(await get(author,'/api/attachments/'+file.id+'/download'),evidence);
  await denied(sdk(admin).deleteDraft(current.id,current.version),409);
  await denied(maker.deleteDraft(current.id,current.version));
  console.log('PASS owner-only read/list, field read/write/sort, tenant, file round trip and deletion guards');
  const step=async(client,action,state,comment)=>{
    current=await client.workflow(current.id,current.version,action,comment);
    assert.equal(current.workflow_state,state);
  };
  await denied(checker.submit(current.id,current.version),409);
  await step(maker,'send','review');
  await denied(maker.workflow(current.id,current.version,'approve','Self'));
  await denied(maker.update(current.id,current.version,{qty:4}),409);
  await denied(checker.workflow(current.id,current.version,'reject'),400);
  await step(checker,'reject','draft','Sửa số lượng');
  current=await maker.update(current.id,current.version,{qty:4});
  assert.equal(current.data.internal,undefined);
  await step(maker,'send','review');
  await step(checker,'approve','approved','Đồng ý');
  await denied(checker.cancel(current.id,current.version),409);
  const pdf=await call(reviewer,'POST',path+'/print.pdf',{expected_version:current.version});
  assert.equal(pdf.toString('ascii',0,5),'%PDF-');
  await step(checker,'cancel','cancelled','Nhập nhầm');
  const amended=await maker.amend(current.id,current.version,{qty:5},'amend-1');
  assert.equal(amended.status,'draft');
  assert.notEqual(amended.id,current.id);
  assert.equal((await maker.amend(current.id,current.version,{qty:5},'amend-1')).id,amended.id);
  assert.equal((await sdk(admin).get(amended.id)).data.internal,undefined);
  const audit=await get(author,path+'/audit');
  assert(audit.some(e=>e.comment==='Sửa số lượng' && e.actor_id==='checker'));
  assert(!JSON.stringify(audit).includes('private'));
  assert.equal(JSON.parse((await get(admin,base+'/'+amended.id+'/audit'))[0].comment).source_document_id,current.id);
  const notices=(await get(author,'/api/notifications')).filter(n=>n.document_id===current.id);
  assert.equal(notices.length,5);
  console.log('PASS send, reject, revise, approve, print, cancel, amend, masked audit, five automated notices',pdf.length,'PDF bytes');
  const input={batch_id:randomUUID(),rows:[{title:'Cưa',qty:6,origin:'new'}]};
  assert.equal((await call(admin,'POST',base+'/import/preview',input)).valid_rows,1);
  for(let i=0;i<2;i++) assert.equal((await call(admin,'POST',base+'/import/apply',input)).applied_rows,1);
  const query={app:'toolroom',doctype:'Request',group_by:'status',aggregates:[{field:'qty',op:'sum',alias:'total_qty'}]};
  const result=await call(admin,'POST','/api/reports/run',query);
  assert.equal(result.total_records,4);
  assert.equal(result.rows.find(r=>r.status==='draft').total_qty,'13');
  const csv=await call(admin,'POST','/api/reports/export.csv',query);
  assert.match(csv.toString(),/draft,3,13/);
  const job=await call(admin,'POST','/api/jobs',{job_type:'report.snapshot',payload:query},201);
  let done;
  for(let i=0;i<60;i++){
    done=(await get(admin,'/api/jobs')).find(j=>j.id===job.id);
    if(done.status==='completed'||done.status==='failed') break;
    await delay(500);
  }
  assert.equal(done.status,'completed',JSON.stringify(done));
  assert.equal(done.result.total_records,4);
  console.log('PASS preview, retry-safe import, exact report, CSV, completed background report',JSON.stringify(result.rows));
});
