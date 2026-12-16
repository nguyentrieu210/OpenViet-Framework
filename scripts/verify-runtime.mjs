import { execFileSync as exec } from "node:child_process";
import { readFileSync as read } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { createServer } from "node:http";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { session } from "../e2e/parity/session.mjs";
import { DraftRuntime } from "../packages/workbench/src/gis/runtime.ts";
import {
  changePath,
  edits,
  finishLocal,
  installFast,
} from "../packages/workbench/src/gis/mapGeometry.ts";
import { capacity } from "../packages/workbench/src/gis/capacity.ts";
const g = "packages/workbench/src/gis/",
  dist = "apps/web/dist/";
process.env.OVF_GIS_DIST = dist;
if (!process.argv.includes("--fixtures")) {
  exec("sh", ["build.sh"], { cwd: "tools/runtime", stdio: "inherit" });
  exec("git", [
    "diff",
    "--exit-code",
    "--",
    g + "runtime.wasm",
    g + "speed.wasm",
  ]);
  exec(process.execPath, ["scripts/verify-direct.mjs"], { stdio: "inherit" });
  exec(process.execPath, ["scripts/verify-studio.mjs", "--fixtures"], {
    stdio: "inherit",
  });
}
const wasm = async (b) => (await WebAssembly.instantiate(b)).instance.exports;
const runtime = async () =>
  new DraftRuntime(await wasm(read(g + "runtime.wasm")));
test("Separate maps, differential index updates, redo invalidation and large arrays", async () => {
  const a = await runtime(),
    b = await runtime();
  let p = [
    [0, 0],
    [1, 0],
    [2, 0],
  ];
  a.load(p);
  b.load(p);
  const q = changePath(p, 1, 2, [1, 2]);
  a.commit(p, q, edits.get(q));
  assert.deepEqual([...a.candidates(q, [0.9, 1.9], [1.1, 2.1])], [1, 2, 3]);
  assert.equal(b.candidates(p, [0.9, 1.9], [1.1, 2.1]).length, 0);
  assert.deepEqual(a.history(5, p), p);
  const restored = a.history(6, q);
  assert.deepEqual(restored, q);
  assert.deepEqual(a.finish("LineString", restored).coordinates, q);
  assert.equal(a.load(Array(65537).fill([1, 2])), false);
  assert.equal(
    capacity({ hardwareConcurrency: 16, deviceMemory: 2 }).workers,
    1,
  );
  assert.equal(
    capacity({ hardwareConcurrency: 8, deviceMemory: 8 }).workers,
    4,
  );
});
test("Benchmark pre-102 and integrated WASM, same immutable XY result", async () => {
  const baseline = "8ede7df6b7198c425fb0ffdd0561ad2c64275924";
  const base = (file) => exec("git", ["show", baseline + ":" + g + file]);
  const old = await import(
    "data:text/javascript;base64," +
      Buffer.from(
        stripTypeScriptTypes(base("mapGeometry.ts").toString()),
      ).toString("base64")
  );
  old.installFast(await wasm(base("fast.wasm")));
  installFast(await wasm(read(g + "fast.wasm")));
  const a = await runtime();
  for (const n of [1000, 10000, 50000]) {
    const src = Array.from({ length: n }, (_, i) => [105 + i / 1e6, 11]);
    const start = performance.now();
    a.load(src);
    const loadMs = performance.now() - start;
    let p = src,
      prior = src;
    const times = [[], [], [], []];
    const record = (j, t) => times[j].push(performance.now() - t);
    for (let i = 0; i < 120; i++) {
      const v = [108 + i / 1e6, 12],
        k = 30;
      let t = performance.now();
      const previous = old.changePath(prior, k, 2, v);
      record(0, t);
      assert(old.finishLocal("LineString", previous, () => null));
      record(2, t);
      t = performance.now();
      const next = changePath(p, k, 2, v);
      a.commit(p, next, edits.get(next));
      record(1, t);
      assert(a.finish("LineString", next));
      record(3, t);
      assert.deepEqual(previous[k], next[k]);
      prior = previous;
      p = next;
    }
    assert.deepEqual(p, prior);
    const stats = times.map((values) => {
      const x = values.slice(20).sort((a, b) => a - b);
      return [x[49], x[94]].map((v) => +v.toFixed(5));
    });
    console.log(
      "BENCH",
      JSON.stringify({
        n,
        loadMs,
        editOld: stats[0],
        editNew: stats[1],
        checkedOld: stats[2],
        checkedNew: stats[3],
      }),
    );
  }
});
test("Adaptive pool reuses WASM, affine result, personal archive", async (t) => {
  const { page, button } = await session(t);
  await page.route("**/processing/algorithms", (r) =>
    r.fulfill({ json: { items: [] } }),
  );
  let workers = 0;
  page.on("worker", (w) => {
    if (w.url().includes("studio.worker-")) workers++;
  });
  await button("Công cụ PostGIS").click();
  await button("Trên máy").click();
  await button("Biên tập và tệp").click();
  const f = {
    type: "Feature",
    properties: { name: "Khu A" },
    geometry: {
      type: "LineString",
      coordinates: [
        [1, 2],
        [2, 3],
        [3, 4],
      ],
    },
  };
  const json = {
    name: "khu.geojson",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ type: "FeatureCollection", features: [f] }),
    ),
  };
  const input = page.getByLabel("Tệp cá nhân", { exact: true });
  await input.setInputFiles(json);
  await page.getByLabel("Phép biên tập").selectOption("affine");
  await page.getByLabel("Góc (°)", { exact: true }).fill("90");
  for (let i = 0; i < 2; i++) {
    await button("Chạy biên tập").click();
    await expect(page.locator("fieldset output")).toContainText("SIMD");
    const download = page.waitForEvent("download");
    await button("Tải GeoJSON").click();
    const pts = JSON.parse(read(await (await download).path())).features[0]
      .geometry.coordinates;
    assert(Math.abs(pts[2][0] + 4) < 1e-10 && Math.abs(pts[2][1] - 3) < 1e-10);
  }
  assert.equal(workers, 1);
  await input.setInputFiles([
    json,
    {
      ...json,
      name: "diem.ndjson",
      buffer: Buffer.from(
        JSON.stringify({
          ...f,
          geometry: { type: "Point", coordinates: [2, 3] },
        }),
      ),
    },
  ]);
  await button("Tạo bản đồ ngoại tuyến").click();
  await expect(page.locator('a[href*="offline-map-112v1.html"]')).toContainText(
    "2 lớp",
  );
  page.once("dialog", (d) => d.accept());
  await button("Xóa bản đồ").click();
  await expect(page.locator('a[href*="offline-map-112v1.html"]')).toHaveCount(
    0,
  );
});
test("Offline cold reopen without API, GPU buffer reuse, original file", async (t) => {
  const server = createServer((req, res) => {
    const name = req.url.slice(1);
    if (
      ![
        "sw.js",
        "assets/offline-map-112v1.js",
        "assets/offline-map-112v1.html",
      ].includes(name)
    ) {
      res.end("test");
      return;
    }
    res.setHeader(
      "Content-Type",
      name.endsWith("js") ? "text/javascript" : "text/html",
    );
    res.end(read(dist + name));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const browser = await chromium.launch({
    args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage(),
    host = "http://127.0.0.1:" + server.address().port;
  await page.goto(host);
  const id = await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const id = "map-1-2-" + crypto.randomUUID(),
      d = await (
        await (
          await navigator.storage.getDirectory()
        ).getDirectoryHandle("local-maps-v1", { create: true })
      ).getDirectoryHandle(id, { create: true });
    async function save(n, b) {
      const s = await (
        await d.getFileHandle(n, { create: true })
      ).createWritable();
      await s.write(b);
      await s.close();
    }
    const bounds = [0, 0, 1, 1];
    await save("xy", new Float64Array([0, 0, 1, 1]));
    await save("source0", "original");
    await save(
      "index",
      JSON.stringify({
        name: "A",
        layers: [{ name: "A.json", count: 1 }],
        bounds,
        blocks: [{ bounds, layer: 0, start: 0, size: 32 }],
      }),
    );
    return id;
  });
  await page.addInitScript(() => {
    const p = WebGL2RenderingContext.prototype;
    const old = p.bufferData;
    window.uploads = 0;
    p.bufferData = function (...a) {
      window.uploads++;
      return old.apply(this, a);
    };
  });
  await page.context().setOffline(true);
  await page.goto(host + "/assets/offline-map-112v1.html#" + id);
  await expect(page.locator("footer")).toContainText("WebGL 2");
  await page.locator("#in").click();
  await expect(page.locator("footer")).toContainText("1.5×");
  assert.equal(await page.evaluate(() => window.uploads), 1);
  const download = page.waitForEvent("download");
  await page.getByText("Tải gốc").click();
  assert.equal(read(await (await download).path(), "utf8"), "original");
});
test("Chromium benchmark COOP isolated synthetic edits and Canvas2D redraw", async (t) => {
  const browser = await chromium.launch({
    args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const old = (file) =>
    exec("git", [
      "show",
      "8ede7df6b7198c425fb0ffdd0561ad2c64275924:" + g + file,
    ]);
  const mod = (b) => stripTypeScriptTypes(b.toString());
  const files = {
    "/": Buffer.from('<canvas width="960" height="540"></canvas>'),
    "/base.js": mod(old("mapGeometry.ts")),
    "/now.js": mod(read(g + "mapGeometry.ts")),
    "/store.js": mod(read(g + "runtime.ts")),
    "/baseline.wasm": old("fast.wasm"),
    "/store.wasm": read(g + "runtime.wasm"),
  };
  await page.route("**/*", (r) => {
    const path = new URL(r.request().url()).pathname;
    return files[path]
      ? r.fulfill({
          body: files[path],
          headers: {
            "Cross-Origin-Opener-Policy": "same-origin",
            "Cross-Origin-Embedder-Policy": "require-corp",
          },
          contentType:
            path === "/"
              ? "text/html"
              : path.endsWith("js")
                ? "text/javascript"
                : "application/wasm",
        })
      : r.abort();
  });
  await page.goto("http://localhost/");
  const results = await page.evaluate(async () => {
    const old = await import("/base.js"),
      now = await import("/now.js"),
      { DraftRuntime } = await import("/store.js");
    const wasm = async (u) =>
      (await WebAssembly.instantiateStreaming(fetch(u))).instance.exports;
    old.installFast(await wasm("/baseline.wasm"));
    const model = new DraftRuntime(await wasm("/store.wasm"));
    const canvas = document.querySelector("canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true });
    const results = [];
    for (const n of [1000, 10000, 50000]) {
      let a = Array.from({ length: n }, (_, i) => [
          105 + i / n,
          11 + Math.sin(i * 0.001) * 0.1,
        ]),
        b = a;
      const init = performance.now();
      model.load(b);
      const load = performance.now() - init;
      const samples = [[], [], []];
      for (let i = 0; i < 65; i++) {
        const p = [105 + i / 1e5, 11.01];
        const before = () => {
          const t = performance.now();
          a = old.changePath(a, 30, 2, p);
          if (!old.finishLocal("LineString", a)) throw Error("old");
          samples[0].push(performance.now() - t);
        };
        const after = () => {
          const t = performance.now(),
            next = now.changePath(b, 30, 2, p);
          model.commit(b, next, now.edits.get(next));
          b = next;
          if (!model.finish("LineString", b)) throw Error("new");
          samples[1].push(performance.now() - t);
        };
        if (i % 2) {
          before();
          after();
        } else {
          after();
          before();
        }
        if (a[30][0] !== b[30][0]) throw Error("mismatch");
        const t = performance.now();
        ctx.clearRect(0, 0, 960, 540);
        ctx.beginPath();
        for (const p of b)
          ctx.lineTo((p[0] - 105) * 950, 270 + (p[1] - 11) * 1800);
        ctx.stroke();
        ctx.getImageData(0, 0, 1, 1);
        samples[2].push(performance.now() - t);
      }
      const [prev, next, redraw] = samples.map((v) => {
        const sorted = v.slice(15).sort((a, b) => a - b);
        return [sorted[24], sorted[47]].map((n) => +n.toFixed(4));
      });
      results.push({ n, load, prev, next, redraw });
    }
    return results;
  });
  console.log("CHROMIUM", JSON.stringify(results));
});
test("SIMD affine compared with scalar coordinates on odd batch", async () => {
  const k = await wasm(read(g + "speed.wasm")),
    a = new Float64Array(k.memory.buffer, k.base(), 10002);
  for (let i = 0; i < a.length; i++) a[i] = Math.sin(i) * 40;
  const ref = a.slice(),
    c = Math.cos(0.42),
    s = Math.sin(0.42);
  k.affine(5001, c, s, 5, 8);
  for (let i = 0; i < a.length; i += 2) {
    assert(Math.abs(a[i] - (ref[i] * c - ref[i + 1] * s + 5)) < 1e-12);
    assert(Math.abs(a[i + 1] - (ref[i] * s + ref[i + 1] * c + 8)) < 1e-12);
  }
});
