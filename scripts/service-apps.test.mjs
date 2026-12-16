import {createHash} from 'node:crypto';
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { server } from "../deploy/service-apps/gis-setup.mjs";
import { activation, coreChecks } from "../deploy/service-apps/gis-copilot.mjs";
import { decision, reconcile } from "./service-apps.mjs";
import { workbenchConfig } from "../deploy/service-apps/gis-web-config.mjs";
const digest = "e".repeat(64), now = () => Math.floor(Date.now()/1000);

test("GIS Workbench keeps the GIS proxy routes and rejects changed fallback rules", () => {
  const routes = "    location = /api/v1/ops/metrics { return 404; }\n" +
    "    location ^~ /api/ { proxy_pass http://api:8000/api/; }\n";
  const fallback = "    location / {\n        return 404;\n    }";
  const result = workbenchConfig(routes + fallback);
  assert.ok(result.startsWith(routes));
  assert.ok(result.includes("location ^~ /app/"));
  assert.ok(result.includes("location ^~ /assets/"));
  for (const invalid of [routes, fallback, routes + fallback + fallback]) {
    assert.throws(() => workbenchConfig(invalid), /Unsupported GIS API proxy/);
  }
});

test("GIS Copilot requires a current, ready controller revision", () => {
  const status = {status:"ready",at:100,revision:3,digest};
  assert.equal(activation(status,digest,145),3);
  for (const diff of [{status:"setup"},{status:"stopped"},{revision:null},{at:54},{at:106},{digest:"other"}])
    assert.equal(activation({...status,...diff},digest,100),null);
});

test("GIS Copilot only relays current browser identity and membership checks", async t => {
  let active = true;
  const calls = [];
  const core = createServer((req,res) => {
    calls.push([req.url,req.headers.cookie,req.headers.authorization]);
    if (req.url.endsWith("identity-links")) active = false;
    res.end("{}");
  });
  async function listen(app) {
    app.listen(0,"127.0.0.1");
    await once(app,"listening");
    t.after(() => app.close());
    return app.address().port;
  }
  const port = await listen(coreChecks(await listen(core),() => active));
  const get = (path,method="GET",cookie="ovg_session=test") =>
    fetch("http://127.0.0.1:"+port+"/api/v1/"+path,{method,headers:{cookie,authorization:"discard"}});
  assert.equal((await get("me")).status,200);
  assert.equal((await get("me","POST")).status,403);
  assert.equal((await get("me","GET","ovg_session=test; extra=secret")).status,403);
  assert.equal((await get("me?query")).status,403);
  assert.equal((await get("admin")).status,403);
  assert.deepEqual(calls,[["/api/v1/me","ovg_session=test",undefined]]);
  assert.equal((await get("me/identity-links")).status,403);
  assert.equal((await get("me")).status,403);
  assert.equal(calls.length,2);
});
const temp = async t => {
  const dir=await mkdtemp(join(tmpdir(),"service-app-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
};

test("expired, disabled or mismatched leases do not start services",()=>{
  const lease={digest,enabled:true,issued_at:100};
  assert.equal(decision(lease,digest,110),true);
  assert.equal(decision(lease,digest,141),false);
  assert.equal(decision(lease,digest,90),false);
  assert.equal(decision(lease,"wrong",110),false);
  assert.equal(decision({...lease,enabled:false},digest,110),false);
});

test("stop even when activation is withdrawn during the image pull", async t=>{
  const root=await temp(t),entry={root,key:"qa",digest};
  const {mkdir}=await import("node:fs/promises");
  for (const dir of ["desired","status"])await mkdir(join(root,dir));
  const lease=enabled=>writeFile(join(root,"desired","qa"),JSON.stringify({digest,enabled,issued_at:now(),revision:2}));
  const actions=[];
  await lease(true);
  await reconcile(entry,async (_,args)=>{actions.push(args[0]);await lease(false);},async()=>"ready");
  assert.deepEqual(actions,["up","stop"]);
  assert.equal(JSON.parse(await readFile(join(root,"status","qa"))).status,"stopped");
});

test("initialization requires the GIS session, current tenant activation, owner confirmation and single-use grant",async t=>{
  const root=await temp(t),prefix=join(root,"lease");
  const origin="https://gis.example.test", user="owner-1";
  const issuer='https://id.example.test/auth/v1/';
  const ownerIdentityKey=createHash('sha256').update(JSON.stringify([issuer,'owner'])).digest('hex');
  let links=[{issuer,subject:'owner',email_verified:true}];
  let initialized=0;
  const gis=createServer((req,res)=>{
    if (req.headers.cookie!=="ovg_session=qa")return res.writeHead(401).end();
    if(req.url==="/api/v1/me")return res.end(JSON.stringify({id:user,status:"active",identity_provider:"rauthy"}));
    if(req.url==="/api/v1/me/identity-links")return res.end(JSON.stringify(links));
    if(req.url==="/api/v1/auth/csrf")return res.end(JSON.stringify({token:"csrf"}));
    if(req.url==="/api/v1/bootstrap/initialize" && req.headers["x-openvietgis-csrf"]==="csrf" &&
      req.headers.authorization==="Bearer qa-setup" && req.method==="POST"){
      initialized++; return res.end("{}");
    }
    res.writeHead(403).end();
  }).listen(0,"127.0.0.1");
  await once(gis,"listening");
  const app=server({port:gis.address().port,origin,prefix,digest,issuer,ownerIdentityKey,tenant:"org",name:"QA",bootstrap:"qa-setup"}).listen(0,"127.0.0.1");
  await once(app,"listening");t.after(()=>{gis.close();app.close();});
  const url="http://127.0.0.1:"+app.address().port+"/__ovf/setup";
  const confirm=async (opts={})=> (await fetch(url,{method:"POST",headers:{
    origin:opts.origin||origin,"content-type":"application/json",cookie:opts.cookie||"other=x; ovg_session=qa"},
    body:JSON.stringify({user:opts.user||user,ticket:opts.ticket||"first"})})).status;
  const lease={digest,revision:7,enabled:true,issued_at:now()};
  await writeFile(prefix,JSON.stringify(lease));
  const grant=changes=>writeFile(prefix+".setup", JSON.stringify({...lease,ticket:"first",...changes}));
  await grant({issued_at:now()-181}); assert.equal(await confirm(),403);
  await grant({revision:6}); assert.equal(await confirm(),403);
  await grant({});
  assert.equal(await confirm({origin:"https://other.example.test"}),403);
  assert.equal(await confirm({user:"wrong"}),403);
  assert.equal(await confirm({cookie:"x=z"}),401);
  assert.equal(await confirm({ticket:"wrong"}),403);
  const valid=links;
  for(links of [[],[{...valid[0],subject:'other'}],[{...valid[0],issuer:issuer.slice(0,-1)}],
    [{...valid[0],email_verified:false}],[valid[0],valid[0]]]){
    assert.equal(await confirm(),403);
    assert.equal(initialized,0);
  }
  links=valid;
  assert.equal(await confirm(),201);
  assert.equal(await confirm(),403);
  assert.equal(initialized,1);
});
