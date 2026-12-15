#!/usr/bin/env node
// Host-only deployment adapter for the Rust Framework. Never mount Docker's socket into the API.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readFile, writeFile, mkdir, rename, chmod, chown } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { products, productsFor, webOnly, compose, validate, gisServer } from "../deploy/service-apps/compose.mjs";
import { signPackage, verifyPackage } from "./marketplace-package.mjs";

const read = async file => JSON.parse(await readFile(file, "utf8"));
const write = async (path, obj, mode=0o600) => {
  const tmp = path + "." + randomBytes(8).toString("hex");
  await writeFile(tmp, JSON.stringify(obj) + "\n", {mode,flag:"wx"});
  await chmod(tmp,mode);
  await rename(tmp, path);
};
const publisher = "openviet_site";
const seconds = () => Math.floor(Date.now()/1000);
const docker = promisify(execFile);
const keyFor = (tenant,id) => tenant.id + "-" + id;
const project = key => "ovsvc" + key.replaceAll("-","");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function payload(id, release) {
  // Bind the executable inventory to the locally approved signed descriptor.
  const inventory = [release.api,release.web,release.postgres];
  // Preserve the original digest for signed installations without a role.
  if ((id === "openviet_gis" || id === gisServer) && release.webRole !== undefined) {
    inventory.push(release.webRole);
  }
  const fingerprint = sha(JSON.stringify(inventory));
  return {publisher_id:publisher,format_version:1,license:webOnly(id) ? (id === "openviet_cad" ? "GPL-3.0" : "Apache-2.0 / MIT") : "Upstream ERP/GIS licenses",
    app:{id,label:products[id][0],description:products[id][1] + " · " + fingerprint,
      version:release.version,dependencies:[],doctypes:[]},capabilities:["metadata"],plugins:[]};
}

export async function prepare(site, root) {
  validate(site,{provisioning:true});
  const pub = join(root,"public");
  await mkdir(root,{mode:0o755}); // Never replace existing secrets or volumes.
  for(const folder of ["private","setup","desired","status","public","public/packages","public/desired","public/status"]) {
    await mkdir(join(root,folder),{mode:folder==="private"?0o700:0o755});
  }
  for (const folder of ["public","public/packages","status"]) await chmod(join(root,folder),0o755);
  // API uid 10001 writes leases. Only the dedicated setup helper group may read them.
  await chmod(join(root,"desired"),0o750);
  if (process.getuid?.() === 0) await chown(join(root,"desired"),10001,10001);
  const keys = generateKeyPairSync("rsa",{modulusLength:3072,publicKeyEncoding:{type:"spki",format:"pem"},
    privateKeyEncoding:{type:"pkcs8",format:"pem"}});
  await writeFile(join(root,"private","publisher.pem"),keys.privateKey,{mode:0o600,flag:"wx"});
  await write(join(pub,"publishers.json"),[{id:publisher,public_key_pem:keys.publicKey,capabilities:["metadata"]}],0o644);
  const bindings = [], setup = [];
  for (const id of productsFor(site)) {
    const signed = signPackage(payload(id,site.releases[id]),keys.privateKey);
    await write(join(pub,"packages",id+".json"),signed.envelope,0o644);
    for(const tenant of site.tenants) {
      if (!tenant[id]) continue;
      const key = keyFor(tenant,id);
      const secrets = webOnly(id) ? {} : Object.fromEntries(["app","db","session","csrf","bootstrap"].map(k => [k,randomBytes(36).toString("hex")]));
      await write(join(root,"private",key+".json"),secrets);
      bindings.push({tenant:tenant.id,app:id,digest:signed.digest,origin:tenant[id].origin});
      if(id==="openviet_gis"||id===gisServer)setup.push({app:id,frameworkOrigin:site.frameworkOrigin,storageOrigin:tenant[id].multipart?.endpoint,tenant:tenant.id,name:tenant.name,port:tenant[id].port,setupPort:tenant[id].setupPort,
        ownerIdentityKey:tenant[id].ownerIdentityKey,issuer:site.oidc.issuer,
        origin:tenant[id].origin,digest:signed.digest,bootstrap:secrets.bootstrap});
    }
  }
  await write(join(pub,"bindings.json"),bindings,0o644);
  const erpInit = join(pub,"init-erp.sh");
  await writeFile(erpInit,await readFile(new URL("../deploy/service-apps/init-erp.sh",import.meta.url)),{flag:"wx"});
  await chmod(erpInit,0o644);
  const ingress = site.tenants.flatMap(t=>productsFor(site).filter(id=>t[id]).map(id=>{
    const target=t[id];
    const routes=[];
    if (site.frameworkOrigin && (id === "openviet_erp" || id === "openviet_gis" || id === "openviet_cad")) {
      routes.push("    handle /__ovf/parent {",
        "        header Content-Type text/plain",
        '        respond "' + site.frameworkOrigin + '" 200', "    }",
        "    handle /__ovf/workspace {",
        "        rewrite * /",
        "        reverse_proxy 127.0.0.1:" + target.port + " {",
        "            header_down -X-Frame-Options",
        '            header_down Content-Security-Policy "frame-ancestors ' + site.frameworkOrigin + '"',
        "            header_down Cache-Control no-store",
        "        }", "    }");
    }
    if(id==="openviet_gis"||id===gisServer){
      const paths=id===gisServer?"/__ovf/setup /__ovf/publish /__ovf/multipart.mjs /":"/__ovf/setup";
      routes.push("    @console path "+paths,"    handle @console {",
        "        reverse_proxy 127.0.0.1:"+target.setupPort,"    }");
    }
    return [target.origin+" {",...routes,"    handle {",
      "        reverse_proxy 127.0.0.1:"+target.port,"    }","}",""].join("\n");
  })).join("\n");
  await writeFile(join(root,"Caddyfile.apps"),ingress,{flag:"wx"});
  await write(join(root,"setup","sites.json"),setup);
  if (process.getuid?.() === 0) {
    await chown(join(root,"setup","sites.json"),0,10001);
    await chmod(join(root,"setup","sites.json"),0o640);
  }
  await chmod(join(root,"setup"),0o750);
  if (process.getuid?.() === 0) await chown(join(root,"setup"),0,10001);
  await chmod(root,0o751);
  await write(join(root,"private","site.json"),site);
  await chmod(join(root,"private"),0o700);
}

export function decision(lease, digest, now) {
  return lease?.digest === digest && lease.enabled === true && Number.isSafeInteger(lease.issued_at)
    && lease.issued_at <= now + 5 && now - lease.issued_at <= 40;
}

export async function load(root) {
  const priv = join(root,"private"), pub = join(root,"public");
  const site = await read(join(priv,"site.json"));
  validate(site);
  const bindings = await read(join(pub,"bindings.json"));
  const [authority] = await read(join(pub,"publishers.json"));
  const entries=[];
  for(const id of productsFor(site)) {
    const pkg = verifyPackage(await read(join(pub,"packages",id+".json")),authority.public_key_pem,publisher);
    assert.deepEqual(pkg.payload,payload(id,site.releases[id]),"Service release mismatch");
    for(const tenant of site.tenants) {
      if (!tenant[id]) continue;
      const key = keyFor(tenant,id);
      const binding = bindings.find(b => b.tenant===tenant.id && b.app===id);
      assert(binding?.digest === pkg.digest && binding.origin === tenant[id].origin);
      const config = compose(site,tenant,id,await read(join(priv,key+".json")),root);
      const file = join(priv,key+".compose.json");
      await write(file,config);
      entries.push({id,key,file,port:tenant[id].port,root,digest:pkg.digest,
        webRole:site.releases[id].webRole,
        scope:sha(authority.public_key_pem).slice(0,10)});
    }
  }
  return entries;
}

async function command(entry, args) {
  const {stdout} = await docker("docker",["compose","--env-file","/dev/null","-p",project(entry.scope+entry.key),"-f",entry.file,...args],
    {timeout:240000, maxBuffer:4*1024*1024});
  return stdout.trim();
}

export async function probe(entry) {
  const base = "http://127.0.0.1:" + entry.port;
  const get = path => fetch(base+path,{signal:AbortSignal.timeout(3500),redirect:"error"});
  if(entry.id===gisServer){
    const health=await get("/api/v1/ops/health/ready");
    if(!health.ok)throw Error("GIS Server unavailable");
    const bootstrap=await get("/api/v1/bootstrap/status");
    if(!bootstrap.ok)throw Error("GIS Server bootstrap");
    const {initialized}=await bootstrap.json();
    if(typeof initialized!=="boolean")throw Error("GIS Server runtime");
    return initialized?"ready":"setup";
  }
  const html = await get("/");
  if (!html.ok) throw Error("web");
  const body = await html.text();
  if (webOnly(entry.id)) {
    if (!body.includes('name="openviet-app" content="' + entry.id + '"')) throw Error("Wrong web app");
    return "ready";
  }
  if (!/script[^>]+src=/.test(body)) throw Error("web");
  // Only older signed installations predate the application marker.
  if (entry.id === "openviet_gis" && entry.webRole === "workbench" &&
      !body.includes('name="openviet-app" content="openviet_gis"')) throw Error("Wrong GIS web app");
  const erp = entry.id === "openviet_erp";
  const res = await get(erp ? "/api/health" : "/api/v1/bootstrap/status");
  if (!res.ok) throw Error("api");
  const info = await res.json();
  if (erp) {
    if(info.platform !== "OpenVietERP" || info.documents_enabled !== true || info.storage_backend !== "postgres") throw Error("ERP runtime");
    return "ready";
  }
  if(typeof info.initialized !== "boolean") throw Error("GIS runtime");
  return info.initialized ? "ready" : "setup";
}

async function desired(entry) {
  const path = join(entry.root,"desired",entry.key);
  const lease = await read(path).catch(()=>null);
  return decision(lease,entry.digest,seconds()) && Number.isSafeInteger(lease.revision) ? lease.revision : null;
}
const report = (entry,status) => write(join(entry.root,"status",entry.key),
  {digest:entry.digest,revision:entry.revision,at:seconds(),status},0o644);

export async function reconcile(entry, run=command, check=probe) {
  entry.revision = await desired(entry);
  try {
    if (entry.revision === null) {
      if(entry.running !== false || seconds() >= entry.auditAt) {
        if ((await run(entry,["ps","-q"])).length) await run(entry,["stop","--timeout","12"]);
        entry.running = false; entry.auditAt = seconds()+20;
      }
      await report(entry,"stopped");
      return;
    }
    if (!entry.running) {
      await report(entry,"starting");
      const progress = setInterval(()=>report(entry,"starting").catch(()=>{}),10000);
      try {
        await run(entry,["up","-d","--wait","--wait-timeout","180"]);
        entry.running = true;
      } finally { clearInterval(progress); }
    }
    const health = await check(entry);
    if (await desired(entry) !== entry.revision) {
      await run(entry,["stop","--timeout","12"]);
      entry.running = false;
      await report(entry,"stopped");
    } else {
      await report(entry,health);
    }
  } catch (error) {
    entry.running = undefined;
    await report(entry,"failed");
    // Never include compose arguments, credentials or response bodies in diagnostics.
    console.error(entry.key,"reconciliation failed",error.code || "health check");
    throw new Error("Service not ready");
  }
}

async function main([mode,dir,source]) {
  assert(dir && ["prepare","run","once","check"].includes(mode),
    "service-apps.mjs prepare ROOT site.json | run ROOT | once ROOT | check ROOT");
  const root = resolve(dir);
  if(mode === "prepare") return prepare(await read(source),root);
  const entries = await load(root);
  if(mode === "check") {
    for(const entry of entries) await command(entry,["config","--quiet"]);
    return;
  }
  if(mode === "once") return Promise.all(entries.map(entry => reconcile(entry)));
  await Promise.all(entries.map(async entry => {
    for(;;) {
      try { await reconcile(entry); await sleep(4000); }
      catch { await sleep(15000); }
    }
  }));
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(() => { console.error("Service app command failed. Check protected site configuration, Docker and service health.");process.exitCode=1; });
}
