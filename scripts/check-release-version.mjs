import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
function tomlVersion(path, section) {
  const lines = read(path).split(/\r?\n/);
  const header = lines.indexOf("[" + section + "]");
  const version = lines.slice(header + 1).find(line => /^\s*(\[|version\s*=)/.test(line));
  const result = header >= 0 && version?.match(/^\s*version\s*=\s*"([^"]+)"/)?.[1];
  if (!result) throw new Error("Missing version in " + path + " [" + section + "]");
  return result;
}

const version = tomlVersion("Cargo.toml", "workspace.package");
const versions = {
  workbench: JSON.parse(read("packages/workbench/package.json")).version,
  desktopCargo: tomlVersion("apps/desktop/src-tauri/Cargo.toml", "package"),
  desktopBundle: JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json")).version,
};
const tag = process.argv[2];
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
if (!stableVersion.test(version)) throw new Error("Expected a stable x.y.z release version");
for (const [artifact, found] of Object.entries(versions)) {
  if (found !== version) throw new Error(artifact + " version " + found + " differs from Rust workspace " + version);
}
if (tag !== undefined && tag !== "v" + version) {
  throw new Error("Tag " + tag + " does not match release v" + version);
}
console.log("OpenViet Framework v" + version + ": Rust, Workbench, and desktop versions agree.");
