// SPEC 031 against a real OpenVietGis Rust API and a throwaway PostGIS database on loopback.
// Needs OPENVIETGIS_E08_RUST_URL, OPENVIETGIS_TEST_DATABASE_URL (owner URL of a database whose
// comment is 'ovg031-synthetic') and an API started with
// OPENVIETGIS_OIDC_PROVIDERS={"rauthy":{"issuer":ISSUER,"display_name":"OpenViet ID","require_existing_link":true}}.
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {GisClient,GisError} from '../packages/workbench/src/gis/api.ts';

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
