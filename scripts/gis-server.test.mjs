import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {createServer} from "node:http";
import {writeFile} from "node:fs/promises";
import {server} from "../deploy/service-apps/gis-setup.mjs";
import {prepare,load,probe} from "./service-apps.mjs";
import {validate,compose} from "../deploy/service-apps/compose.mjs";
const issuer="https://id.example.org", id="openviet_gis_server";
const tenant={id:"11111111-1111-4111-8111-111111111111",name:"Test",
 [id]:{origin:"https://maps.example.org",client:"gis-server",secret:"example-only-placeholder",port:29501,setupPort:29502}};
const image="sha256:"+"a".repeat(64);
const site={frameworkOrigin:"https://home.example.org",oidc:{issuer,authorize:issuer,token:issuer,jwks:issuer},
 releases:{[id]:{api:image,web:image,postgres:image,version:1}},tenants:[tenant]};
test("signed GIS Server installs without ERP or GIS Workbench",async t=>{
 const tmp=await mkdtemp(join(tmpdir(),"gis-install-")), root=join(tmp,"site");
 t.after(()=>rm(tmp,{recursive:true,force:true}));
 await prepare(site,root);
 const entries=await load(root);
 assert.deepEqual(entries.map(e=>e.id),[id]);
 const cfg=JSON.parse(await readFile(entries[0].file,"utf8"));
 assert.equal(cfg.services.api.environment.OPENVIETGIS_WEB_BASE_URL,tenant[id].origin);
 assert.deepEqual(cfg.services.web.ports,["127.0.0.1:29501:80"]);
 const pub=await readFile(join(root,"public/bindings.json"),"utf8");
 assert.ok(!pub.includes(tenant[id].secret));
 assert.equal(JSON.parse(pub)[0].app,id);
 assert.match(await readFile(join(root,"Caddyfile.apps"),"utf8"),/\/__ovf\/publish/);
});
test("GIS Server rejects invalid and colliding bindings",()=>{
 for(const patch of [{port:29502},{origin:"http://insecure.org"},{secret:""}]){
   assert.throws(()=>validate({...site,tenants:[{...tenant,[id]:{...tenant[id],...patch}}]}));
 }
 assert.throws(()=>validate({...site,frameworkOrigin:"*"}));
});

async function listen(t,app) {
  app.listen(0,"127.0.0.1");
  await once(app,"listening");
  t.after(()=>app.close());
  return app.address().port;
}
test("headless health and bootstrap decide readiness without a GIS frontend",async t=>{
  let initialized=false;
  const port=await listen(t,createServer((req,res)=>{
    if(req.url==="/api/v1/ops/health/ready")return res.end("OK");
    if(req.url==="/api/v1/bootstrap/status")return res.end(JSON.stringify({initialized}));
    res.writeHead(404).end();
  }));
  assert.equal(await probe({id,port}),"setup");
  initialized=true;
  assert.equal(await probe({id,port}),"ready");
});
test("GIS Server console is bound to one tenant and an active lease",async t=>{
  const tmp=await mkdtemp(join(tmpdir(),"gis-console-"));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const cfg={app:id,digest:"qa",prefix:join(tmp,"lease"),tenant:tenant.id,frameworkOrigin:site.frameworkOrigin};
  const port=await listen(t,server(cfg));
  const get=()=>fetch("http://127.0.0.1:"+port+"/__ovf/publish");
  const lease={digest:cfg.digest,enabled:true,issued_at:Math.floor(Date.now()/1000),revision:1};
  for(const change of [{enabled:false},{digest:"bad"},{issued_at:0},{revision:null}]){
    await writeFile(cfg.prefix,JSON.stringify({...lease,...change}));
    assert.equal((await get()).status,403);
  }
  await writeFile(cfg.prefix,JSON.stringify(lease));
  const page=await get();
  assert.equal(page.status,200);
  const html=await page.text();
  assert.ok(html.includes(site.frameworkOrigin)&&html.includes(tenant.id)&&!html.includes(tenant[id].secret));
});

test("multipart is opt-in and exposes only the storage origin to the console",async t=>{
  const config=structuredClone(site);
  const target=config.tenants[0][id];
  const store={endpoint:"https://objects.example.org",region:"asia",bucket:"private-qa",
    accessKeyId:"test-key",secretAccessKey:"sample-only-test-secret"};
  target.multipart=store;
  assert.throws(()=>validate(config));
  config.environment="production";
  assert.throws(()=>validate(config));
  config.environment="qa";
  validate(config);
  const cfg=compose(config,config.tenants[0],id,{db:"x",app:"x",bootstrap:"x",session:"x",csrf:"x"},"/tmp");
  assert.equal(cfg.services.api.environment.OPENVIETGIS_CLOUD_UPLOADS_WRITE_CANDIDATE,"1");
  assert.equal(cfg.services.api.environment.OPENVIETGIS_ENVIRONMENT,"qa");
  const tmp=await mkdtemp(join(tmpdir(),"gis-multipart-")),root=join(tmp,"site");
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  await prepare(config,root);
  const setup=await readFile(join(root,"setup/sites.json"),"utf8");
  assert.ok(!setup.includes(store.secretAccessKey)&&!setup.includes(store.accessKeyId));
  const [item]=JSON.parse(setup);
  const prefix=join(tmp,"lease");
  await writeFile(prefix,JSON.stringify({digest:item.digest,revision:1,enabled:true,issued_at:Math.floor(Date.now()/1000)}));
  const port=await listen(t,server({...item,prefix}));
  const page=await fetch("http://127.0.0.1:"+port+"/");
  assert.ok(page.headers.get("Content-Security-Policy").includes(store.endpoint));
  const html=await page.text();
  assert.ok(html.includes(store.endpoint)&&!html.includes(store.secretAccessKey));
  const script=await fetch("http://127.0.0.1:"+port+"/__ovf/multipart.mjs");
  assert.equal(script.headers.get("content-type"),"text/javascript; charset=utf-8");
});
