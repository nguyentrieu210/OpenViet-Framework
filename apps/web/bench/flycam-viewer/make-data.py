#!/usr/bin/env python3
"""Synthetic data for the Flycam result-viewer bench (SPEC 116).

Writes into OUT (about 1 GB; delete it after the bench). Names after OUT write only those files,
so a run can stay under the dev host's 600 MB cap:
  photo0..15.jpg   4000x3000 aerial-like JPEGs (photos pane)
  ortho.png        8192^2 RGBA, NoData alpha outside the flight footprint (as surface.ts)
  ortho.tif        same pixels, tiled 256, DEFLATE, internal overviews down to 512 px
  ortho-strip.tif  same pixels, one uncompressed RGBA strip: the layout surface.ts writes today
  dsm.png          8192^2 colour preview with the surface.ts ramp
  dsm.tif          float32 heights, tiled 256, DEFLATE + float predictor, NoData -9999, overviews
  dsm-strip.tif    same heights, one uncompressed float32 strip: the layout surface.ts writes today
  big.png          10000x9000 RGBA ortho, larger than MAX_TEXTURE_SIZE 8192
  tile0..23.webp   256^2 tiles cut from the ortho (decode probe)
All rasters are EPSG:32648 at left 500000, top 1200000 over 480 m (main.tsx uses the same grid).
Needs numpy + GDAL (micromamba env "gis"):

  $GISBIN/python apps/web/bench/flycam-viewer/make-data.py <out> [file...]
"""
import os
import sys

import numpy as np
from osgeo import gdal, osr

gdal.UseExceptions()
out = sys.argv[1]
ONLY = set(sys.argv[2:])
os.makedirs(out, exist_ok=True)
SIDE = int(os.environ.get("SIDE", 8192))
srs = osr.SpatialReference()
srs.ImportFromEPSG(32648)


def resize(a, w, h):
    src = gdal.GetDriverByName("MEM").Create("", a.shape[1], a.shape[0], 1, gdal.GDT_Float32)
    src.GetRasterBand(1).WriteArray(a)
    return gdal.Translate("", src, format="MEM", width=w, height=h, resampleAlg="bilinear").ReadAsArray()


def texture(w, h, seed, grain=0.08):
    r = np.random.default_rng(seed)
    t = np.zeros((h, w), np.float32)
    for k, amp in ((6, 0.45), (40, 0.25), (220, 0.15), (900, 0.08)):
        t += amp * resize(r.random((max(2, h * k // w), k), dtype=np.float32), w, h)
    t += grain * r.random((h, w), dtype=np.float32)
    return t


def mem(bands, kind=gdal.GDT_Byte, nodata=None):
    h, w = bands[0].shape
    m = gdal.GetDriverByName("MEM").Create("", w, h, len(bands), kind)
    m.SetGeoTransform((500000, 480 / w, 0, 1200000, 0, -480 / w))
    m.SetProjection(srs.ExportToWkt())
    for i, b in enumerate(bands):
        m.GetRasterBand(i + 1).WriteArray(b)
        if nodata is not None:
            m.GetRasterBand(i + 1).SetNoDataValue(nodata)
    if len(bands) == 4:
        m.GetRasterBand(4).SetColorInterpretation(gdal.GCI_AlphaBand)
    return m


def save(name, src, driver, options=(), overviews=None):
    if ONLY and name not in ONLY:
        return
    path = os.path.join(out, name)
    if overviews:
        # Overviews must exist before the copy so GTiff stores them inside the file.
        levels, f = [], 2
        while max(src.RasterXSize, src.RasterYSize) / f >= 512:
            levels.append(f)
            f *= 2
        src.BuildOverviews(overviews, levels)
        options = [*options, "COPY_SRC_OVERVIEWS=YES"]
    gdal.GetDriverByName(driver).CreateCopy(path, src, options=list(options))
    print(name, os.path.getsize(path) // 1024, "KiB", flush=True)


def u8(a):
    return np.clip(a, 0, 255).astype(np.uint8)


def footprint(w, h):
    yy, xx = np.ogrid[-1 : 1 : h * 1j, -1 : 1 : w * 1j]
    return (xx**2 / 0.92 + yy**2 / 0.8) < 1


def ortho(w, h, seed):
    inside = footprint(w, h)
    t, s = texture(w, h, seed), texture(w, h, seed + 1, 0.02)
    return [u8(40 + 170 * t) * inside, u8(60 + 150 * t * (0.7 + 0.3 * s)) * inside, u8(30 + 120 * s) * inside, np.where(inside, 255, 0).astype(np.uint8)], s


def heights(side, s):
    inside = footprint(side, side)
    f = 0.85 * s + 0.12 * texture(side, side, 9, 0.0)
    f = (f - f.min()) / max(1e-3, float(f.max() - f.min()))
    return f, inside


for i in range(16):
    if ONLY and f"photo{i}.jpg" not in ONLY:
        continue
    t, s = texture(4000, 3000, i), texture(4000, 3000, 100 + i, 0.02)
    save(f"photo{i}.jpg", mem([u8(40 + 170 * t), u8(60 + 150 * t * (0.7 + 0.3 * s)), u8(30 + 120 * s)]), "JPEG", ["QUALITY=92"])

bands, s = ortho(SIDE, SIDE, 7)
save("ortho.png", mem(bands), "PNG")
save("ortho.tif", mem(bands), "GTiff", ["TILED=YES", "BLOCKXSIZE=256", "BLOCKYSIZE=256", "COMPRESS=DEFLATE", "PHOTOMETRIC=RGB", "ALPHA=YES"], "AVERAGE")
save("ortho-strip.tif", mem(bands), "GTiff", ["TILED=NO", f"BLOCKYSIZE={SIDE}", "PHOTOMETRIC=RGB", "ALPHA=YES"])
for k in range(24):
    x, y = SIDE // 2 - 768 + 256 * (k % 6), SIDE // 2 - 512 + 256 * (k // 6)
    save(f"tile{k}.webp", mem([b[y : y + 256, x : x + 256] for b in bands]), "WEBP", ["QUALITY=80"])
del bands
f, inside = heights(SIDE, s)
del s
save("dsm.png", mem([u8(25 + 210 * f) * inside, u8(104 + 105 * f) * inside, u8(160 - 94 * f) * inside, np.where(inside, 255, 0).astype(np.uint8)]), "PNG")
z = np.where(inside, 18 + 38 * f, -9999).astype(np.float32)
del f
save("dsm.tif", mem([z], gdal.GDT_Float32, -9999), "GTiff", ["TILED=YES", "BLOCKXSIZE=256", "BLOCKYSIZE=256", "COMPRESS=DEFLATE", "PREDICTOR=3"], "AVERAGE")
save("dsm-strip.tif", mem([z], gdal.GDT_Float32, -9999), "GTiff", ["TILED=NO", f"BLOCKYSIZE={SIDE}"])
del z
if not ONLY or "big.png" in ONLY:
    bands, _ = ortho(10000, 9000, 11)
    save("big.png", mem(bands), "PNG")
