import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {once} from "node:events";
import {setTimeout as wait} from "node:timers/promises";

// Status is written by the trusted controller, never by the app or the catalog.
export function activation(status, digest, now) {
  if (status?.status !== "ready" || status.digest !== digest ||
      !Number.isSafeInteger(status.at) || status.at < now - 45 || status.at > now + 5 ||
      !Number.isSafeInteger(status.revision) || status.revision < 0) return null;
  return status.revision;
}

// The pinned native service expects GIS Core at 127.0.0.1:8019. Expose only
// the browser identity and project checks, not a general Core proxy.
export function coreChecks(port, active) {
  const paths = /^\/api\/v1\/(?:me(?:\/identity-links)?|organizations\/[a-f0-9-]{36}\/projects\/[a-f0-9-]{36}\/access\/mine)$/;
  return createServer(async (req,res) => {
    const cookie = req.headers.cookie ?? "";
    if (req.method !== "GET" || !paths.test(req.url) || !/^ovg_session=[^\s;]{1,1024}$/.test(cookie)) {
      res.writeHead(403).end(); return;
    }
    try {
      if (!await active()) throw Error();
      const upstream = await fetch("http://127.0.0.1:" + port + req.url, {
        headers:{cookie}, redirect:"error", signal:AbortSignal.timeout(4000),
      });
      if (upstream.status !== 200) {
        await upstream.body?.cancel();
        res.writeHead(upstream.status === 401 ? 401 : 403).end(); return;
      }
      const data = await upstream.json();
      if (!await active()) throw Error();
      res.writeHead(200, {"Content-Type":"application/json","Cache-Control":"no-store"});
      res.end(JSON.stringify(data));
    } catch { res.writeHead(403).end(); }
  });
}

// Single-tenant, single-instance staging host. Bind only the public status
// directory, never the installer secrets, grants, Docker socket or service DB.
async function supervise([statusDir, tenant, digest, port, origin, issuer, binary]) {
  assert(/^[a-f0-9-]{36}$/.test(tenant) && /^[a-f0-9]{64}$/.test(digest));
  assert(/^\d+$/.test(port) && +port >= 1024 && +port <= 65535 && ![8019,9188].includes(+port));
  assert(origin === new URL(origin).origin && origin.startsWith("https://"));
  assert(issuer === new URL(issuer).origin + "/auth/v1/" && issuer.startsWith("https://"));
  assert(binary.startsWith("/"));
  const path = join(statusDir, tenant + "-openviet_gis");
  const current = async () => {
    try {
      const state = JSON.parse(await readFile(path,"utf8"));
      return activation(state, digest, Math.floor(Date.now()/1000));
    } catch { return null; }
  };
  for (;;) {
    const revision = await current();
    if (revision === null) { await wait(1000); continue; }
    const active = async () => (await current()) === revision;
    const server = coreChecks(port,active);
    server.listen(8019,"127.0.0.1");
    await once(server,"listening");
    const child = spawn(binary, [], {
      stdio:"ignore", env:{
        OVG_MCP_RAUTHY_ISSUER:issuer, OVG_MCP_RESOURCE:origin + "/mcp",
        OVG_MCP_LISTEN:"127.0.0.1:9188", OVG_MCP_FULL_TOOLS:"0",
        OVG_MCP_OAUTH_CLIENTS:"ovg-stage-unregistered",
      }
    });
    const exited = once(child,"exit");
    while (child.exitCode === null && child.signalCode === null && await active()) await wait(1000);
    server.close();
    server.closeAllConnections();
    if (!child.kill("SIGTERM")) throw Error("GIS Copilot unavailable");
    await exited;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await supervise(process.argv.slice(2));
