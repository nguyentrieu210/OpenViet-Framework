import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {cp,readFile,writeFile} from 'node:fs/promises';
import {lab} from '../../scripts/local-api-lab.mjs';

const t=await lab();
try {
  const project=fileURLToPath(new URL('.',import.meta.url)), modules=join(t.root,'modules');
  assert.equal(t.app('test',project).tests,5);
  t.app('build',project,'--modules-dir',modules);
  const next=join(t.root,'next');
  await cp(project,next,{recursive:true});
  async function revise(file,fn){
    const path=join(next,file);
    const data=JSON.parse(await readFile(path,'utf8'));
    fn(data);
    await writeFile(path,JSON.stringify(data));
  }
  await revise('ovf.json',d=>d.version++);
  await revise('doctypes/Order.json',d=>{
    d.version++;
    d.fields.push({name:'buyer_note',label:'Ghi chú mua hàng',field_type:'text'});
  });
  const plan=t.app('plan',next,'--from',project);
  assert.deepEqual(plan.write_floor_delta,{Order:2});
  console.log('PASS plan',JSON.stringify(plan));
  const connect=await t.sdk('procurement','Order');
  const {origin}=await t.start(modules);
  const admin=t.token('admin','admin'), editor=t.token('buyer','editor'),
    reviewer=t.token('auditor','approver');
  const docs=connect(origin,editor), approve=connect(origin,reviewer);
  async function api(path,method,body){
    const r=await fetch(origin+'/api/'+path,{method,headers:{Authorization:'Bearer '+admin,
      'Content-Type':'application/json'},redirect:'error',body:JSON.stringify(body)});
    assert(r.ok,path+' '+r.status+' '+(r.ok?'':await r.text()));
    return r.json();
  }
  await api('admin/apps','POST',{app_id:'procurement'});
  const denied=(promise,status)=>assert.rejects(promise,e=>e.status===status);
  await docs('Supplier').create({code:'S1',title:'Nhà cung cấp thử'});
  for(const code of ['A','B']) await docs('Item').create({code,title:'Vật tư '+code});
  const lines=[{item:'A',price:'10.15',qty:3},{item:'B',price:'0.29',qty:2}];
  const input={supplier:'S1',lines};
  await denied(docs('Order').create({...input,supplier:'missing'}),422);
  await denied(docs('Order').create({...input,lines:[lines[0],{...lines[1],qty:-1}]}),422);
  await denied(docs('Order').create({...input,lines:[{...lines[0],item:'unknown'}]}),422);
  const order=await docs('Order').create(input,'po1');
  assert.equal(order.data.total,'31.03');
  assert.equal(order.data.units,'5');
  assert.equal((await docs('Order').create(input,'po1')).id,order.id);
  await api('permissions','PUT',{app:'procurement',doctype:'Order',role:'viewer',
    allow_read:true,allow_create:false,allow_update:false,allow_submit:false,allow_cancel:false,
    hidden_fields:['lines']});
  const masked=await connect(origin,t.token('observer','viewer'))('Order').get(order.id);
  for(const key of ['lines','total','units']) assert.equal(masked.data[key],undefined);
  console.log('PASS master links, negative line rejection, exact totals, replay, hidden inputs and outputs');
  async function post(type,r) {
    const m=docs(type),a=approve(type);
    const sent=await m.workflow(r.id,r.version,'send');
    await denied(m.workflow(r.id,sent.version,'approve','Self'),403);
    const accepted=await a.workflow(r.id,sent.version,'approve','Đã đối chiếu');
    assert.equal(accepted.status,'submitted');
    await denied(m.update(r.id,accepted.version,{total:'1'}),409);
    return accepted;
  }
  const po=await post('Order',order);
  const received=await post('Receipt',await docs('Receipt').create({order_ref:po.doc_no,lines}));
  await denied(docs('Receipt').create({order_ref:po.doc_no,lines}),409);
  assert.deepEqual(received.data.lines,po.data.lines);
  const invoice=await post('Invoice',await docs('Invoice').create({
    receipt:received.doc_no,ref:'HD01',total:received.data.total}));
  const payment=await post('Payment',await docs('Payment').create({
    invoice:invoice.doc_no,ref:'GD01',total:invoice.data.total}));
  await denied(docs('Payment').create({invoice:invoice.doc_no,ref:'GD02',total:'31.03'}),409);
  for(const doctype of ['Order','Receipt','Invoice','Payment']) {
    const report=await api('reports/run','POST',{app:'procurement',doctype,group_by:'status',
      aggregates:[{field:'total',op:'sum',alias:'amount'}]});
    assert.equal(report.total_records,1);
    assert.equal(report.rows[0].status,'submitted');
    assert.equal(report.rows[0].amount,'31.03');
  }
  const history=await api('docs/procurement/Payment/'+payment.id+'/audit','GET');
  assert.equal(history.length,3);
  console.log('PASS buyer and reviewer, 4 submitted documents, 4 matching reports, duplicate guards, payment audit');
  const modules2=join(t.root,'modules2');
  t.app('build',next,'--modules-dir',modules2);
  const newer=await t.start(modules2);
  const v2=connect(newer.origin,editor)('Order');
  const activated=await fetch(newer.origin+'/api/admin/apps',{method:'POST',
    headers:{Authorization:'Bearer '+admin,'Content-Type':'application/json'},
    body:JSON.stringify({app_id:plan.app_id,settings:{ovf_write_floor:plan.write_floor_delta}})});
  assert.equal(activated.status,200);
  await denied(docs('Order').create(input),409);
  assert.equal((await v2.get(order.id)).doctype_version,1);
  const draft=await v2.create({...input,buyer_note:'Đợt giao tiếp theo'});
  assert.equal(draft.doctype_version,2);
  assert.equal(draft.data.total,'31.03');
  console.log('PASS release 2, stale writer denied, posted v1 retained, new v2 draft');
} finally {
  await t.close();
}
