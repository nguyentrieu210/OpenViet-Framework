import { execFileSync as exec } from "node:child_process";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import {
  changePath,
  finishLocal,
  installFast,
  transformPath,
} from "../packages/workbench/src/gis/mapGeometry.ts";
import { session } from "../e2e/parity/session.mjs";
import { expect } from "@playwright/test";
import test from "node:test";
const dir = "packages/workbench/src/gis/";
const load = async (name) =>
  (await WebAssembly.instantiate(readFileSync(dir + name + ".wasm"))).instance
    .exports;
process.env.OVF_GIS_DIST = "apps/web/dist";
if (!process.argv.includes("--fixtures")) {
  exec("sh", ["build.sh"], { cwd: "tools/direct-edit", stdio: "inherit" });
  exec("git", [
    "diff",
    "--exit-code",
    "--",
    dir + "fast.wasm",
    dir + "direct.wasm",
  ]);
  for (const cwd of ["packages/workbench", "apps/web"])
    exec("node_modules/.bin/tsc", ["--noEmit"], { cwd, stdio: "inherit" });
  exec("node_modules/.bin/vite", ["build"], {
    cwd: "apps/web",
    stdio: "inherit",
  });
  exec(
    process.execPath,
    [
      "--test",
      "--test-concurrency=2",
      ...Array.from(
        { length: 9 },
        (_, i) => "e2e/parity/EDIT-0" + (i + 1) + ".mjs",
      ),
    ],
    { stdio: "inherit" },
  );
  exec(process.execPath, ["scripts/verify-delta.mjs", "--browser"], {
    stdio: "inherit",
  });
}
const k = await load("direct");
const call = (
  kind,
  items,
  sketch,
  index = 0,
  ids = items.map((_, i) => String(i)),
) => {
  const input = Buffer.from(
    JSON.stringify({ kind, items, sketch, index, ids }),
  );
  const addr = k.base();
  new Uint8Array(k.memory.buffer, addr, input.length).set(input);
  const n = k.run(input.length);
  return n
    ? JSON.parse(Buffer.from(k.memory.buffer, addr, n).toString())
    : null;
};
const line = (...coordinates) => ({ type: "LineString", coordinates });
const rect = (x, y, w) => ({
  type: "Polygon",
  coordinates: [
    [
      [x, y],
      [x + w, y],
      [x + w, y + w],
      [x, y + w],
      [x, y],
    ],
  ],
});
test("Direct worker binary: polygons, holes, multipart, line endpoints, identities, dimensionality", () => {
  const a = rect(0, 0, 1),
    b = rect(1, 0, 1),
    hole = rect(0.1, 0.1, 0.2);
  const cut = call("split", [a], line([0.5, -1], [0.5, 2]));
  assert.equal(cut.length, 2);
  assert.equal(call("merge", cut).length, 1);
  assert.equal(call("merge", [a, b]).length, 1);
  assert.equal(call("merge", [a, rect(3, 3, 1)]), null);
  const withHole = call("hole", [a], hole);
  assert.equal(withHole[0].coordinates.length, 2);
  assert.deepEqual(call("fill", withHole, null, 1), [a]);
  assert.equal(call("hole", [a], rect(2, 2, 1)), null);
  const multi = { type: "MultiPoint", coordinates: [[1, 2]] };
  const added = call("append", [multi], { type: "Point", coordinates: [3, 4] });
  assert.deepEqual(call("detach", added, null, 1), [multi]);
  const source = line([0, 0], [1, 0], [2, 0]);
  const parts = call("split", [source], line([1, -1], [1, 1]));
  assert.equal(parts.length, 2);
  assert.deepEqual(call("merge", parts), [source]);
  assert.equal(call("split", [source], line([2, -1], [2, 1])), null);
  assert.deepEqual(call("delete", [], null, 0, ["a", "b"]), []);
  assert.equal(call("delete", [], null, 0, ["a", "a"]), null);
  assert.deepEqual(call("topology", [a]), [a]);
  assert.equal(call("topology", [line([0, 0, 8], [1, 1, 8])]), null);
});
const hooks = registerHooks({
  resolve(id, c, next) {
    return next(id === "./mapGeometry" ? id + ".ts" : id, c);
  },
});
const locks =
  await import("../packages/workbench/src/gis/sketchConstraints.ts");
const { buildSnapIndex } =
  await import("../packages/workbench/src/gis/mapSnap.ts");
hooks.deregister();
const samples = [
  [108.44, 11.94],
  [100, 80],
  [-10, -20],
].map((p) => [p, locks.along(p, 321, 45)]);
installFast(await load("fast"));
test("WASM vertex operations, constraints, snap, path validation and rotation", () => {
  const fail = () => assert.fail("unexpected fallback");
  const path = [
    [0, 0],
    [2, 0],
    [2, 2],
  ];
  assert.deepEqual(changePath(changePath(path, 1, 1, [1, 0]), 1, 3), path);
  assert.deepEqual(changePath(path, 0, 2, [0, 1])[0], [0, 1]);
  assert.equal(finishLocal("Polygon", path, fail).coordinates[0].length, 4);
  assert.equal(
    finishLocal(
      "Polygon",
      [
        [0, 0],
        [2, 2],
        [0, 2],
        [3, 0],
      ],
      fail,
    ),
    null,
  );
  assert.equal(
    finishLocal(
      "LineString",
      [
        [0, 0],
        [0, 0],
      ],
      fail,
    ),
    null,
  );
  assert.deepEqual(finishLocal("Point", [[1, 1]], fail).coordinates, [1, 1]);
  const turned = transformPath(
    [
      [0, 0],
      [2, 0],
    ],
    0,
    0,
    90,
  );
  assert(Math.abs(turned[0][0] - 1) < 1e-9 && turned[1][1] > 0);
  for (const [p, ref] of samples) {
    const actual = locks.along(p, 321, 45);
    assert(Math.hypot(actual[0] - ref[0], actual[1] - ref[1]) < 1e-10);
    assert(Math.abs(locks.inverse(p, actual).distance - 321) < 1e-6);
  }
  const snap = buildSnapIndex([
    {
      ref: { layerId: "a", featureId: "a" },
      shape: {
        points: [],
        lines: [
          [
            [0, 0],
            [2, 0],
          ],
        ],
        polygons: [],
      },
    },
  ]);
  assert.equal(snap([1, 0], 20)?.kind, "edge");
});
test("Blocked WASM retains drawing without writes", async (t) => {
  const { page, button } = await session(t);
  await page.route("**/fast-*.wasm", (r) => r.abort());
  await page.reload();
  await expect(button("Vẽ đối tượng")).toBeEnabled();
  await button("Vẽ đối tượng").click();
  await expect(page.locator(".ovg-map-editor")).toHaveAttribute(
    "data-engine",
    "js",
  );
  await page
    .getByTestId("gis-map-canvas")
    .click({ position: { x: 242, y: 168 } });
  await expect(
    page.getByRole("dialog", { name: "Đối tượng mới" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
});
