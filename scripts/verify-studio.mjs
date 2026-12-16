import { createRequire } from "node:module";
import { execFileSync as exec } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { session } from "../e2e/parity/session.mjs";
import { expect } from "@playwright/test";
process.env.OVF_GIS_DIST = "apps/web/dist";
if (!process.argv.includes("--fixtures")) {
  exec("sh", ["build.sh"], { cwd: "tools/studio", stdio: "inherit" });
  exec("git", [
    "diff",
    "--exit-code",
    "--",
    "packages/workbench/src/gis/studio.wasm",
    "packages/workbench/src/gis/speed.wasm",
  ]);
  for (const cwd of ["packages/workbench", "apps/web"])
    exec("node_modules/.bin/tsc", ["--noEmit"], { cwd, stdio: "inherit" });
  exec("node_modules/.bin/vite", ["build"], {
    cwd: "apps/web",
    stdio: "inherit",
  });
  for (const args of [
    ["scripts/verify-analysis.mjs", "--fixtures"],
    ["scripts/verify-overlay.mjs", "--fixtures"],
    ["scripts/verify-delta.mjs", "--browser"],
  ])
    exec(process.execPath, args, { stdio: "inherit" });
}
const feature = (type, coordinates) => ({
  type: "Feature",
  properties: {},
  geometry: { type, coordinates },
});
const line = feature("LineString", [
    [0, 0],
    [1, 1],
    [2, 2],
  ]),
  pt = feature("Point", [3, 3]);
const fc = { type: "FeatureCollection", features: [line, pt] };
const {
  instance: { exports: k },
} = await WebAssembly.instantiate(
  readFileSync("packages/workbench/src/gis/studio.wasm"),
);
function calc(op, opts = {}) {
  const data = Buffer.from(
    JSON.stringify({ fc, op, i: 0, j: 1, x: 3, y: 3, d: 0.2, m: 1, ...opts }),
  );
  k.base();
  new Uint8Array(k.memory.buffer, k.base(), data.length).set(data);
  const n = k.run(data.length);
  return n
    ? JSON.parse(Buffer.from(k.memory.buffer, k.base(), n).toString())
    : null;
}
assert.equal(calc("split").fc.features.length, 3);
assert.deepEqual(calc("move").fc.features[0].geometry.coordinates[1], [4, 4]);
assert.deepEqual(calc("box").hits, [1]);
assert.deepEqual(calc("snap").fc.features[0].geometry.coordinates[1], [3, 3]);
assert.equal(calc("vertex", { j: 8 }), null);
assert(
  Math.abs(
    calc("rotate", { x: 90 }).fc.features[0].geometry.coordinates[0][0] - 2,
  ) < 1e-8,
);
const poly = (x) =>
  feature("Polygon", [
    [
      [x, 0],
      [x + 2, 0],
      [x + 2, 2],
      [x, 2],
      [x, 0],
    ],
  ]);
assert.equal(
  calc("merge", { fc: { ...fc, features: [poly(0), poly(1)] } }).fc.features
    .length,
  1,
);
assert.equal(
  calc("validate", {
    fc: {
      ...fc,
      features: [
        feature("Polygon", [
          [
            [0, 0],
            [2, 2],
            [0, 2],
            [2, 0],
            [0, 0],
          ],
        ]),
      ],
    },
  }),
  null,
);
test("Studio UI, OPFS, WASM SIMD, GDAL", async (t) => {
  const { page, button } = await session(t);
  await page.route("**/processing/algorithms", (r) =>
    r.fulfill({ json: { items: [] } }),
  );
  await button("Công cụ PostGIS").click();
  await button("Trên máy").click();
  await button("Biên tập và tệp").click();
  const file = page.getByLabel("Tệp cá nhân", { exact: true });
  const input = {
    name: "test.geojson",
    mimeType: "application/geo+json",
    buffer: Buffer.from(JSON.stringify({ ...fc, features: [line] })),
  };
  await file.setInputFiles(input);
  const out = page.locator("fieldset output");
  await page.getByLabel("Phép biên tập").selectOption("batch");
  await button("Chạy biên tập").click();
  await expect(out).toContainText("SIMD", { timeout: 15000 });
  await button("Lưu tệp trên máy").click();
  await expect(out).toContainText("Đã lưu");
  await button("Mở tệp").click();
  await expect(out).toContainText("Đã mở");
  for (const format of ["GPKG", "ESRI Shapefile", "DXF", "GeoJSON"]) {
    await page.getByLabel("Định dạng đích").selectOption(format);
    const done = page.waitForEvent("download", { timeout: 30000 });
    await button("Chuyển và tải tệp").click();
    await expect(out).not.toContainText("Đang xử lý", { timeout: 95000 });
    console.log(format, await out.innerText());
    await expect(out).toContainText("Đã tạo");
    const download = await done,
      raw = readFileSync(await download.path());
    assert(raw.length > 50);
    if (format !== "GeoJSON") {
      const unzip = createRequire(
        new URL("../packages/workbench/package.json", import.meta.url),
      )("fflate").unzipSync;
      const all =
        format === "ESRI Shapefile"
          ? unzip(raw)
          : { [download.suggestedFilename()]: raw };
      await file.setInputFiles(
        Object.entries(all).map(([name, data]) => ({
          name,
          buffer: Buffer.from(data),
          mimeType: "application/octet-stream",
        })),
      );
      await page.getByLabel("Định dạng đích").selectOption("GeoJSON");
      const next = page.waitForEvent("download", { timeout: 30000 });
      await button("Chuyển và tải tệp").click();
      await expect(out).toContainText("Đã tạo", { timeout: 25000 });
      const restored = JSON.parse(
        readFileSync(await (await next).path(), "utf8"),
      );
      assert.equal(restored.features.length, 1);
      assert.deepEqual(
        restored.features[0].geometry.coordinates[1].slice(0, 2),
        [1, 1],
      );
      await file.setInputFiles(input);
    }
  }
  page.once("dialog", (d) => d.accept());
  await button("Xóa tệp").click();
  await expect(out).toContainText("Đã xóa");
});
import { chromium } from "@playwright/test";
import { stripTypeScriptTypes } from "node:module";
test("Compute shaders on SwiftShader", async () => {
  const browser = await chromium.launch({
    args: [
      "--enable-unsafe-webgpu",
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
    ],
  });
  try {
    const p = await browser.newPage();
    await p.route("**/*", (r) =>
      r.fulfill({ contentType: "text/html", body: "<p>test</p>" }),
    );
    await p.goto("http://localhost/");
    p.on("console", (m) => console.log(m.text()));
    await p.addScriptTag({
      content: stripTypeScriptTypes(
        readFileSync("packages/workbench/src/gis/studioGpu.ts", "utf8"),
      ).replace("export ", ""),
    });
    const results = await p.evaluate(async () => {
      let r = [];
      for (const op of [1, 4]) {
        const f = await accelerator(op, 3, 1, 1);
        r.push(
          f
            ? Array.from(
                await f(
                  new Float64Array(
                    op === 1 ? [3, 2, 0, 1, 2, 0] : [0, 1, 2, 0, 1, 2, 0, 1, 2],
                  ),
                  op === 1 ? 3 : 9,
                ),
              )
            : "none",
        );
      }
      return r;
    });
    assert.deepEqual(results[0], [0.5, 0, NaN]);
    assert(Math.abs(results[1][4] - 45) < 0.001);
    assert(Number.isNaN(results[1][0]));
  } finally {
    await browser.close();
  }
});
