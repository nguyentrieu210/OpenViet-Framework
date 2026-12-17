import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const base=process.env.OPENVIETGIS_E08_RUST_URL;
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const db=new URL(process.env.OPENVIETGIS_TEST_DATABASE_URL??'');
assert.equal(db.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/(openvietgis_test|ov114_\w+)$/);
assert.equal(process.env.OPENVIETGIS_ENVIRONMENT,'test');
const psql=(input,...args)=>execFileSync(process.env.GIS114_PSQL||'psql',['-X','-v','ON_ERROR_STOP=1','-d',db.href,...args],{input,encoding:'utf8'});
// Refuse any database not created for this check: it must carry the synthetic marker comment.
assert.equal(psql('','-Atc',"SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()").trim(),'ovg114-synthetic');
const user=randomUUID(),link=randomUUID(),sid=randomUUID(),secret=randomBytes(30).toString('hex');
const hash=createHash('sha256').update(secret).digest('hex');
psql(`
INSERT INTO identity.users(id,display_name,status,created_at,updated_at) VALUES ('${user}','SPEC114 integration fixture','active',now(),now());
INSERT INTO identity.identity_links(id,user_id,issuer,subject,email_verified,created_at) VALUES ('${link}','${user}','https://fixture.spec114.test','${user}',false,now());
INSERT INTO identity.web_sessions(id,user_id,identity_link_id,secret_hash,issued_at,expires_at) VALUES ('${sid}','${user}','${link}',decode('${hash}','hex'),now(),now()+ interval '1 hour');
UPDATE platform.installation_state SET initialized_at=now(),updated_at=now() WHERE singleton_key='installation';
`);
const cookie='ovg_session=ovgs_'+sid.replaceAll('-','')+'.'+secret;
let csrf;
async function call(path,method='GET',body,expected=[200,201]){
 const res=await fetch(base+'/api/v1'+path,{method,headers:{cookie,...(csrf?{'x-openvietgis-csrf':csrf}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const data=await res.json().catch(()=>({}));
 assert.ok(expected.includes(res.status),method+' '+path+' -> '+res.status+' '+JSON.stringify(data).slice(0,450));
 return data;
}
csrf=(await call('/auth/csrf')).token;
assert.ok(csrf);
const {organization:{id:org}}=await call('/organizations','POST',{name:'SPEC114 fixture',slug:'spec114-'+user.slice(0,8)});
const root='/organizations/'+org;
const created=await call(root+'/projects','POST',{name:'SPEC114 vector fixture',slug:'spec114-vector'});
const project=created.project?.id??created.id;
assert.match(project,/^[a-f0-9-]{36}$/);
const path=root+'/projects/'+project;
const layer=await call(path+'/layers/manual','POST',{operation_id:randomUUID(),name:'Offline test points',geometry_family:'Point',fields:[{field_id:'name',name:'Name',type:'text',nullable:false}]});
const source=layer.source_id;
const route=path+'/sources/'+source;
const version=await call(route+'/feature-versions','POST',{feature_ids:['test-1']});
const receipts=route+'/changesets';
const count=Number(process.env.GIS114_FIXTURE_POINTS??'5000');
assert.ok(Number.isInteger(count)&&count>=1&&count<=10000);
let revision=version.content_revision;
for(let start=1;start<=count;start+=100){
 const items=Array.from({length:Math.min(100,count-start+1)},(_,index)=>{
  const i=start+index;
  return {op_type:'create',feature_id:'test-'+i,properties:{name:i===1?'original':'fixture-'+i},geometry:{type:'Point',coordinates:[106+(i%100)/1000,11+Math.floor(i/100)/1000]}};
 });
 const r=await call(receipts,'POST',{operation_id:randomUUID(),base_content_revision:revision,base_schema_revision:version.schema_revision,summary:'Synthetic baseline',operations:items});
 revision=r.resulting_content_revision;
}
execFileSync(process.execPath,[fileURLToPath(new URL('./verify-local-first-114-postgis.mjs',import.meta.url))],{
 stdio:'inherit',
 env:{...process.env,GIS114_FIXTURE_COOKIE:cookie,GIS114_FIXTURE_SCOPE:JSON.stringify({scope:{organizationId:org,projectId:project},owner:JSON.stringify([user]),layer:layer.layer_id,source,feature:'test-1',count})}
});
