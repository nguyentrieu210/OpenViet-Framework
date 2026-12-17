import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GisClient,ogcUrls} from '../src/gis/api.ts';

const org=crypto.randomUUID(),project=crypto.randomUUID(),scope={organizationId:org,projectId:project};
const O='/organizations/'+org,signal=new AbortController().signal;
function server(route){
  const calls=[];
  const client=new GisClient(async(url,opts)=>{
    const body=opts.body&&JSON.parse(opts.body);
    if(url==='/api/v1/auth/csrf')return Response.json({token:'t'});
    calls.push({path:url.slice(7),method:opts.method,body});
    const [status,json]=route(url.slice(7),opts.method,body);
    return status===204?new Response(null,{status}):Response.json(json,{status});
  });
  return {client,calls};
}

test('OGC URLs follow the API routes and carry no credential',()=>{
  const urls=ogcUrls(scope,'https://gis.example.vn/app/du-an?access_token=s#x');
  const base='https://gis.example.vn/api/v1/organizations/'+org+'/projects/'+project+'/ogc';
  assert.deepEqual(urls,{features:base+'/features',wfs:base+'/wfs',wms:base+'/wms'});
  assert.ok(Object.values(urls).every(u=>!/token|[?#@]/.test(u)));
});

test('OGC token creation sends an empty ceiling and a viewer grant on this project only',async()=>{
  const pid=crypto.randomUUID(),cid=crypto.randomUUID();
  let patch={};
  const {client,calls}=server((path,method,body)=>{
    if(path===O+'/service-principals'&&method==='POST')return [201,{id:pid,organization_id:org,name:body.name,description:body.description,status:'active'}];
    if(path===O+'/grants')return [201,{id:crypto.randomUUID(),organization_id:org,subject_kind:body.subject_kind,subject_id:body.subject_id,
      scope_kind:body.scope_kind,workspace_id:null,project_id:body.project_id,role:body.role,revoked_at:null,...patch}];
    if(path===O+'/service-principals/'+pid+'/credentials')return [201,{id:cid,prefix:'ovgsk_ab',secret:'ovgsk_ab.s3cret',permission_ceiling:body.permission_ceiling,expires_at:null}];
    return [404,{}];
  });
  assert.deepEqual(await client.createOgcToken(scope,' QGIS phòng KT ',signal),{principal:pid,credential:cid,secret:'ovgsk_ab.s3cret'});
  assert.deepEqual(calls.map(c=>c.body),[{name:'QGIS phòng KT',description:'OGC · '+project},
    {subject_kind:'service_principal',subject_id:pid,scope_kind:'project',project_id:project,role:'viewer'},
    {name:'QGIS phòng KT',permission_ceiling:[]}]);
  assert.ok(!JSON.stringify(client).includes('s3cret'),'the client keeps no secret');
  for(patch of [{project_id:crypto.randomUUID()},{organization_id:crypto.randomUUID()},{role:'editor'},{scope_kind:'organization'}]){
    calls.length=0;
    await assert.rejects(client.createOgcToken(scope,'x',signal));
    assert.ok(!calls.some(c=>c.path.endsWith('/credentials')),'no credential after a refused grant');
  }
  await assert.rejects(client.createOgcToken(scope,'  ',signal),{status:422});
});

test('OGC token list keeps this project\'s viewer principals and their empty-ceiling credentials',async()=>{
  const a=crypto.randomUUID(),b=crypto.randomUUID(),c=crypto.randomUUID(),d=crypto.randomUUID();
  const grant=(subject,extra={})=>({id:crypto.randomUUID(),organization_id:org,subject_kind:'service_principal',subject_id:subject,
    scope_kind:'project',workspace_id:null,project_id:project,role:'viewer',revoked_at:null,...extra});
  let foreign=false;
  const {client,calls}=server((path,method)=>{
    if(path===O+'/grants')return [200,[grant(a),grant(a),grant(b,{project_id:crypto.randomUUID()}),grant(c,{role:'editor'}),
      grant(d,{revoked_at:'2026-12-01T00:00:00Z'}),{...grant(a),subject_kind:'membership'}]];
    if(path===O+'/service-principals')return [200,[a,b,c,d].map((id,i)=>({id,organization_id:foreign&&i===0?crypto.randomUUID():org,name:'P'+i,status:'active'}))];
    if(path===O+'/service-principals/'+a+'/credentials')return [200,[
      {id:crypto.randomUUID(),name:'ogc',prefix:'p1',permission_ceiling:[],revoked_at:null},
      {id:crypto.randomUUID(),name:'cũ',prefix:'p2',permission_ceiling:[],revoked_at:'2026-12-02T00:00:00Z'},
      {id:crypto.randomUUID(),name:'full',prefix:'p3',permission_ceiling:null,revoked_at:null},
      {id:crypto.randomUUID(),name:'api',prefix:'p4',permission_ceiling:['gis.layer.read'],revoked_at:null}]];
    return [404,{}];
  });
  const list=await client.ogcTokens(scope,signal);
  assert.deepEqual(list.map(t=>[t.id,t.credentials.map(c=>[c.prefix,c.revoked])]),[[a,[['p1',false],['p2',true]]]]);
  assert.deepEqual(calls.filter(c=>c.path.endsWith('/credentials')).map(c=>c.path),[O+'/service-principals/'+a+'/credentials']);
  foreign=true;
  await assert.rejects(client.ogcTokens(scope,signal));
  const cred=list[0].credentials[0].id;
  calls.length=0;
  const revoke=server(()=>[204]);
  await revoke.client.revokeOgcToken(scope,a,cred,signal);
  assert.deepEqual(revoke.calls,[{path:O+'/service-principals/'+a+'/credentials/'+cred+'/revoke',method:'POST',body:{}}]);
  await assert.rejects(server(()=>[403,{detail:'forbidden'}]).client.ogcTokens(scope,signal),{status:403});
});
