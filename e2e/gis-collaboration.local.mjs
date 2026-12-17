// SPEC 031 against a real OpenVietGis Rust API and a throwaway PostGIS database on loopback.
// Needs OPENVIETGIS_E08_RUST_URL, OPENVIETGIS_TEST_DATABASE_URL (owner URL of a database whose
// comment is 'ovg031-synthetic') and an API started with
// OPENVIETGIS_OIDC_PROVIDERS={"rauthy":{"issuer":ISSUER,"display_name":"OpenViet ID","require_existing_link":true}}.
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {GisClient,GisError} from '../packages/workbench/src/gis/api.ts';
import {presenceNames} from '../packages/workbench/src/gis/featureTeam.ts';
import {request} from 'node:http';

const base=process.env.OPENVIETGIS_E08_RUST_URL;
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const db=new URL(process.env.OPENVIETGIS_TEST_DATABASE_URL??'');
assert.equal(db.hostname,'127.0.0.1');
const psql=(sql,...args)=>execFileSync(process.env.GIS031_PSQL||'psql',['-X','-v','ON_ERROR_STOP=1','-d',db.href,...args],{input:sql,encoding:'utf8'});
// Refuse any database not created for this check.
assert.equal(psql('','-Atc',"SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()").trim(),'ovg031-synthetic');
const ISSUER='https://fixture.spec031.test';

/** A synthetic person with `count` browser sessions signed in through ISSUER. */
function person(name,count=1){
  const user=randomUUID(),link=randomUUID(),cookies=[];
  let sql=`INSERT INTO identity.users(id,display_name,status,created_at,updated_at) VALUES ('${user}','${name}','active',now(),now());
INSERT INTO identity.identity_links(id,user_id,issuer,subject,email_verified,created_at) VALUES ('${link}','${user}','${ISSUER}','${user}',false,now());`;
  for(let i=0;i<count;i++){
    const sid=randomUUID(),secret=randomBytes(30).toString('hex');
    const hash=createHash('sha256').update(secret).digest('hex');
    sql+=`INSERT INTO identity.web_sessions(id,user_id,identity_link_id,secret_hash,issued_at,expires_at) VALUES ('${sid}','${user}','${link}',decode('${hash}','hex'),now(),now()+interval '1 hour');`;
    cookies.push('ovg_session=ovgs_'+sid.replaceAll('-','')+'.'+secret);
  }
  psql(sql);
  return {user,cookies};
}
// The Workbench client over loopback, sending one session cookie as the browser would.
const client=cookie=>new GisClient((url,init)=>fetch(base+url,{...init,mode:undefined,credentials:undefined,headers:{...init.headers,cookie}}));
const unauthorized=e=>e instanceof GisError&&e.status===401;

// US5: logout-all ends both sessions of one account and no other account; providers show limits.
{
  const an=person('SPEC031 An',2),binh=person('SPEC031 Binh');
  const [laptop,phone]=an.cookies.map(client),other=client(binh.cookies[0]);
  assert.equal((await phone.session()).id,an.user);
  await laptop.logoutAll();
  await assert.rejects(laptop.session(),unauthorized);
  await assert.rejects(phone.session(),unauthorized);
  assert.equal((await other.session()).id,binh.user);
  assert.deepEqual(await client('').signInProviders(),[{id:'rauthy',name:'OpenViet ID',existingOnly:true}]);
  console.log('PASS SPEC 031 US5: logout-all ends two sessions of one account, other account kept, provider limit shown');
}

// Raw JSON calls for project setup, as the given session.
const raw=cookie=>{
  let csrf;
  return async(path,method='GET',body)=>{
    csrf??=(await (await fetch(base+'/api/v1/auth/csrf',{headers:{cookie}})).json()).token;
    const res=await fetch(base+'/api/v1'+path,{method,headers:{cookie,'x-openvietgis-csrf':csrf,...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
    const data=await res.json().catch(()=>({}));
    assert.ok(res.ok,method+' '+path+' -> '+res.status+' '+JSON.stringify(data).slice(0,300));
    return data;
  };
};
// First presence frame of a WebSocket upgrade, or the HTTP status when the server refuses it.
const origin=process.env.GIS031_WEB_ORIGIN??'http://127.0.0.1:5173',sockets=[];
function presence(path,cookie){
  return new Promise((resolve,reject)=>{
    const url=new URL(base+'/api/v1'+path+'/collaboration/presence');
    const req=request({host:url.hostname,port:url.port,path:url.pathname,timeout:5000,headers:{Connection:'Upgrade',Upgrade:'websocket',
      'Sec-WebSocket-Version':'13','Sec-WebSocket-Key':randomBytes(16).toString('base64'),Origin:origin,cookie}});
    req.on('response',res=>{res.resume();resolve(res.statusCode)});
    req.on('upgrade',(res,socket,head)=>{
      sockets.push(socket);
      let buf=head;
      const read=()=>{
        if(buf.length<2)return;
        const n=buf[1]&127,at=n===126?4:n===127?10:2;
        const size=n===126?buf.readUInt16BE(2):n===127?Number(buf.readBigUInt64BE(2)):n;
        if(buf.length>=at+size)resolve(JSON.parse(buf.subarray(at,at+size).toString('utf8')));
      };
      socket.on('data',d=>{buf=Buffer.concat([buf,d]);read()});read();
    });
    req.on('timeout',()=>req.destroy(Error('presence timeout')));
    req.on('error',reject);req.end();
  });
}
const locked=e=>e instanceof GisError&&e.status===409&&e.code==='FEATURE_LOCKED';

// US3: a second editor sees the first editor's lock and cannot write that feature until it is released;
// another device of the same account is fenced by the lease token; presence shows only project members.
{
  psql("UPDATE platform.installation_state SET initialized_at=coalesce(initialized_at,now()),updated_at=now() WHERE singleton_key='installation';");
  const owner=person('SPEC031 Chủ dự án'),editor=person('SPEC031 Biên tập'),outsider=person('SPEC031 Người ngoài');
  const call=raw(owner.cookies[0]);
  const org=(await call('/organizations','POST',{name:'SPEC031 khóa sửa',slug:'spec031-'+owner.user.slice(0,8)})).organization.id;
  const created=await call('/organizations/'+org+'/projects','POST',{name:'SPEC031 khóa sửa',slug:'spec031-locks'});
  const project=created.project?.id??created.id,path='/organizations/'+org+'/projects/'+project,scope={organizationId:org,projectId:project};
  const made=await call(path+'/layers/manual','POST',{operation_id:randomUUID(),name:'Khóa sửa',geometry_family:'Point',
    fields:[{field_id:'name',name:'Tên',type:'text',nullable:false}]});
  const invitation=await call('/organizations/'+org+'/invitations','POST',{target:{kind:'user',user_id:editor.user},organization_role:'member',
    resource_grant:{scope_kind:'project',workspace_id:null,project_id:project,role:'editor'},expires_at:new Date(Date.now()+3600e3).toISOString()});
  await raw(editor.cookies[0])('/invitations/accept','POST',{organization_id:org,invitation_id:invitation.id,secret:invitation.secret});
  const [a,b]=[owner,editor].map(p=>client(p.cookies[0])),fresh=gis=>gis.resolveSource(scope,made.layer_id);
  const feature=name=>({type:'Feature',id:'f-1',geometry:{type:'Point',coordinates:[106.7,10.8]},properties:{name}});
  await a.add(scope,await fresh(a),feature('một'),randomUUID());
  assert.equal(await a.leaseTokens(scope),true);
  const tokenA=randomUUID(),tokenB=randomUUID();
  await a.lockFeature(await fresh(a),'f-1',tokenA);
  assert.deepEqual((await b.editLocks(scope)).map(l=>[l.feature,l.actor,l.name]),[['f-1',owner.user,'SPEC031 Chủ dự án']]);
  await assert.rejects(b.lockFeature(await fresh(b),'f-1',tokenB),locked);
  await assert.rejects(b.save(scope,await fresh(b),feature('Biên tập'),randomUUID()),locked);
  const edit=name=>[{bits:1,feature:feature(name)}],signal=()=>AbortSignal.timeout(10000);
  await assert.rejects(a.sendDelta(await fresh(a),randomUUID(),edit('máy khác'),signal(),randomUUID()),locked);
  await a.sendDelta(await fresh(a),randomUUID(),edit('chủ'),signal(),tokenA);
  await a.unlockFeature(await fresh(a),'f-1',tokenA);
  assert.deepEqual(await b.editLocks(scope),[]);
  await b.lockFeature(await fresh(b),'f-1',tokenB);
  await b.sendDelta(await fresh(b),randomUUID(),edit('Biên tập'),signal(),tokenB);
  await b.unlockFeature(await fresh(b),'f-1',tokenB);
  const first=await presence(path,owner.cookies[0]);
  assert.equal(typeof first,'object',String(first));
  const seen=await presence(path,editor.cookies[0]);
  assert.deepEqual(seen.users.map(u=>u.name).sort(),['SPEC031 Biên tập','SPEC031 Chủ dự án']);
  assert.deepEqual(presenceNames(seen),['SPEC031 Chủ dự án']);
  assert.equal(await presence(path,outsider.cookies[0]),403);
  for(const s of sockets)s.destroy();
  console.log('PASS SPEC 031 US3: lock seen and enforced across accounts and devices, released lock writable, presence members only');
}
