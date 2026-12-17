"""Assemble the portable x64 distribution on the build host, without executing the payload."""

from pathlib import Path
import argparse, hashlib, zipfile, shutil, struct, subprocess
from email.parser import BytesParser

here = Path(__file__).resolve().parent
repo = here.parents[1]


def checksum(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def extract(path, dest, expected=None):
    if expected and checksum(path) != expected:
        raise ValueError("Unexpected SHA256 " + path.name)
    with zipfile.ZipFile(path) as z:
        for key in z.namelist():
            if not (dest / key).resolve().is_relative_to(dest.resolve()):
                raise ValueError("Path outside bundle")
        z.extractall(dest)


def x64(file):
    with file.open("rb") as f:
        if f.read(2) != b"MZ":
            return False
        f.seek(60)
        f.seek(struct.unpack("<I", f.read(4))[0])
        return f.read(6) == b"PE\0\0\x64\x86"


def package(assets, kernel, out, strip):
    # A debug kernel is ~90 MB and 5x slower per tile than release (SPEC 116).
    if kernel.stat().st_size > 20 * 2**20:
        raise ValueError("Kernel over 20 MB. Build it with cargo build --release.")
    root = out / "OpenViet-Flycam"
    root.mkdir(parents=True)
    from fixture import make

    make(root / "Du-an-mau.ovfly")
    extract(
        assets / "electron-v45.7.0-win32-x64.zip",
        root,
        "911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82",
    )
    (root / "electron.exe").rename(root / "OpenViet-Flycam.exe")
    resources = root / "resources"
    runtime = resources / "runtime"
    extract(
        assets / "python.zip",
        runtime,
        "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3",
    )
    cuda = assets / "colmap-x64-windows-cuda.zip"
    expected = "60f77bd8e9823e6d2b39082ee665f69c91900011d5321fc54a4dfebe3de110b7"
    if checksum(cuda) != expected:
        raise ValueError("Unexpected SHA256 " + cuda.name)
    with zipfile.ZipFile(cuda) as archive:
        for name in archive.namelist():
            if Path(name).parent == Path("bin") and (
                name.endswith(".dll") or name == "bin/colmap.exe"
            ):
                archive.extract(name, runtime / "cuda")
        license_text = "\n".join(
            line[3:].strip()
            for line in archive.read("COLMAP.bat").decode().splitlines()
            if line.startswith("rem")
        )
    if not x64(runtime / "cuda/bin/colmap.exe"):
        raise ValueError("Missing CUDA executable")
    requirements = {
        s.split("==")[0]: s.split("==")[1].split()[0]
        for s in (here / "requirements.txt").read_text().splitlines()
        if "==" in s
    }
    wheels = {}
    for wheel in sorted((assets / "wheels").glob("*.whl")):
        with zipfile.ZipFile(wheel) as z:
            meta = BytesParser().parsebytes(
                z.read(
                    next(k for k in z.namelist() if k.endswith(".dist-info/METADATA"))
                )
            )
        name = meta["Name"].lower().replace("_", "-")
        if requirements.pop(name, None) != meta["Version"]:
            raise ValueError(f"Wrong dependency {name}")
        extract(wheel, runtime)
        wheels[wheel.name] = checksum(wheel)
    if requirements:
        raise ValueError(f"Missing packages {requirements}")
    (runtime / "python312._pth").write_text("python312.zip\n.\nimport site\n")
    for name in [
        "flight.py",
        "profiles.py",
        "alignment.py",
        "accelerator.py",
        "products.py",
        "publish.py",
        "viewer.html",
        "requirements.txt",
    ]:
        shutil.copy2(here / name, runtime)
    exe = runtime / "ov-flycam-kernel.exe"
    shutil.copy2(kernel, exe)
    if strip:
        subprocess.run([strip, str(exe)], check=True)
    for file in [
        root / "OpenViet-Flycam.exe",
        runtime / "python.exe",
        exe,
        next((runtime / "pycolmap").glob("_core*.pyd")),
    ]:
        if not x64(file):
            raise ValueError(f"Not an x64 PE file {file}")
    shutil.copytree(here / "desktop", resources / "app")
    if not (resources / "app/dist/flycam.html").exists():
        raise ValueError("Build Flycam renderer first.")
    (root / "HUONG-DAN.txt").write_text(
        (here / "README.md").read_text(encoding="utf8"), encoding="utf-8-sig"
    )
    (root / "THIRD-PARTY.txt").write_text(
        "Electron 45.7.0 (LICENSE, LICENSES.chromium.html)\nCPython 3.12.10 (resources/runtime/LICENSE.txt)\nPython packages: resources/runtime/*.dist-info\nRust kernel: AGPL-3.0-or-later (source/kernel/LICENSE)\nOpenViet Framework: Apache-2.0 (source/LICENSE)\n\n"
        + "\n".join(v + "  " + k for k, v in wheels.items())
        + "\n\nCOLMAP 3.13.0 Windows CUDA (https://github.com/colmap/colmap/releases/tag/3.13.0)\n"
        + expected
        + "  "
        + cuda.name
        + "\n"
        + license_text,
        encoding="utf8",
    )
    source = root / "source"
    source.mkdir()
    shutil.copy2(repo / "LICENSE", source)
    shutil.copytree(
        here,
        source / "kernel",
        ignore=shutil.ignore_patterns("desktop", "__pycache__", "target"),
    )
    gis = repo.parent / "gis"
    shutil.copy2(gis / "LICENSE", source / "kernel")
    shutil.copytree(
        gis, source / "gis", ignore=shutil.ignore_patterns("target", ".git")
    )
    shutil.copytree(repo / "apps/web/src/flycam", source / "renderer")
    shutil.copytree(
        here / "desktop", source / "desktop", ignore=shutil.ignore_patterns("dist")
    )
    shutil.copytree(repo / "specs/030-flycam", source / "spec")
    shutil.copy2(repo / "apps/web/flycam.html", source)
    (source / "kernel/Cargo.toml").write_text(
        (here / "Cargo.toml").read_text().replace("../../../gis", "../gis")
    )
    (source / "gis/Cargo.toml").write_text(
        (gis / "Cargo.toml").read_text().split("members = [")[0]
        + 'members = ["crates/ovg-core","crates/ovg-processing","crates/ovg-spatial","crates/ovg-terrain"]\n\n[workspace.package]'
        + (gis / "Cargo.toml").read_text().split("[workspace.package]")[1]
    )
    (source / "BUILD.txt").write_text(
        "OpenVietGis 277af6fb062c72a25c0ddd7d5a3c72eefc68d053. Run cargo build --release --locked --target x86_64-pc-windows-gnu from kernel with Rust 1.100.1 and MinGW-w64. Sources for numerical dependencies are identified by Cargo.lock and requirements.txt. See HUONG-DAN.txt for the host build.\n"
    )
    notices = []
    for dep in sorted(
        (repo / "node_modules/.pnpm").glob("*/node_modules/*/package.json")
    ) + sorted((repo / "node_modules/.pnpm").glob("*/node_modules/@*/*/package.json")):
        if dep.parent.is_symlink():
            continue
        for f in dep.parent.glob("*"):
            if f.is_file() and f.name.lower() in (
                "license",
                "license.md",
                "license.txt",
                "copying",
                "notice",
            ):
                notices.extend([str(dep.parent.name), f.read_text(errors="replace")])
    (root / "Web-Licenses.txt").write_text("\n\n".join(notices), encoding="utf8")
    files = sorted(p for p in root.rglob("*") if p.is_file())
    manifest = root / "SHA256SUMS.txt"
    manifest.write_text(
        "".join(
            checksum(p) + "  " + p.relative_to(root).as_posix() + "\n" for p in files
        )
    )
    artifact = out / "OpenViet-Flycam-Windows-x64.zip"
    with zipfile.ZipFile(artifact, "x", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        for p in files + [manifest]:
            z.write(p, p.relative_to(out))
    with zipfile.ZipFile(artifact) as z:
        if z.testzip():
            raise ValueError("CRC mismatch")
    artifact.with_suffix(".zip.sha256").write_text(
        checksum(artifact) + "  " + artifact.name + "\n"
    )
    print(artifact, len(files), artifact.stat().st_size, checksum(artifact))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for arg in ["assets", "kernel", "out"]:
        parser.add_argument(arg, type=Path)
    parser.add_argument("--strip")
    package(**vars(parser.parse_args()))
