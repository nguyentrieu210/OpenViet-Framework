import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { compose, validate, productsFor } from "../deploy/service-apps/compose.mjs";
import { probe } from "./service-apps.mjs";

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
