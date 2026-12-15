// Only these operator-supplied image digests are executable. No hooks from the catalog.
import { join } from "node:path";
import assert from "node:assert/strict";

export const gisServer = "openviet_gis_server";
export const products = {
  openviet_erp: ["OpenViet ERP", "Kế toán, nhân sự và duyệt chi"],
  openviet_gis: ["OpenViet GIS", "Dự án, bản đồ và khảo sát"],
  openviet_cad: ["OpenViet CAD", "Bản vẽ kỹ thuật và thiết kế CAD"],
  openviet_3d: ["OpenViet 3D", "Mô hình và đám mây điểm"],
  [gisServer]: ["OpenViet GIS Server", "Xuất bản ảnh bay, bản đồ và dịch vụ dữ liệu không gian"],
};

export const webOnly = id => id === "openviet_cad" || id === "openviet_3d";
export const productsFor = site => Object.keys(products).filter(id => Object.hasOwn(site.releases, id));

function origin(value) {
  const u = new URL(value);
  assert(u.protocol === "https:" && u.origin === value, "Expected an HTTPS origin without path");
}
// SPEC 103 permits writes only on an explicitly isolated QA deployment.
// Never change an existing production binding to enable multipart.
function validateMultipart(site,id,target) {
  const store=target.multipart;
  if (store===undefined) return;
  assert(site.environment==="qa" && id===gisServer,"Multipart requires a dedicated QA GIS Server");
  assert(store && typeof store==="object");
  origin(store.endpoint);
  assert(store.endpoint!==target.origin && store.endpoint!==site.frameworkOrigin);
  assert(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(store.bucket||""));
  assert(/^[a-zA-Z0-9-]+$/.test(store.region||""));
  for(const value of [store.accessKeyId,store.secretAccessKey]){
    assert(typeof value==="string" && value.trim().length>0);
  }
}
export function validate(site, {provisioning = false} = {}) {
  const hosts = new Set(), ports = new Set(), ids = new Set();
  assert(site.tenants.length > 0 && site.tenants.length <= 128);
  const apps = Object.keys(site.releases);
  assert(apps.length && apps.every(id=>Object.hasOwn(products,id)));
  if (apps.includes(gisServer) || site.frameworkOrigin !== undefined) {
    origin(site.frameworkOrigin);
    hosts.add(site.frameworkOrigin);
  }
  for (const t of site.tenants) {
    assert(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(t.id) && !ids.has(t.id));
    ids.add(t.id);
    assert(typeof t.name === "string" && t.name.trim() && t.name.length <= 200);
    assert(apps.some(id=>t[id]));
    for (const id of Object.keys(products)) {
      const target = t[id];
      if (!target) continue;
      assert(apps.includes(id));
      validateMultipart(site,id,target);
      if (id === "openviet_gis" || id === gisServer) {
        if (target.ownerIdentityKey !== undefined) {
          assert(typeof target.ownerIdentityKey === 'string' && /^[a-f0-9]{64}$/.test(target.ownerIdentityKey),
            "Invalid Framework GIS owner identity key");
        }
        const setup = target.setupPort;
        assert(Number.isInteger(setup) && setup >= 1024 && setup <= 65535 && !ports.has(setup));
        ports.add(setup);
        assert(typeof target.secret === "string" && target.secret.length >= 20);
      }
      origin(target.origin);
      assert(!hosts.has(target.origin) && !ports.has(target.port));
      hosts.add(target.origin); ports.add(target.port);
      assert(Number.isInteger(target.port) && target.port >= 1024 && target.port <= 65535);
      if (!webOnly(id)) assert(/^[a-zA-Z0-9_.-]{2,128}$/.test(target.client));
    }

  }
  let bindings=0;
  for (const id of apps) {
    const count=site.tenants.filter(t=>t[id]).length;
    assert(count>0);
    bindings+=count;
    assert(bindings<=128*Object.keys(products).length);
    const release = site.releases[id];
    assert(Number.isSafeInteger(release.version) && release.version > 0);
    if (webOnly(id)) {
      assert(site.tenants.some(t => t[id]), "No tenant configured for " + id);
      assert.deepEqual(Object.keys(release).sort(), ["version", "web"]);
    }
    for (const key of webOnly(id) ? ["web"] : ["api","web","postgres"]) {
      assert(/^(?:[a-z0-9][a-z0-9./_-]*@)?sha256:[0-9a-f]{64}$/.test(release[key]),
        "Use immutable registry digests or preloaded Docker image IDs");
    }
  }
  for (const k of ["issuer","authorize","token","jwks"]) {
    const url = new URL(site.oidc[k]);
    assert(url.protocol === "https:" && !url.username && !url.password && !url.hash);
  }
  // Existing signed sites predate webRole. New Workbench installs require
  // an explicit declaration from the operator approving the immutable image.
  const workbench = site.releases.openviet_gis;
  const server = site.releases[gisServer];
  if (workbench && (provisioning || workbench.webRole !== undefined)) {
    assert(workbench.webRole === "workbench", "openviet_gis requires webRole=workbench");
    if (server) {
      assert(workbench.web.split("@").at(-1) !== server.web.split("@").at(-1),
        "GIS Workbench and GIS Server require distinct web images");
    }
  }
  if (server?.webRole !== undefined) {
    assert(server.webRole === "api-proxy", "openviet_gis_server requires webRole=api-proxy");
  }
}

export function compose(site, tenant, id, secrets, root) {
  const erp = id === "openviet_erp";
  const target = tenant[id], images = site.releases[id], oidc = site.oidc;
  assert(Object.hasOwn(products, id), "Unknown service");
  if (webOnly(id)) {
    return { services: { web: {
      image: images.web, restart: "unless-stopped", read_only: true,
      ports: ["127.0.0.1:" + target.port + ":8080"],
      security_opt: ["no-new-privileges:true"], cap_drop: ["ALL"],
      tmpfs: ["/tmp", "/config", "/data"],
    } } };
  }
  const db = erp ? "openviet_erp" : "openvietgis";
  const user = erp ? "postgres" : "openvietgis";
  const postgres = {
    image: images.postgres, restart:"unless-stopped",
    environment:{POSTGRES_DB:db, POSTGRES_USER:user, POSTGRES_PASSWORD:secrets.db,
      [erp ? "APP_PASSWORD" : "RUNTIME_DB_PASSWORD"]:secrets.app},
    volumes:["db:" + (erp ? "/var/lib/postgresql/data" : "/var/lib/postgresql")],
    healthcheck:{test:["CMD","pg_isready","-h","127.0.0.1","-U",user,"-d",db],interval:"3s",timeout:"4s",retries:40},
  };
  if (erp) postgres.volumes.push(join(root,"public","init-erp.sh") +
    ":/docker-entrypoint-initdb.d/001-erp.sh:ro");
  const pg = {postgres:{condition:"service_healthy"}};
  const services = {postgres};
  if (!erp) services.migrate = {
    image:images.api, depends_on:pg, restart:"no", entrypoint:["/bin/sh","-ec"],
    command:["ovg-migrate upgrade --apply --dir /app/apps/api/migrations/sql && ovg-migrate modules upgrade --apply --modules-dir /app/modules"],
    environment:{OPENVIETGIS_MIGRATION_DATABASE_URL:"postgresql://openvietgis:" + secrets.db + "@postgres:5432/" + db},
  };
  const environment = erp ? {
    OVF_ENV:"production", OVF_BIND_ADDR:"0.0.0.0:8080", OVF_AUTO_MIGRATE:"1",
    DATABASE_URL:"postgres://ovf_app:" + secrets.app + "@postgres:5432/" + db,
    OVF_BLOB_DIR:"/var/lib/ovf/blobs",
    OVF_OIDC_ISSUER:oidc.issuer, OVF_OIDC_JWKS_URL:oidc.jwks, OVF_OIDC_CLIENT_ID:target.client,
    OVF_OIDC_AUDIENCE:target.client, OVF_OIDC_SCOPES:"openid profile email ovf_tenant",
    OVF_OIDC_AUTHORIZE_URL:oidc.authorize, OVF_OIDC_TOKEN_URL:oidc.token,
    OVF_CORS_ORIGINS:target.origin,
  } : {
    OPENVIETGIS_ENVIRONMENT:"production", OPENVIETGIS_BIND_ADDR:"0.0.0.0:8000",
    OPENVIETGIS_DATABASE_URL:"postgresql://openvietgis_runtime:" + secrets.app + "@postgres:5432/" + db,
    OPENVIETGIS_DB_MAX_CONNECTIONS:"8", OPENVIETGIS_ARTIFACT_STORE_DIR:"/var/lib/openvietgis/artifacts",
    OPENVIETGIS_APPLICATION_SESSION_SECRET:secrets.session, OPENVIETGIS_CSRF_SECRET:secrets.csrf,
    OPENVIETGIS_BOOTSTRAP_SECRET:secrets.bootstrap, OPENVIETGIS_SESSION_COOKIE_SECURE:"true",
    OPENVIETGIS_WEB_BASE_URL:target.origin, OPENVIETGIS_API_PUBLIC_BASE_URL:target.origin,
    OVG_CORS_ORIGINS:target.origin,
    OPENVIETGIS_OIDC_PROVIDERS:JSON.stringify({rauthy:{issuer:oidc.issuer,
      display_name:"OpenViet ID", client_id:target.client, client_secret:target.secret}}),
  };
  validateMultipart(site,id,target);
  if(target.multipart){
    const s=target.multipart;
    Object.assign(environment,{
      OPENVIETGIS_ENVIRONMENT:"qa",
      OPENVIETGIS_CLOUD_UPLOADS_CANDIDATE:"1",
      OPENVIETGIS_CLOUD_UPLOADS_WRITE_CANDIDATE:"1",
      OPENVIETGIS_OBJECT_STORE_ENDPOINT:s.endpoint,
      OPENVIETGIS_OBJECT_STORE_REGION:s.region,
      OPENVIETGIS_OBJECT_STORE_BUCKET:s.bucket,
      OPENVIETGIS_OBJECT_STORE_ACCESS_KEY_ID:s.accessKeyId,
      OPENVIETGIS_OBJECT_STORE_SECRET_ACCESS_KEY:s.secretAccessKey,
    });
  }
  // Compose interpolates dollar signs even when the configuration is JSON.
  for (const key of Object.keys(environment)) environment[key] = environment[key].replaceAll("$", () => "$$");
  services.api = {
    image:images.api, restart:"unless-stopped", environment,
    depends_on:erp ? pg : {...pg,migrate:{condition:"service_completed_successfully"}},
    volumes:["files:" + (erp ? "/var/lib/ovf/blobs" : "/var/lib/openvietgis/artifacts")],
    healthcheck:{test:erp ? ["CMD","curl","-fsS","http://127.0.0.1:8080/api/health"] :
      ["CMD","/usr/local/bin/openvietgis-api-rust","--healthcheck"], interval:"5s",timeout:"5s",retries:30},
  };
  services.web = {
    image:images.web, restart:"unless-stopped", depends_on:{api:{condition:"service_healthy"}},
    ports:["127.0.0.1:" + target.port + ":80"],
  };
  return {services,volumes:{db:{},files:{}}};
}
