import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { compose, validate, productsFor } from "../deploy/service-apps/compose.mjs";
import { probe, prepare, load } from "./service-apps.mjs";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const web = "sha256:" + "4".repeat(64);
const full = {version:1,web,api:web,postgres:web};
const issuer = "https://id.example.test";
const base = {
  releases:{openviet_erp:full,openviet_gis:full},
  tenants:[{
    id:"11111111-1111-4111-8111-111111111111",name:"QA",
    openviet_erp:{origin:"https://erp.example.test",client:"erp",port:21001},
    openviet_gis:{origin:"https://gis.example.test",client:"gis",port:21002,setupPort:21003,secret:"placeholder-only-for-tests"},
  }],
  oidc:{issuer,authorize:issuer,jwks:issuer,token:issuer},
};

test("current ERP/GIS sites stay valid and optional web apps have no database, session or GIS bootstrap", () => {
  validate(base);
  assert.deepEqual(productsFor(base),["openviet_erp","openviet_gis"]);
  for (const id of ["openviet_3d","openviet_cad"]) {
    const site=structuredClone(base);
    const t=site.tenants[0];
    t[id]={port:21004,origin:"https://web.example.test"};
    assert.throws(()=>validate(site));
    site.releases[id]={version:1,web};
    validate(site);
    const app=compose(site,t,id,{},"/tmp");
    assert.deepEqual(Object.keys(app.services),["web"]);
    assert.equal(app.services.web.environment,undefined);
    assert.deepEqual(app.services.web.ports,["127.0.0.1:21004:8080"]);
    t[id].port=21003;
    assert.throws(()=>validate(site));
    t[id].port=21004;
    site.releases[id].web="latest";
    assert.throws(()=>validate(site));
  }
});

test("CAD cannot be marked ready by a 3D viewer or a generic HTML page", async t => {
  const http=createServer((req,res)=>res.end('<meta name="openviet-app" content="openviet_3d">'));
  http.listen(0,"127.0.0.1");
  await once(http,"listening");
  t.after(()=>http.close());
  const port=http.address().port;
  await assert.rejects(probe({port,id:"openviet_cad"}));
  assert.equal(await probe({port,id:"openviet_3d"}),"ready");
});

test("CAD workspace ingress is explicitly scoped to the configured Framework origin", async t => {
  const tmp=await mkdtemp(join(tmpdir(),"cad-workspace-"));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const site=structuredClone(base);
  site.frameworkOrigin="https://home.example.test";
  site.releases.openviet_gis.webRole="workbench";
  site.releases.openviet_cad={version:1,web};
  site.tenants[0].openviet_cad={port:21004,origin:"https://cad.example.test"};
  const root=join(tmp,"site");
  await prepare(site,root);
  const config=await readFile(join(root,"Caddyfile.apps"),"utf8");
  const cad=config.split("https://cad.example.test {")[1].split("\n}")[0];
  assert.ok(cad.includes('respond "https://home.example.test" 200'));
  assert.ok(cad.includes('handle /__ovf/workspace'));
  assert.ok(cad.includes('frame-ancestors https://home.example.test'));
  assert.ok(cad.includes('reverse_proxy 127.0.0.1:21004'));
});

test("new GIS Workbench installs require a signed web role before any files are created", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "gis-workbench-"));
  t.after(() => rm(tmp, {recursive:true,force:true}));
  const root = join(tmp, "site");
  const site = structuredClone(base);
  // A legacy descriptor is valid for loading, but cannot provision a new site.
  validate(site);
  await assert.rejects(prepare(site, root), /workbench/);
  site.releases.openviet_gis = {...full, webRole:"api-proxy"};
  await assert.rejects(prepare(site, root), /workbench/);
  site.releases.openviet_gis.webRole = "workbench";
  site.frameworkOrigin = issuer;
  site.releases.openviet_gis_server = {...full, webRole:"api-proxy", web:"registry/gis@" + web};
  site.tenants[0].openviet_gis_server = {...site.tenants[0].openviet_gis,
    origin:"https://server.example.test", port:21004, setupPort:21005};
  await assert.rejects(prepare(site, root), /distinct/);
  site.releases.openviet_gis_server.web = "sha256:" + "5".repeat(64);
  await prepare(site, root);
  const entries = await load(root);
  assert.equal(entries.length, 3);
  assert.equal(entries.find(entry => entry.id === "openviet_gis").webRole, "workbench");
  const path = join(root, "private", "site.json");
  const stored = JSON.parse(await readFile(path, "utf8"));
  delete stored.releases.openviet_gis.webRole;
  await writeFile(path, JSON.stringify(stored));
  await assert.rejects(load(root), /Service release mismatch/);
});

test("the API proxy can be ready as GIS Server but cannot impersonate a Workbench", async t => {
  let page = "";
  const http = createServer((req,res) => {
    if (req.url === "/api/v1/ops/health/ready") return res.end("OK");
    if (req.url === "/api/v1/bootstrap/status") return res.end('{"initialized":true}');
    if (page && req.url === "/") return res.end(page);
    res.writeHead(404).end();
  });
  http.listen(0,"127.0.0.1");
  await once(http, "listening");
  t.after(() => http.close());
  const port = http.address().port;
  assert.equal(await probe({port,id:"openviet_gis_server"}), "ready");
  await assert.rejects(probe({port,id:"openviet_gis"}), /web/);
  const current = {port,id:"openviet_gis",webRole:"workbench"};
  page = '<script src="/workbench.js"></script>';
  assert.equal(await probe({port,id:"openviet_gis"}), "ready");
  await assert.rejects(probe(current), /Wrong GIS web app/);
  page = '<meta name="openviet-app" content="openviet_cad">' + page;
  await assert.rejects(probe(current), /Wrong GIS web app/);
  page = page.replace("openviet_cad","openviet_gis");
  assert.equal(await probe(current), "ready");
});
