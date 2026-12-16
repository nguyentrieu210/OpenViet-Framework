"""Assemble static CAD/3D tabs. Python 3.11+, no container daemon or runtime dependencies.

From the Framework repo in a shell with binary redirection:
  gh api repos/nguyentrieu210/OpenViet-ERP/actions/artifacts/16671259003/zip > staging-cad.zip
  curl -fLO https://registry.npmjs.org/three/-/three-0.180.0.tgz
  python scripts/assemble-spatial.py --sources . --output dist/spatial
Use an empty output directory. Mount at /spatial/{cad,3d}/ only with sandbox
allow-scripts allow-downloads, CORS * on static assets, and worker-src data: <origin>/spatial/cad/.
"""
import argparse
import base64
import hashlib
import json
import re
import shutil
import tarfile
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
VIEWER = HERE.parent / "deploy/service-apps/viewer"
# Run 49100173954, OpenVietCAD at the Framework source pin with its scoped cache fix.
ARCHIVE = "11751f8d99a775a3bf71113035ede209cec12a40e09370fd0d50fceb09e6bf4b"
CAD = "e54cfe284dc57300273b773249d7bf0d287d1144"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path, algorithm="sha256"):
    with path.open("rb") as f:
        return hashlib.file_digest(f, algorithm)


def copy_asset(stream, name, target):
    parts = PurePosixPath(name).parts
    require(parts and not name.startswith("/") and ".." not in parts and not re.search(r"[:\\]", name), name)
    dest = target.joinpath(*parts)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("xb") as out:
        shutil.copyfileobj(stream, out)


def assemble_viewer(sources, target):
    pkg = json.loads((VIEWER / "package-lock.json").read_bytes())["packages"]["node_modules/three"]
    tgz = sources / pkg["resolved"].split("/")[-1]
    digest = "sha512-" + base64.b64encode(sha(tgz, "sha512").digest()).decode()
    require(digest == pkg["integrity"], "three integrity mismatch")
    with tarfile.open(tgz) as tar:
        for asset in tar:
            if asset.isfile() and (asset.name == "package/LICENSE" or
                                   asset.name.startswith(("package/build/", "package/examples/jsm/"))):
                copy_asset(tar.extractfile(asset), asset.name[8:], target / "three")
    for name in ("index.html", "main.js", "style.css"):
        shutil.copyfile(VIEWER / name, target / name)


def assemble_cad(sources, target):
    archive = sources / "staging-cad.zip"
    require(sha(archive).hexdigest() == ARCHIVE, "CAD archive mismatch")
    # Read the authenticated container archive as data. Only copy regular static /srv files.
    with zipfile.ZipFile(archive) as z, tempfile.TemporaryDirectory() as tmp:
        image = Path(tmp) / "images.tar.gz"
        with z.open("images.tar.gz") as src, image.open("wb") as dst:
            shutil.copyfileobj(src, dst)
        require(sha(image).hexdigest() == z.read("images.sha256").decode().split()[0], "CAD image mismatch")
        with tarfile.open(image) as tar:
            manifest, = json.load(tar.extractfile("manifest.json"))
            config = json.load(tar.extractfile(manifest["Config"]))
            require(CAD in config["config"]["Labels"].values(), "CAD source mismatch")
            for layer in manifest["Layers"]:
                with tarfile.open(fileobj=tar.extractfile(layer), mode="r|*") as content:
                    for obj in content:
                        path = obj.name.removeprefix("./")
                        if obj.isfile() and path.startswith("srv/"):
                            name = path[4:]
                            if name not in {"sw.js", "app.webmanifest", "ovf-workspace.js"}:
                                copy_asset(content.extractfile(obj), name, target)
    for asset in ("LICENSE", "THIRD_PARTY.md", "worker_pkg/ocs_web_worker.js",
                  "worker_pkg/ocs_web_worker_bg.wasm", "ocs-parse-worker.js"):
        require((target / asset).is_file(), asset)
    require(any(target.glob("*.wasm")), "CAD WASM missing")


def prepare(target):
    index = target / "index.html"
    html = index.read_text(encoding="utf-8")
    require('content="openviet_' + target.name + '"' in html, "Unexpected product")
    if target.name == "cad":
        html = html.replace('<base href="/">', '').replace('<script src="/ovf-workspace.js"></script>', '')
        html = re.sub(r'<link rel="manifest"[^>]*>', '', html)
        html = re.sub(r'<script>\s*// Offline support:.*?</script>', '', html, flags=re.S)
        html = re.sub(r'(["\'])/(?=[A-Za-z])', r'\1./', html)
        # This file-only surface has no network-backed supporter or video directories.
        for feed in ("videos.json", "supporters.json"):
            (target / feed).write_text("[]\n", encoding="utf-8", newline="\n")
        html = html.replace('Open <span>CAD</span> Studio', 'OpenViệt <span>CAD</span>')
        require("serviceWorker.register" not in html and "analytics-loader" not in html, "Unexpected CAD bootstrap")
    html = html.replace('<meta name="openviet-app" content="openviet_' + target.name + '">',
                        '<meta name="openviet-app" content="openviet_' + target.name +
                        '"><script crossorigin="anonymous" src="./ovf-workspace.js"></script>')
    shutil.copyfile(HERE / "spatial-bridge.js", target / "ovf-workspace.js")
    index.write_text(html, encoding="utf-8", newline="\n")
    entries = sorted(p for p in target.rglob("*") if p.is_file())
    for item in entries:
        if item.suffix == ".wasm":
            with item.open("rb") as binary:
                require(binary.read(4) == b"\x00asm", str(item))
    manifest = "".join(sha(path).hexdigest() + "  " + path.relative_to(target).as_posix() + "\n" for path in entries)
    print(target.name, len(entries), "files", hashlib.sha256(manifest.encode()).hexdigest())
    (target / "SHA256SUMS").write_text(manifest, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--product", choices=["cad", "3d"])
    args = parser.parse_args()
    for product, assemble in [("3d", assemble_viewer), ("cad", assemble_cad)]:
        if not args.product or args.product == product:
            args.output.mkdir(exist_ok=True, parents=True)
            with tempfile.TemporaryDirectory(dir=args.output.parent) as tmp:
                staging = Path(tmp) / product
                staging.mkdir()
                assemble(args.sources, staging)
                prepare(staging)
                require(not (args.output / product).exists(), "Target already exists")
                staging.rename(args.output / product)
