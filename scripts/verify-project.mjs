import { execFileSync as exec } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
if (!process.argv.includes("--fixtures")) {
  exec("sh", ["build.sh"], { cwd: "tools/project-store", stdio: "inherit" });
  exec("git", [
    "diff",
    "--exit-code",
    "--",
    "apps/web/public/assets/project113v1.wasm",
  ]);
  for (const cwd of ["packages/workbench", "apps/web"])
    exec("node_modules/.bin/tsc", ["--noEmit"], { cwd, stdio: "inherit" });
  exec("node_modules/.bin/vite", ["build"], {
    cwd: "apps/web",
    stdio: "inherit",
  });
}
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end("<title>Fixture</title>");
  }
  if (!/^\/(sw\.js|assets\/[\w.-]+)$/.test(req.url)) {
    res.writeHead(404);
    return res.end();
  }
  res.setHeader(
    "Content-Type",
    req.url.endsWith(".js")
      ? "text/javascript"
      : req.url.endsWith(".wasm")
        ? "application/wasm"
        : "text/html",
  );
  res.end(readFileSync("apps/web/dist" + req.url));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const host = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const p = await context.newPage();
  await p.goto(host);
  const pass = "synthetic-only-113";
  const { id, bench } = await p.evaluate(async (pass) => {
    const mod = await import("/assets/store113v1.js");
    const must = (b) => {
      if (!b) throw Error("fixture mismatch");
    };
    const point = (i) => ({
      id: String(i),
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [100 + (i % 250) / 100, 10 + Math.floor(i / 250) / 100],
      },
      properties: { name: "parcel" + i },
    });
    const rows = Array.from({ length: 50000 }, (_, i) => point(i));
    const store = await mod.createStore();
    const start = performance.now();
    for (const row of rows) store.put("A", row);
    const build = performance.now() - start;
    const scan = [],
      rust = [];
    for (let i = -20; i < 200; i++) {
      const x = 100 + ((i + 20) % 180) / 100,
        y = 10 + ((i + 20) % 155) / 100;
      let t = performance.now();
      const a = rows.filter((f) => {
        const [u, v] = f.geometry.coordinates;
        return u >= x && u <= x + 0.08 && v >= y && v <= y + 0.08;
      });
      const mid = performance.now();
      let b;
      for (let j = 0; j < 20; j++) b = store.query(x, y, x + 0.08, y + 0.08);
      const end = performance.now();
      must(
        a
          .map((f) => f.id)
          .sort()
          .join() ===
          b
            .map((f) => f.id)
            .sort()
            .join(),
      );
      if (i >= 0) {
        scan.push(mid - t);
        rust.push((end - mid) / 20);
      }
    }
    store.put("B", rows[0]);
    store.erase("A", "0");
    must(store.query(100, 10, 100, 10)[0].layer === "B");
    const stats = (a) => {
      a.sort((x, y) => x - y);
      return [a[99], a[189], a.reduce((x, y) => x + y) / a.length];
    };
    const scope = { projectId: "p", organizationId: "o" },
      base = {
        ...scope,
        id: "map",
        revision: 1,
        config: {
          layers: [
            { layer_id: "A", visible: true },
            { layer_id: "B", visible: false },
          ],
        },
      };
    const layers = ["A", "B", "empty"].map((id, i) => ({
      ...scope,
      id,
      name: id,
      readable: true,
      processable: true,
      canExport: true,
      sourceId: id,
      contentRevision: "orig",
      schemaRevision: "schema",
      canAttributes: true,
      canGeometry: true,
      nativeCrs: 4326,
      geometryType: "Point",
      fields: [{ id: "name" }],
      featureCount: [50000, 1, 0][i],
    }));
    const client = {
      catalog: async () => ({ layers }),
      readMap: async () => base,
      features: async (s, l, after) => {
        const from = after ? Number(after) + 1 : 0,
          end = Math.min(l.featureCount, from + 500);
        return {
          features: rows.slice(from, end),
          next: end < l.featureCount ? String(end - 1) : null,
        };
      },
    };
    const download = () =>
      mod.download(
        client,
        scope,
        base,
        "owner",
        "Test",
        pass,
        new AbortController().signal,
        () => {},
      );
    const fail = async (fn) => {
      try {
        await fn();
      } catch {
        return;
      }
      throw Error("expected rejection");
    };
    layers[1].canExport = false;
    await fail(download);
    layers[1].canExport = true;
    const now = performance.now(),
      { id } = await download();
    const downloadMs = performance.now() - now;
    await fail(() => mod.openCopy(id, "bad"));
    must((await mod.copies()).length === 1);
    Object.assign(window, { mod, scope, client, layers, fail });
    return {
      id,
      bench: { build, scan: stats(scan), rust: stats(rust), downloadMs },
    };
  }, pass);
  console.log("Chromium ms / 50k, [p50,p95,mean]", bench);
  await context.setOffline(true);
  const url = host + "/assets/project113v1.html#" + id;
  async function reopen() {
    const q = await context.newPage();
    q.on("pageerror", (e) => console.error(e));
    await q.goto(url);
    await q.fill("#pass", pass);
    const start = performance.now();
    await q.locator("#login button").first().click();
    await expect(q.locator("#title")).toContainText("3 lớp · 50001", {
      timeout: 30000,
    });
    console.log("Offline unlock ms", performance.now() - start);
    await expect(q.locator("#layers input").nth(1)).not.toBeChecked();
    await q.fill("#search", "parcel49999");
    await expect(q.locator("#feature")).toContainText("49999");
    return q;
  }
  let q = await reopen();
  await q.locator("#results button").first().click();
  await q.check("#move");
  const rect = await q.locator("canvas").boundingBox();
  await q.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(q.locator("#status")).toContainText("Chạm vị trí mới");
  await q.mouse.click(rect.x + rect.width / 2 + 20, rect.y + rect.height / 2);
  await expect(q.locator("#status")).toContainText("Đã đổi tọa độ");
  await q.fill("#props", '{"name":"changed"}');
  await q.fill("#shape", '{"type":"Point","coordinates":[106,11]}');
  await q.click("#save");
  await expect(q.locator("#status")).toContainText("Đã lưu");
  await q.close();
  q = await context.newPage();
  await q.goto(url);
  await q.fill("#pass", pass);
  await q.locator("#login button").first().click();
  await expect(q.locator("#title")).toContainText("50001", { timeout: 30000 });
  await q.fill("#search", "changed");
  await expect(q.locator("#shape")).toHaveValue(/106/);
  await context.setOffline(false);
  assert.equal(
    await p.evaluate(
      async ({ id, pass }) => {
        let sent = 0;
        const { client, layers, scope, mod, fail } = window;
        const sync = (owner = "owner") =>
          mod.sync(
            client,
            scope,
            owner,
            id,
            pass,
            new AbortController().signal,
          );
        await fail(() => sync("other"));
        client.sendDelta = async (l, op, items) => {
          if (items[0].bits !== 3) throw Error("bits");
          sent++;
          l.contentRevision = "new";
          throw Error("lost ack");
        };
        layers[0].contentRevision = "conflict";
        await fail(sync);
        layers[0].contentRevision = "orig";
        await fail(sync);
        client.deltaReceipt = async () => true;
        if ((await sync()) !== 1 || (await sync()) !== 0)
          throw Error("receipt");
        await mod.discard(id, pass);
        if ((await mod.copies()).length) throw Error("discard");
        return sent;
      },
      { id, pass },
    ),
    1,
  );
  console.log("PASS offline, persistence, revision, account, receipt, delete");
} finally {
  await browser.close();
  server.close();
}
import { session } from "../e2e/parity/session.mjs";
process.env.OVF_GIS_DIST = "apps/web/dist";
const clean = [];
try {
  const { page } = await session({ after: (f) => clean.push(f) });
  async function menu(name, cmd) {
    await page
      .locator(".ovg-desktop nav")
      .getByRole("button", { name, exact: true })
      .click();
    await page
      .locator('[role=menuitem][data-command="gis:project.' + cmd + '"]')
      .click();
  }
  await menu("Cơ sở dữ liệu", "locate");
  await page.getByText("Trong phạm vi đã tải · Rust").click();
  await page.getByLabel("Phạm vi EPSG:4326").fill("-180,-90,180,90");
  await expect(page.getByText(/[1-9]\d* hộp bao giao/)).toBeVisible();
  await page.keyboard.press("Escape");
  await menu("Dự án", "archive");
  await page.getByText("Dự án PostGIS ngoại tuyến").click();
  await expect(page.getByText("Tải toàn dự án")).toBeEnabled();
  console.log("PASS workbench locator and archive");
} finally {
  for (const f of clean.reverse()) await f();
}
