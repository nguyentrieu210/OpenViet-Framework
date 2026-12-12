// Integration fixture. Requires migrated disposable PostgreSQL and local CLI/server binaries.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {readFile, writeFile, mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {migrateV2,migrateV2Staged,migrateV2Online,planV2} from './migrate-v2.mjs';

assert.equal(process.env.OVF_DISPOSABLE_DB,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const [cli,server,dir] = process.argv.slice(2).map(p=>resolve(p));
const root = await mkdtemp(join(dir,'toolroom-'));
const origin = new URL(process.env.OVF_API_PROXY);
assert.equal(origin.hostname,'127.0.0.1');
const env = {...process.env, OVF_BIND_ADDR:origin.host, OVF_OUTBOX_WORKER:'1', OVF_RATE_LIMIT_PER_MIN:'1000',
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
const labels={title:'Dụng cụ',qty:'Số lượng',internal:'Ghi chú nội bộ',asset_tag:'Mã tài sản',origin:'Nguồn'};
const field=(name,field_type='text',extra={})=>({name,label:labels[name] ?? name,field_type,in_list_view:true,...extra});
const transition=(action,from_state,to_state,role)=>({
  action,label:action,from_state,to_state,allowed_roles:[role],forbid_creator:role==='approver',
  require_comment:role==='approver',after_actions:['notify_creator']
});
const doc={name:'Request',label:'Phiếu mượn',version:1,title_field:'title',
  is_submittable:true,naming_series:'TOOL-.####',
  fields:[field('title','text',{required:true}),field('qty','integer'),field('internal'),field('asset_tag','text',{unique:true})],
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
async function withPreviousWriter(verify) {
  const socket=createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const oldOrigin=new URL('http://127.0.0.1:'+socket.address().port);
  await new Promise(resolve=>socket.close(resolve));
  const previous=spawn(server,[],{cwd:root,windowsHide:true,stdio:'inherit',env:{
    ...env, OVF_MODULES_DIR:join(root,'modules-1'), OVF_OUTBOX_WORKER:'0',OVF_BIND_ADDR:oldOrigin.host
  }});
  const stopped=once(previous,'exit');
  try {
    for(let attempt=0;attempt<100;attempt++){
      if(previous.exitCode!==null) throw new Error('Previous writer exited');
      const health=await fetch(new URL('/api/health',oldOrigin)).catch(()=>null);
      if(health?.ok) break;
      await delay(150);
    }
    const headers={Authorization:'Bearer '+onlineAdmin,'Content-Type':'application/json'};
    const metadata=await fetch(new URL('/api/doctypes/toolroom/Request',oldOrigin),{headers});
    assert.equal((await metadata.json()).version,1);
    const stale=connect(oldOrigin,onlineAdmin)('Request');
    const row=(await stale.list({limit:1})).items[0];
    assert.equal(row.doctype_version,1);
    await call(onlineAdmin,'POST','/api/admin/apps',{app_id:'toolroom',settings:{ovf_write_floor:{Request:3}}},400);
    const installed=await call(onlineAdmin,'POST','/api/admin/apps',{app_id:'toolroom',settings:{ovf_write_floor:{Request:2}}});
    assert.equal(installed.installed_version,'2');
    const downgrade=await fetch(new URL('/api/admin/apps',oldOrigin),{
      method:'POST',headers,body:JSON.stringify({app_id:'toolroom'})
    });
    assert.equal(downgrade.status,409);
    await assert.rejects(stale.create({title:'Old writer',qty:5}),e=>e.status===409);
    await assert.rejects(stale.update(row.id,row.version,{qty:12}),e=>e.status===409);
    await verify();
    await assert.rejects(stale.create({title:'Old retry',qty:1}),e=>e.status===409);
    console.log('PASS two writers, invalid floor and downgrade denied, v1 create and update blocked, v2 live');
  } finally {
    if(previous.exitCode===null) previous.kill();
    await stopped;
  }
}
const batchAdmin=token('batch','admin',randomUUID());
const staged=sdk(batchAdmin);
const onlineAdmin=token('live','admin',randomUUID());
const online=sdk(onlineAdmin);
let original, simultaneous;
await release(1,async()=>{
  assert.equal((await install()).installed_version,'1');
  await call(batchAdmin,'POST','/api/admin/apps',{app_id:'toolroom'});
  await call(onlineAdmin,'POST','/api/admin/apps',{app_id:'toolroom'});
  for(let i=0;i<103;i++) await online.create({title:'Trực tuyến '+i,qty:1});
  for(let i=0;i<101;i++) await staged.create({title:'Lô '+i,qty:1});
  original=await sdk(admin).create({title:'Kìm',qty:2,internal:'test-only'});
  assert.equal(original.doctype_version,1);
  simultaneous=await sdk(admin).create({title:'Kiểm tra đồng thời',qty:1});
  console.log('PASS SDK scaffold, tests, build, v1 install and creation');
});
doc.fields.push(field('origin','select',{options:['legacy','new'],default:'legacy'}));
await release(2,async()=>{
  const entry=(await get(admin,'/api/admin/apps')).find(a=>a.app_id==='toolroom');
  assert.equal(entry.upgrade_available,true);
  await assert.rejects(migrateV2(staged),/staged upgrade/);
  let committed;
  // Drop the first response after the real PostgreSQL transaction commits.
  await assert.rejects(migrateV2Staged({
    list: query=>staged.list(query),
    async migrateDrafts(from,to,rows) {
      const result=await staged.migrateDrafts(from,to,rows);
      assert.equal(result.migrated,100);
      committed=rows[0].id;
      throw new Error('Simulated lost response');
    }
  }),/Simulated lost response/);
  assert.equal((await planV2(staged)).length,1);
  assert.equal(await migrateV2Staged(staged),1);
  assert.equal(await migrateV2Staged(staged),0);
  assert.equal((await staged.get(committed)).version,2);
  assert.equal((await get(batchAdmin,base+'/'+committed+'/audit')).filter(e=>e.action==='migrate').length,1);
  assert.equal((await call(batchAdmin,'POST','/api/admin/apps',{app_id:'toolroom'})).installed_version,'2');
  console.log('PASS 101 drafts in isolated tenant, first 100 committed, lost response, resume 1, replay 0');
  await withPreviousWriter(async()=>{
    let changed,removed,inserted;
    const progress=await migrateV2Online({
      list:query=>online.list(query),
      async migrateDrafts(from,to,rows){
        if(!changed){
          changed=await online.update(rows[0].id,1,{qty:77});
        } else if(!inserted) {
          inserted=await online.create({title:'Trong khi nâng cấp',qty:88,origin:'new'});
          // Delete behind the current page to exercise keyset pagination.
          removed=changed.id;
          await online.deleteDraft(removed,changed.version);
        }
        return online.migrateDrafts(from,to,rows);
      }
    });
    assert.deepEqual(progress,{migrated:102,retries:1});
    assert.equal((await online.list({limit:1})).total,103);
    assert.equal((await online.get(inserted.id)).data.qty,88);
    assert.equal((await online.trash()).items[0].id,removed);
    assert.equal((await online.restoreDraft(removed,(await online.trash()).items[0].version)).data.qty,77);
    assert.deepEqual(await migrateV2Online(online),{migrated:0,retries:0});
    console.log('PASS online v2 edit, delete and insert during migration, 1 retry, 102 migrated, 0 on replay');
  });
  const drafts=sdk(admin);
  const plan=await planV2(drafts);
  assert.equal(plan.length,2);
  const status=code=>err=>err.status===code;
  await assert.rejects(sdk(author).migrateDrafts(1,2,plan),status(403));
  await assert.rejects(drafts.migrateDrafts(1,3,plan),status(409));
  await assert.rejects(drafts.migrateDrafts(1,2,[plan[0],plan[0]]),status(400));
  const collision=plan.map(row=>({...row,data:{asset_tag:'SAME'}}));
  await assert.rejects(drafts.migrateDrafts(1,2,collision),status(409));
  for(const {id} of plan) {
    const before=await drafts.get(id);
    assert.equal(before.version,1);
    assert.equal(before.doctype_version,1);
    assert.equal((await get(admin,base+'/'+id+'/audit')).length,1);
  }
  const edited=await drafts.update(simultaneous.id,1,{qty:9});
  await assert.rejects(drafts.migrateDrafts(1,2,plan),status(409));
  assert.equal((await drafts.get(original.id)).version,1);
  assert.equal((await drafts.get(edited.id)).data.qty,9);
  assert.equal(edited.data.origin,'legacy');
  await drafts.deleteDraft(edited.id,edited.version);
  const trash=await drafts.trash();
  assert.equal(trash.items[0].id,edited.id);
  const recovered=await drafts.restoreDraft(edited.id,trash.items[0].version);
  assert.equal(recovered.data.qty,9);
  await drafts.deleteDraft(recovered.id,recovered.version);
  assert.equal(await migrateV2(drafts),1);
  assert.equal((await drafts.get(original.id)).doctype_version,2);
  assert.equal((await get(admin,base+'/'+original.id+'/audit')).filter(e=>e.action==='migrate').length,1);
  console.log('PASS atomic rollback, stale plan, permissions, re-plan, trash and single migration audit');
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
  await call(admin,'PUT','/api/site-content/print_format/toolroom-slip',{
    expected_version:null,publish:true,payload:{
      app:'toolroom',doctype:'Request',title:'Phiếu mượn dụng cụ',
      fields:['title','qty','internal'],page_size:'A5',
      letterhead:'KHO DỤNG CỤ',footer:'Kiểm tra số lượng trước khi nhận.'
    }
  });
  const print={expected_version:current.version,format_key:'toolroom-slip'};
  await call(author,'POST',path+'/print.pdf',{...print,expected_version:current.version-1},409);
  const pdf=await call(reviewer,'POST',path+'/print.pdf',print);
  assert.equal(pdf.toString('ascii',0,5),'%PDF-');
  if(process.env.OVF_VERIFY_PDF==='yes'){
    const text=execFileSync('pdftotext',['-enc','UTF-8','-','-'],{input:pdf,encoding:'utf8'});
    assert.match(text,/Búa/);
    assert.match(text,/Phiếu mượn/);
    assert.match(text,/private/);
    const publicCopy=await call(author,'POST',path+'/print.pdf',print);
    const publicText=execFileSync('pdftotext',['-enc','UTF-8','-','-'],{input:publicCopy,encoding:'utf8'});
    assert.match(publicText,/Búa/);
    assert.match(publicText,/Phiếu mượn/);
    assert.match(publicText,/Số lượng/);
    assert.match(publicText,/Kiểm tra số lượng trước khi nhận/);
    assert.doesNotMatch(publicText,/private|internal|Ghi chú nội bộ/i);
    await writeFile(join(root,'author.pdf'),publicCopy);
    console.log('PASS PDF extraction preserves Vietnamese title and record, private field visible only to reviewer');
  }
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
