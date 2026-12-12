import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { server } from "../deploy/service-apps/gis-setup.mjs";
import { decision, reconcile } from "./service-apps.mjs";
const digest = "e".repeat(64), now = () => Math.floor(Date.now()/1000);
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
  let initialized=0;
  const gis=createServer((req,res)=>{
    if (req.headers.cookie!=="ovg_session=qa")return res.writeHead(401).end();
    if(req.url==="/api/v1/me")return res.end(JSON.stringify({id:user,identity_provider:"rauthy"}));
    if(req.url==="/api/v1/auth/csrf")return res.end(JSON.stringify({token:"csrf"}));
    if(req.url==="/api/v1/bootstrap/initialize" && req.headers["x-openvietgis-csrf"]==="csrf" &&
      req.headers.authorization==="Bearer qa-setup" && req.method==="POST"){
      initialized++; return res.end("{}");
    }
    res.writeHead(403).end();
  }).listen(0,"127.0.0.1");
  await once(gis,"listening");
  const app=server({port:gis.address().port,origin,prefix,digest,tenant:"org",name:"QA",bootstrap:"qa-setup"}).listen(0,"127.0.0.1");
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
  assert.equal(await confirm(),201);
  assert.equal(await confirm(),403);
  assert.equal(initialized,1);
});
