#!/usr/bin/env node
// Resolve deployment configuration only; this check never starts or pulls containers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "ovf-compose-check-"));
const bundle = join(scratch, "operator-bundle");
const envFile = join(scratch, "compose.env");
const env = { ...process.env };
// Avoid reading a developer/operator's live settings or automatic Compose env files.
for (const name of Object.keys(env)) {
  if (/^(OVF_|POSTGRES_|MINIO_|COMPOSE_)/.test(name)) delete env[name];
}
const required = {
  POSTGRES_ADMIN_PASSWORD: "compose-check-admin",
  POSTGRES_APP_PASSWORD: "compose-check-app",
  MINIO_ROOT_USER: "compose-check-minio",
  MINIO_ROOT_PASSWORD: "compose-check-minio-password",
  OVF_S3_ACCESS_KEY_ID: "compose-check-access",
  OVF_S3_SECRET_ACCESS_KEY: "compose-check-secret",
  OVF_IMAGE_TAG: "ci-config-validation",
};
const limits = {
  OVF_DATA_MAX_ROWS: "5000000",
  OVF_DATA_MAX_UPLOAD_BYTES: "536870912",
  OVF_DATA_MAX_SNAPSHOT_BYTES: "1073741824",
  OVF_DATA_MAX_ARTIFACT_BYTES: "536870912",
  OVF_DATA_MAX_TENANT_BYTES: "2147483648",
  OVF_DATA_MAX_GROUPS: "250000",
  OVF_DATA_XLSX_COMPRESSED_BYTES: "16777216",
  OVF_DATA_XLSX_EXPANDED_BYTES: "134217728",
  OVF_DATA_RETENTION_HOURS: "24",
  OVF_ARCHIVE_MAX_BYTES: "10737418240",
};
const optional = [
  "OVF_MARKETPLACE_DIR",
  "OVF_MARKETPLACE_TRUST_FILE",
  "OVF_MARKETPLACE_RETURN_URL",
  "OVF_STRIPE_API_KEY",
  "OVF_STRIPE_WEBHOOK_SECRET",
  "OVF_STRIPE_PRICE_MAP",
];
const custom = {
  ...Object.fromEntries(Object.entries(limits).map(([name, value]) => [name, String(BigInt(value) + 1n)])),
  OVF_MARKETPLACE_DIR: "/operator/packages",
  OVF_MARKETPLACE_TRUST_FILE: "/operator/publishers.json",
  OVF_MARKETPLACE_RETURN_URL: "https://billing.example.invalid/marketplace",
  OVF_STRIPE_API_KEY: "compose-check-key-marker",
  OVF_STRIPE_WEBHOOK_SECRET: "compose-check-webhook-marker",
  OVF_STRIPE_PRICE_MAP: '{"reviewed_app":"price_config_validation"}',
  OVF_OUTBOX_WORKER: "0",
};

function resolve(files, overrides = {}, expectedError) {
  const result = spawnSync("docker", [
    "compose", "--env-file", envFile,
    ...files.flatMap(file => ["-f", "deploy/prod/" + file]),
    "--profile", "backup", "--profile", "oidc", "config", "--format", "json",
  ], {
    cwd: root, env: { ...env, ...overrides }, encoding: "utf8",
    timeout: 20000, maxBuffer: 2 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (expectedError) {
    assert.notEqual(result.status, 0, "configuration must reject missing " + expectedError);
    assert.ok(result.stderr.includes(expectedError), "expected required setting error for " + expectedError);
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function assertEnvironment(actual, expected) {
  for (const [name, value] of Object.entries(expected)) {
    assert.equal(actual[name], value, "incorrect API environment: " + name);
  }
}
try {
  mkdirSync(join(bundle, "packages"), { recursive: true });
  writeFileSync(join(bundle, "publishers.json"), "[]\n", { mode: 0o600 });
  writeFileSync(envFile, Object.entries(required).map(([key, value]) => key + "=" + value).join("\n") + "\n", { mode: 0o600 });
  for (const base of ["compose.yaml", "compose.ghcr.yaml"]) {
    // Blank numeric settings must fall back to valid defaults rather than break Rust startup.
    const defaults = resolve([base], Object.fromEntries(Object.keys(limits).map(name => [name, ""])));
    assertEnvironment(defaults.services.api.environment, {
      ...limits, ...Object.fromEntries(optional.map(name => [name, ""])), OVF_OUTBOX_WORKER: "1",
    });
    if (base === "compose.ghcr.yaml") {
      for (const service of ["api", "web"]) {
        assert.equal(defaults.services[service].image, "ghcr.io/nguyentrieu210/openviet-framework-" + service + ":" + required.OVF_IMAGE_TAG);
      }
      resolve([base], { OVF_IMAGE_TAG: "" }, "OVF_IMAGE_TAG");
    }
    const overridden = resolve([base], custom);
    assertEnvironment(overridden.services.api.environment, custom);
    const mounted = resolve([base, "compose.marketplace.yaml"], { ...custom, OVF_MARKETPLACE_HOST_DIR: bundle });
    assertEnvironment(mounted.services.api.environment, {
      ...custom,
      OVF_MARKETPLACE_DIR: "/opt/ovf-marketplace/packages",
      OVF_MARKETPLACE_TRUST_FILE: "/opt/ovf-marketplace/publishers.json",
    });
    const mounts = mounted.services.api.volumes.filter(volume => volume.target.startsWith("/opt/ovf-marketplace/"));
    assert.equal(mounts.length, 2, "mount only package directory and public trust file");
    for (const relative of ["packages", "publishers.json"]) {
      const mount = mounts.find(volume => volume.target === "/opt/ovf-marketplace/" + relative);
      assert.ok(mount, "missing public Marketplace mount " + relative);
      assert.equal(mount.type, "bind");
      assert.equal(mount.source, join(bundle, relative));
      assert.equal(mount.read_only, true, "operator package/trust mounts must be read-only");
      // Compose canonical JSON omits false boolean values (bind: {}); true remains explicit.
      assert.equal(mount.bind?.create_host_path ?? false, false, "missing operator paths must not be silently created");
    }
    resolve([base, "compose.marketplace.yaml"], { OVF_MARKETPLACE_HOST_DIR: "" }, "OVF_MARKETPLACE_HOST_DIR");
  }
  console.log("Production Compose checks passed: 2 stacks, 16 runtime settings, numeric defaults/overrides, disabled billing, explicit image tag and read-only Marketplace mounts.");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
