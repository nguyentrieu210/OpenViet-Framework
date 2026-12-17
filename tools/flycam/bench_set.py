"""Georeferenced synthetic flight for timing the browser pipeline.

The fixture scene rendered along a serpentine grid, upsampled to a drone-sized
frame with sensor noise, and tagged with WGS84 GPS so the web app can build
DEM and Ortho in GPS mode. Needs numpy, opencv, pillow and pyproj.

    python tools/flycam/bench_set.py OUT [--cols 9] [--rows 6] [--width 4000] [--quality 92] [--focal35 31]
"""

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, TiffImagePlugin
from pyproj import Transformer

sys.path.insert(0, str(Path(__file__).parent))
from fixture import make  # noqa: E402


def dms(value):
    r = TiffImagePlugin.IFDRational
    d = int(value)
    m = int((value - d) * 60)
    s = ((value - d) * 60 - m) * 60
    return (r(d), r(m), r(round(s * 10000), 10000))


def build(root, cols=9, rows=6, width=4000, quality=92, noise=6, focal35=0):
    root = Path(root)
    # Same 4 m spacing as fixture.large(): about 90 % forward and side overlap.
    route = [
        ((c if r % 2 == 0 else cols - 1 - c) * 4 - 16, r * 4 - 14)
        for r in range(rows)
        for c in range(cols)
    ]
    make(root, route=route)
    size = (width, width * 3 // 4)
    wgs = Transformer.from_crs(32648, 4326, always_xy=True)
    rng = np.random.default_rng(300)
    total = 0
    for i, (cx, cy) in enumerate(route):
        path = root / "images" / f"{i}.jpg"
        img = cv2.resize(cv2.imread(str(path)), size, interpolation=cv2.INTER_CUBIC)
        img = np.clip(img + rng.integers(-noise, noise + 1, img.shape, dtype=np.int16), 0, 255)
        lon, lat = wgs.transform(500000 + cx, 1200000 + cy)
        exif = Image.Exif()
        exif[0x0110] = "Bench 4000"
        if focal35:
            # SPEC 116: FocalLengthIn35mmFilm. 31 mm is 3582 px on 4000 x 3000; the scene uses 3600.
            exif[0x8769] = {0xA405: focal35}
        # fixture.make(): ground plane at 50 m, camera 40 m + (i % 3) * 1.3 m above it.
        exif[0x8825] = {
            1: "N",
            2: dms(lat),
            3: "E",
            4: dms(lon),
            5: 0,
            6: TiffImagePlugin.IFDRational(round((90 + (i % 3) * 1.3) * 100), 100),
        }
        out = root / f"DJI_{i:04}.jpg"
        Image.fromarray(cv2.cvtColor(img.astype("u1"), cv2.COLOR_BGR2RGB)).save(
            out, quality=quality, exif=exif
        )
        path.unlink()
        total += out.stat().st_size
    (root / "images").rmdir()
    (root / "project.json").unlink()
    print(len(route), "images", round(total / 1048576), "MiB", flush=True)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("out")
    a.add_argument("--cols", type=int, default=9)
    a.add_argument("--rows", type=int, default=6)
    a.add_argument("--width", type=int, default=4000)
    a.add_argument("--quality", type=int, default=92)
    a.add_argument("--focal35", type=int, default=0)
    o = a.parse_args()
    build(o.out, o.cols, o.rows, o.width, o.quality, focal35=o.focal35)
