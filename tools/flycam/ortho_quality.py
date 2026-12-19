"""SPEC 118 FR-1186: how sharp and clean an orthomosaic is, measured against its own photos.

Any RGB(A) GeoTIFF in a projected CRS in ground metres works (web Flycam, main, Agisoft): its unit
must be within 1% of a geodesic metre at the ortho centre, so UTM passes and Web Mercator (cos(lat)
of a metre on the ground) is refused away from the equator. Bands are uint8: a 16-bit or float
export is refused, convert it with gdal_translate -ot Byte -scale. Cells are square and north-up. N near-nadir
photos spread over the area (EXIF GPS, XMP gimbal pitch, yaw and relative altitude) are placed on
the ortho from GPS, yaw and scale, registered by OpenCV ECC homography from 40 to 10 cm over the
photo, then around its windows (AKAZE, ORB and SIFT matching failed on grass, see research.md), and
compared per 256x256 window after a local ECC shift. Thresholds below are fixed; research.md
section 2 records them.

    python tools/flycam/ortho_quality.py ORTHO.tif PHOTOS --out q.json [--n 12] [--labels L.tif]
        [--like base.json] [--crops DIR] [--crop NAME,X,Y,SIDE_M ...]

--like reuses the photos, windows (map centre, side in metres, flat flag) and crops of an earlier
JSON, so main, a branch and Agisoft are measured on the same ground. The base must share the CRS and
thresholds. The summary then lists the base windows this run could not measure, and the flat ones it
measured on a patch's worth fewer data cells (missing), and sums the base again on the windows both
runs measured (base). Needs numpy, opencv, pillow, rasterio.
"""

import argparse
import json
import re
import sys
from pathlib import Path

import cv2
import numpy as np
import rasterio
from PIL import Image
from rasterio.crs import CRS
from rasterio.enums import Resampling
from rasterio.warp import transform as project
from rasterio.windows import Window

WINDOW = 256  # cells per window side
LEVELS = (0.4, 0.2, 0.1)  # m per pixel of the registration pyramid (or the ortho cell when coarser)
NADIR = 15  # degrees from vertical
MIN_CC = 0.5  # ECC correlation of the photo with the ortho at the finest level
MAX_SHIFT = 2.0  # m, local shift of a window after the homography
MIN_VALID = 0.5  # share of the window with ortho data and photo; patches count on that part only
EDGES = 0.05  # flat window: Canny edge share of the photo below this
TAU = 0.08  # wrong colour: chromaticity difference after the window white balance
MIN_PATCH = 0.1  # m^2
REACH = 0.5  # m: an ortho colour seen in the photo this close is not wrong (registration, parallax)
SIGMA = 1.5  # sharpness: Laplacian of Gaussian of this many of the coarser cell (photo pixel or ortho cell)
METHOD = 4  # raise when a change moves the numbers, so a base measured the old way is refused
CROP_NAME = r"[\w-]+"  # a crop names its PNG in --crops: no path separator, no dot


def limits():
    return {k: globals()[k] for k in ("WINDOW", "LEVELS", "NADIR", "MIN_CC", "MAX_SHIFT", "MIN_VALID", "EDGES", "TAU", "REACH", "MIN_PATCH", "SIGMA", "METHOD")}


def dms(v):
    return float(v[0]) + float(v[1]) / 60 + float(v[2]) / 3600


def meta(path):
    """GPS, focal in pixels, height above ground and gimbal angles, or the reason it is unusable.
    A photo PIL cannot open raises; measure() makes that its reason."""
    with Image.open(path) as im:
        try:
            exif = im.getexif()
            gps, ex = exif.get_ifd(0x8825), exif.get_ifd(0x8769)
        except Exception:  # an Exif block that is not TIFF, or cut in its header: only the EXIF is bad
            return {"reason": "bad EXIF"}
        xmp = im.info.get("xmp", b"")
        w, h = im.size
    xmp = xmp.decode("utf8", "replace") if isinstance(xmp, bytes) else str(xmp)
    drone = {k: float(v) for k, v in re.findall(r'(\w+)(?:="|>)([-+]?\d+(?:\.\d+)?)', xmp)}
    if 2 not in gps or 4 not in gps:
        return {"reason": "no GPS"}
    try:
        lat = dms(gps[2]) * (-1 if gps.get(1) == "S" else 1)
        lon = dms(gps[4]) * (-1 if gps.get(3) == "W" else 1)
        # mm per FocalPlaneResolutionUnit; EXIF reads a missing unit as inches, 1 has no length.
        unit = {2: 25.4, 3: 10, 4: 1, 5: 0.001}.get(ex.get(0xA210, 2))
        if 0x920A in ex and 0xA20E in ex and unit:
            # The resolution is the sensor's: a photo shrunk with its EXIF kept still names the sensor width.
            focal = float(ex[0x920A]) * float(ex[0xA20E]) / unit * (w / float(ex[0xA002]) if ex.get(0xA002) else 1)
        elif ex.get(0xA405):
            focal = float(ex[0xA405]) / 36 * max(w, h)
        else:
            return {"reason": "no focal length"}
    except (ArithmeticError, LookupError, TypeError, ValueError):
        return {"reason": "bad EXIF"}
    if not (abs(lat) <= 90 and abs(lon) <= 180):  # NaN too; PROJ raises past 90 degrees
        return {"reason": "bad GPS"}
    if "RelativeAltitude" not in drone:
        return {"reason": "no relative altitude"}
    if not (focal > 0 and drone["RelativeAltitude"] > 0):
        return {"reason": "height %g m, focal %g px" % (drone["RelativeAltitude"], focal)}
    return {
        "lat": lat,
        "lon": lon,
        "focal": focal,
        "height": drone["RelativeAltitude"],
        "pitch": drone.get("GimbalPitchDegree", -90.0),
        "yaw": drone.get("GimbalYawDegree", 0.0),
        "size": [w, h],
    }


def ground_metres(src):
    """Ground metres per CRS unit east and north at the ortho centre: about 1 in UTM, cos(lat) in Web Mercator.
    Distances from the centre of an azimuthal equidistant projection are geodesic lengths on WGS84."""
    b = src.bounds
    cx, cy = (b.left + b.right) / 2, (b.bottom + b.top) / 2
    [lon], [lat] = project(src.crs, "EPSG:4326", [cx], [cy])
    xs, ys = project(src.crs, "+proj=aeqd +lat_0=%.9f +lon_0=%.9f +datum=WGS84" % (lat, lon), [cx, cx + 100, cx], [cy, cy, cy + 100])
    return [float(np.hypot(xs[i] - xs[0], ys[i] - ys[0])) / 100 for i in (1, 2)]


def ground(src, m):
    """Ortho pixel (col, row) under the photo centre, from GPS, tilt and yaw."""
    [x], [y] = project("EPSG:4326", src.crs, [m["lon"]], [m["lat"]])
    off = m["height"] * np.tan(np.radians(90 + m["pitch"]))
    x += off * np.sin(np.radians(m["yaw"]))
    y += off * np.cos(np.radians(m["yaw"]))
    col, row = ~src.transform * (x, y)
    return col, row


def valid_at(src, col, row):
    if not (0 <= col < src.width and 0 <= row < src.height):
        return False
    return bool(src.dataset_mask(window=Window(int(col), int(row), 1, 1))[0, 0])


def pick(src, photos):
    """Near-nadir photos over valid ortho, in farthest-point order from the centroid."""
    pool = [p for p in photos if "reason" not in p["meta"]]
    for p in pool:
        m = p["meta"]
        try:  # per photo, as in measure(): PROJ raises on a point it cannot project, or gives inf
            p["at"] = ground(src, m)
        except Exception as e:
            m["reason"] = "bad GPS: " + type(e).__name__
            continue
        if not np.isfinite(p["at"]).all():
            m["reason"] = "bad GPS: not finite"
        elif abs(90 + m["pitch"]) > NADIR:
            m["reason"] = "oblique"
        elif not valid_at(src, *p["at"]):
            m["reason"] = "outside the ortho"
    pool = [p for p in pool if "reason" not in p["meta"]]
    if not pool:
        return []
    xy = np.array([p["at"] for p in pool])
    chosen = [int(np.argmin(((xy - xy.mean(0)) ** 2).sum(1)))]
    far = ((xy - xy[chosen[0]]) ** 2).sum(1)
    while len(chosen) < len(pool):
        far[chosen[-1]] = -1
        chosen.append(int(np.argmax(far)))
        far = np.where(far < 0, far, np.minimum(far, ((xy - xy[chosen[-1]]) ** 2).sum(1)))
    return [pool[i] for i in chosen]


def read(src, col, row, w, h, out=None):
    """RGB float32 at 0-255 and validity of an ortho window clipped to the raster, optionally resampled."""
    win = Window(col, row, w, h)
    shape = out or (h, w)
    rgb = src.read([1, 2, 3], window=win, out_shape=(3, *shape), resampling=Resampling.average)
    # The alpha band, or data where any band is not nodata: band 1's own mask drops real pixels with red 0.
    mask = src.dataset_mask(window=win, out_shape=shape, resampling=Resampling.nearest) > 0
    # 0 where there is no data: nodata (255, say) or what lies under alpha 0 would reach every blur. 0 keeps
    # the chromaticity of the cells it is blurred with, so a hole bleaches no patch.
    rgb = np.where(mask[..., None], rgb.transpose(1, 2, 0), 0).astype(np.float32)
    return np.ascontiguousarray(rgb), mask


def gray(rgb):
    return cv2.cvtColor(rgb.astype(np.float32), cv2.COLOR_RGB2GRAY)


ECC = (cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 200, 1e-6)


def register(src, photo, m, gsd, around):
    """Homography from photo pixels to ortho pixels and its ECC correlation, or None and the reason.
    around: half the side in metres of the windows block around the photo centre."""
    shot = m["height"] / m["focal"]
    w, h = m["size"]
    c, r = m["at"] if "at" in m else ground(src, m)
    # The guess: nadir photo, y down, turned clockwise by the yaw to face north, centred on its ground point.
    t, s = np.radians(m["yaw"]), shot / gsd
    turn = s * np.array([[np.cos(t), -np.sin(t)], [np.sin(t), np.cos(t)]])
    H = np.vstack([np.hstack([turn, (np.array([c, r]) - turn @ [w / 2, h / 2])[:, None]]), [0, 0, 1]])
    grey = cv2.cvtColor(photo, cv2.COLOR_RGB2GRAY)
    cc = 0.0
    # The whole footprint, then only around the windows: a tilted photo over trees is not one plane.
    for half, levels in ((np.hypot(w, h) / 2 * shot + 10, LEVELS), (around + MAX_SHIFT, LEVELS[1:])):
        c, r = apply(H, w / 2, h / 2)
        c0, r0 = max(0, int(c - half / gsd)), max(0, int(r - half / gsd))
        c1, r1 = min(src.width, int(c + half / gsd)), min(src.height, int(r + half / gsd))
        if c1 - c0 < 2 or r1 - r0 < 2:
            return None, "outside the ortho"
        for level in levels:
            lv = max(level, gsd)
            out = (max(1, round((r1 - r0) * gsd / lv)), max(1, round((c1 - c0) * gsd / lv)))
            region, mask = read(src, c0, r0, c1 - c0, r1 - r0, out)
            P = np.diag([shot / lv, shot / lv, 1])
            R = np.array([[(c1 - c0) / out[1], 0, c0], [0, (r1 - r0) / out[0], r0], [0, 0, 1]])
            try:
                tpl = cv2.resize(grey, None, fx=shot / lv, fy=shot / lv, interpolation=cv2.INTER_AREA).astype(np.float32)
                cc, W = cv2.findTransformECC(tpl, gray(region), (np.linalg.inv(R) @ H @ np.linalg.inv(P)).astype(np.float32), cv2.MOTION_HOMOGRAPHY, ECC, mask.astype(np.uint8), 5)
            except cv2.error:
                return None, "ECC did not converge at %.1f m" % lv
            H = R @ W @ P
    if cc < MIN_CC:
        return None, "ECC correlation %.2f" % cc
    # Ortho cells per photo pixel at the photo centre must stay near the EXIF scale.
    jac = np.array([np.subtract(apply(H, w / 2 + dx, h / 2 + dy), apply(H, w / 2, h / 2)) for dx, dy in ((1, 0), (0, 1))])
    lam = float(np.sqrt(abs(np.linalg.det(jac))))
    if not 0.8 < lam / s < 1.25:
        return None, "scale off"
    return (H, lam), round(float(cc), 3)


def apply(H, x, y):
    v = H @ [x, y, 1]
    return v[0] / v[2], v[1] / v[2]


def disk(r):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def energy(rgb, mask, sigma):
    """Variance of a Laplacian of Gaussian (sampled from its formula and scaled by sigma^2, sigma in pixels,
    so that one sigma in metres reads the same on any grid) inside the mask, away from its border."""
    g = gray(rgb)
    x = np.arange(-np.ceil(4 * sigma), np.ceil(4 * sigma) + 1)
    g1 = np.exp(-(x**2) / (2 * sigma**2))
    g1 /= g1.sum()
    g2 = (x**2 / sigma**2 - 1) * g1  # sigma^2 times the second derivative
    g2 -= g1 * g2.sum()
    lap, r = cv2.sepFilter2D(g, cv2.CV_32F, g2, g1) + cv2.sepFilter2D(g, cv2.CV_32F, g1, g2), len(x) // 2 + 1
    inner = cv2.erode(mask.astype(np.uint8), disk(r)) > 0
    inner[:r], inner[-r:], inner[:, :r], inner[:, -r:] = False, False, False, False
    # None without data left inside the border, or without texture (black, saturated; float noise ~1e-10).
    v = lap[inner].var() if inner.any() else 0
    return float(v) if v > 1e-6 else None


def contrast(o, p, valid, sigma):
    """Grey contrast of o over p (same grid) on the valid cells: the ratio of their deviations in the band
    between smoothing at 2 and 3 sigma. Coarser than the LoG, so blur moves it less; finer than seam
    levelling or colour balancing, which the 4-sigma smoothed grey of T014 read as sharpness (halved
    low-pass: 3.9x). Deviations, not a least-squares slope: a slope shrinks with any misregistration."""
    m = valid.astype(np.float32)
    smooth = lambda g, k: cv2.GaussianBlur(g * m, (0, 0), k * sigma) / np.maximum(cv2.GaussianBlur(m, (0, 0), k * sigma), 1e-6)
    # A band nearer the LoG loses blur (1.5-3 sigma: blur 1.5 cells read 0.50x), a wider one keeps more of a
    # halved 4-sigma low-pass (2-4 sigma: 1.26x); research.md.
    vo, vp = ((smooth(g, 2) - smooth(g, 3))[valid].var() for g in (gray(o), gray(p)))
    return float(np.sqrt(vo / vp)) if min(vo, vp) > 1e-6 else None


def flat(p, valid):
    g = cv2.GaussianBlur(gray(p), (0, 0), 1).clip(0, 255).astype(np.uint8)
    return float((cv2.Canny(g, 50, 150) > 0)[valid].mean())


def patches(o, p, valid, gsd):
    """Area in m^2 and count of connected wrong-colour regions of at least MIN_PATCH."""
    # Chromaticity r, g, b = RGB / (R + G + B): exposure and shading drop out, grass on grey stays.
    co, cp = (img / np.maximum(img.sum(2), 1)[..., None] for img in (cv2.GaussianBlur(a, (0, 0), max(1.0, 0.03 / gsd)) for a in (o, p)))
    cp = cp * np.median(co[valid], 0) / np.maximum(np.median(cp[valid], 0), 1e-3)
    # Wrong where the ortho colour is more than TAU (in its farthest channel) from every photo cell within
    # REACH. Not a per-channel min-max box: grass between a grey road and a yellow line lies inside it.
    r = max(1, round(REACH / gsd))
    far = np.pad(np.where(valid[..., None], cp, 9), ((r, r), (r, r), (0, 0)), constant_values=9).astype(np.float32)
    ys, xs = np.nonzero(valid)
    c = co[ys, xs].astype(np.float32)
    # Nearest offsets first, dropping each cell once a photo cell matches: most match at once.
    at = np.argwhere(disk(r))
    for dy, dx in at[np.argsort(((at - r) ** 2).sum(1), kind="stable")]:
        far_off = np.abs(c - far[ys + dy, xs + dx]).max(1) > TAU
        ys, xs, c = ys[far_off], xs[far_off], c[far_off]
    wrong = np.zeros(valid.shape, np.uint8)
    wrong[ys, xs] = 1
    wrong = cv2.morphologyEx(wrong, cv2.MORPH_OPEN, disk(max(1, round(0.05 / gsd))))
    n, _, stats, _ = cv2.connectedComponentsWithStats(wrong, connectivity=8)
    areas = stats[1:, cv2.CC_STAT_AREA] * gsd * gsd
    areas = areas[areas >= MIN_PATCH]
    return float(areas.sum()), int(len(areas))


def seams(labels, o, p, valid, gsd):
    """Brightness step across each seam in the ortho, minus the step the photo shows there."""
    band, steps = disk(max(2, round(0.2 / gsd))), []
    yo, yp = gray(o), gray(p)
    gain = yo[valid].mean() / max(yp[valid].mean(), 1)
    ids = [int(i) for i in np.unique(labels[valid]) if i > 0]
    for i, a in enumerate(ids):
        for b in ids[i + 1 :]:
            ma, mb = ((labels == a) & valid).astype(np.uint8), ((labels == b) & valid).astype(np.uint8)
            side_a = (cv2.dilate(mb, band) & ma) > 0
            side_b = (cv2.dilate(ma, band) & mb) > 0
            if min(side_a.sum(), side_b.sum()) < 0.5 / gsd * band.shape[0] / 2:
                continue
            step = (yo[side_a].mean() - yo[side_b].mean()) - gain * (yp[side_a].mean() - yp[side_b].mean())
            steps.append(abs(float(step)))
    return steps


def measure(ortho, photos_dir, n=12, labels=None, like=None, crops=None, extra=()):
    src = rasterio.open(ortho)
    # Windows are sized in metres, and --like reuses the base's map coordinates as they are. Web Mercator
    # is projected and in metres, but its metre is cos(lat) on the ground, so the scale is checked too.
    if (src.crs is None or not src.crs.is_projected or src.crs.linear_units_factor[1] != 1
            or max(abs(k - 1) for k in ground_metres(src)) > 0.01):
        raise SystemExit("%s: the ortho needs a projected CRS in ground metres such as UTM, not %s" % (ortho, src.crs))
    t = src.transform
    # Only 8 bits: the range of a 16-bit or float ortho is the exporter's choice, which the tool cannot know.
    if src.count < 3 or set(src.dtypes) != {"uint8"}:
        raise SystemExit("%s: the ortho must be 8-bit RGB(A), at least 3 uint8 bands, not %s. Convert it first: "
                         "gdal_translate -ot Byte -scale <min> <max> 0 255 in.tif out8.tif, or export 8-bit RGB from Agisoft" % (ortho, ", ".join(src.dtypes)))
    # Windows are square in cells and the placement guess puts north up.
    if t.b or t.d or t.a <= 0 or not np.isclose(t.a, -t.e, rtol=1e-6):
        raise SystemExit("%s: the ortho needs square north-up cells, not the transform %s" % (ortho, tuple(t)[:6]))
    if crops:
        # Before measuring: a folder that cannot be made would otherwise lose the whole run at the end.
        Path(crops).mkdir(parents=True, exist_ok=True)
    gsd = abs(src.res[0])
    lab = rasterio.open(labels) if labels else None
    if lab and (lab.transform != src.transform or lab.shape != src.shape):
        raise SystemExit("label raster must share the ortho grid")
    files = sorted(p for p in Path(photos_dir).iterdir() if p.suffix.lower() in (".jpg", ".jpeg"))
    base = json.loads(Path(like).read_text(encoding="utf8")) if like else None
    if base and CRS.from_user_input(base["crs"]) != src.crs:
        raise SystemExit("%s is in %s, the base in %s: export both in one CRS" % (ortho, src.crs, base["crs"]))
    if base and base.get("thresholds") != json.loads(json.dumps(limits())):
        raise SystemExit("the base was measured with other thresholds or an older ortho_quality.py: measure it again")
    if base:
        # A base crop names its PNG in --crops, as --crop does, so the same rule: ../ would write outside it.
        # window-... is allowed here: the base's own window crops carry it.
        named = {c.get("name") for c in base.get("crops", [])}
        bad = sorted(str(c) for c in named if not (isinstance(c, str) and re.fullmatch(CROP_NAME, c)))
        if bad:
            raise SystemExit("%s: a crop name must be letters, digits, _ or -, as it names a PNG in --crops, not %s" % (like, ", ".join(bad)))
        named |= {e[0] for e in extra}
        folded = [c.casefold() for c in named]
        if len(set(folded)) < len(folded):
            raise SystemExit("%s: crop names that differ only in case name one PNG on Windows: %s" % (like, ", ".join(sorted(c for c in named if folded.count(c.casefold()) > 1))))
        names = {w["photo"] for w in base["windows"]}
        files = [f for f in files if f.name in names]
    photos = []
    for f in files:
        # One photo (empty, cut, not an image, a decompression bomb) or a bug of ours it hits must not stop
        # the run: it becomes its reason, with the error type, and the summary counts it.
        try:
            m = meta(f)
        except Exception as e:
            m = {"reason": "photo unreadable: " + type(e).__name__}
        photos.append({"name": f.name, "path": f, "meta": m})
    if base:
        order = list(dict.fromkeys(w["photo"] for w in base["windows"]))
        chosen, n = sorted(photos, key=lambda p: order.index(p["name"])), len(order)
    else:
        chosen = pick(src, photos)
    picked = {p["name"] for p in chosen}
    out = {
        "ortho": str(ortho),
        "gsd": gsd,
        "size": [src.width, src.height],
        "crs": src.crs.to_string(),
        "like": str(like) if like else None,
        "thresholds": limits(),
        "photos": [],
        "windows": [],
        "crops": [],
    }
    for p in photos:
        if p["name"] not in picked:
            out["photos"].append({"name": p["name"], "used": False, "reason": p["meta"].get("reason", "not picked")})
    used, firsts = 0, []  # firsts: each measured photo and its first window, for its crop
    for p in chosen:
        m = p["meta"]
        if used == n:
            m["reason"] = "not picked"
        if "reason" in m:
            out["photos"].append({"name": p["name"], "used": False, "reason": m["reason"]})
            continue
        if "at" in p:
            m["at"] = p["at"]
        mine = [w for w in base["windows"] if w["photo"] == p["name"]] if base else []
        found, done = None, []
        try:
            # From bytes: cv2.imread cannot open a non-ASCII path on Windows. IMREAD_COLOR without
            # IMREAD_ANYDEPTH gives 8 bits per channel whatever the file holds (a 16-bit PNG too).
            data = np.fromfile(p["path"], np.uint8)
            img = cv2.imdecode(data, cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION) if data.size else None
            if img is None:
                got = "photo unreadable"
            else:
                img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
                found, got = register(src, img, m, gsd, max([w["side_m"] for w in mine], default=WINDOW * gsd))
            if found:
                H, lam = found
                # Shrink the photo to the ortho cell first so the warp does not alias.
                cx, cy = m["size"][0] / 2, m["size"][1] / 2
                k = min(1.0, lam)
                small = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else img
                if base:
                    wins = mine
                else:
                    col, row = apply(H, cx, cy)
                    wins = []
                    for oy in (-WINDOW, 0):
                        for ox in (-WINDOW, 0):
                            x, y = src.transform * (round(col) + ox + WINDOW / 2, round(row) + oy + WINDOW / 2)
                            wins.append({"photo": p["name"], "x": x, "y": y, "side_m": WINDOW * gsd})
                done = [window(src, lab, img, small, H, w, gsd, lam) for w in wins]
        except Exception as e:  # as for meta(): the photo is skipped, the type names what broke
            found, got = None, "measurement failed: " + type(e).__name__
        out["photos"].append({"name": p["name"], "used": found is not None, **({"ecc": got} if found else {"reason": got})})
        if found is None:
            out["windows"] += [{**{k: w[k] for k in ("photo", "x", "y", "side_m")}, "skipped": got} for w in mine]
            continue
        used += 1
        out["windows"] += done
        if done and not base:
            firsts.append((p["name"], done[0]))
    if base:
        # The base already lists each photo's window crop: reused as it is, so a name stays with its photo.
        extra = [*((c["name"], c["x"], c["y"], c["side_m"]) for c in base.get("crops", [])), *extra]
    else:
        # One crop per photo, named from its stem made to fit CROP_NAME. Stems that clean alike ("IMG 0001",
        # "IMG_0001") take -2, -3 in photo-name order; case is ignored, as a Windows folder does.
        crop_of, taken = {}, {e[0].casefold() for e in extra}
        for photo in sorted(f[0] for f in firsts):
            stem = "window-" + re.sub(r"[^\w-]", "_", Path(photo).stem)
            name, k = stem, 1
            while name.casefold() in taken:
                k += 1
                name = "%s-%d" % (stem, k)
            taken.add(name.casefold())
            crop_of[photo] = name
        extra = [*extra, *((crop_of[photo], w["x"], w["y"], w["side_m"]) for photo, w in firsts)]
    for name, x, y, side in dict((e[0], e) for e in extra).values():
        entry = {"name": name, "x": x, "y": y, "side_m": side}
        try:  # one crop (an ortho block that cannot be read) must not lose the run either
            out["crops"].append(crop(src, name, x, y, side, gsd, Path(crops)) if crops else entry)
        except Exception as e:
            out["crops"].append({**entry, "skipped": "crop failed: " + type(e).__name__})
    failed = sum(p.get("reason", "").startswith(("photo unreadable", "measurement failed")) for p in out["photos"])
    out["summary"] = {"photos": sum(p["used"] for p in out["photos"]), "photos_failed": failed, **summarize(out["windows"])}
    if base:
        # A base window this run lost is listed, and the base summed again without it, so a lost
        # flat window cannot read as a cleaner ortho.
        now = {(w["photo"], w["x"], w["y"]): w for w in out["windows"]}
        seen = [(b, now.get((b["photo"], b["x"], b["y"]), {})) for b in base["windows"] if "sharpness" in b]
        out["summary"]["base"] = summarize([b for b, w in seen if "sharpness" in w])
        out["summary"]["missing"] = [{"photo": b["photo"], "x": b["x"], "y": b["y"], "skipped": w.get("skipped", "photo not measured")} for b, w in seen if "sharpness" not in w]
        # A flat window that lost a patch's worth of data cells could hide one there.
        # shortcut: compares coverage shares, not cells; an ortho that moves its holes reads clean.
        out["summary"]["missing"] += [
            {"photo": b["photo"], "x": b["x"], "y": b["y"], "skipped": "coverage %.2f, base %.2f" % (w["coverage"], b["coverage"])}
            for b, w in seen
            if "sharpness" in w and b["flat"] and (b["coverage"] - w["coverage"]) * b["side_m"] ** 2 >= MIN_PATCH
        ]
    return out


def summarize(windows):
    done = [w for w in windows if "sharpness" in w]
    flats = [w for w in done if w["flat"]]
    steps = [s for w in done for s in w.get("seam_steps", [])]
    return {
        "windows": len(done),
        "skipped": len(windows) - len(done),
        "sharpness_median": float(np.median([w["sharpness"] for w in done])) if done else None,
        "flat_windows": len(flats),
        "patch_m2": float(sum(w["patch_m2"] for w in flats)),
        "patches": sum(w["patches"] for w in flats),
        "seam_step_median": float(np.median(steps)) if steps else None,
        "seams": len(steps),
    }


def shift(tpl, img, mask, f, t):
    """ECC translation of tpl inside img from t (cells), on both shrunk by f; None when it fails."""
    if f < 1:
        tpl, img = (cv2.resize(a, None, fx=f, fy=f, interpolation=cv2.INTER_AREA) for a in (tpl, img))
    # Only cells shrunk from data alone: INTER_AREA mixes the 0 of a hole into its neighbours, whose edge ECC chased.
    mask = (cv2.resize(mask.astype(np.float32), img.shape[1::-1], interpolation=cv2.INTER_AREA) > 0.999).astype(np.uint8)
    try:
        _, W = cv2.findTransformECC(tpl, img, np.float32([[1, 0, t[0] * f], [0, 1, t[1] * f]]), cv2.MOTION_TRANSLATION, ECC, mask, 5)
    except cv2.error:
        return None
    return W[:, 2].astype(float) / f


def window(src, lab, img, small, H, w, gsd, lam):
    k = min(1.0, lam)
    Hk = H @ np.diag([1 / k, 1 / k, 1])
    side = round(w["side_m"] / gsd)
    col, row = ~src.transform * (w["x"], w["y"])
    x0, y0 = round(col - side / 2), round(row - side / 2)
    res = {k: w[k] for k in ("photo", "x", "y", "side_m")}
    # With --like, only the windows measured on the base count, so both sides compare the same ground.
    if "skipped" in w:
        return {**res, "skipped": "base: " + w["skipped"]}
    if "flat" in w:
        res["flat"] = w["flat"]
    margin = round(MAX_SHIFT / gsd) + 2
    if x0 - margin < 0 or y0 - margin < 0 or x0 + side + margin > src.width or y0 + side + margin > src.height:
        return {**res, "skipped": "ortho edge"}
    o, om = read(src, x0 - margin, y0 - margin, side + 2 * margin, side + 2 * margin)
    inner = (slice(margin, margin + side),) * 2
    # Before the local shift, whose ECC fails on a mostly empty window.
    if om[inner].mean() < MIN_VALID:
        return {**res, "skipped": "coverage %.2f" % om[inner].mean()}

    def place(dx=0.0, dy=0.0):
        return np.array([[1, 0, margin - x0 + dx], [0, 1, margin - y0 + dy], [0, 0, 1.0]]) @ Hk

    def warp(T):
        size = (side + 2 * margin,) * 2
        pw = cv2.warpPerspective(small, T, size, flags=cv2.INTER_LANCZOS4).astype(np.float32)
        pm = cv2.warpPerspective(np.full(small.shape[:2], 255, np.uint8), T, size, flags=cv2.INTER_NEAREST) > 0
        return pw, pm

    pw, pm = warp(place())
    # A tilted photo over uneven ground sits metres off its homography locally: ECC shift coarse to
    # fine, the margin as context on the coarse levels, the window alone at the ortho cell. A coarse level
    # that fails keeps the previous start; the last one must converge, or the window would sit unchecked
    # on the homography. No ncc floor: grass and trees placed right read 0.01-0.26 on main (research.md).
    go, gw, d = gray(o), gray(pw), np.zeros(2)
    for lv in LEVELS:
        if lv > gsd and (e := shift(gw, go, om, gsd / lv, d)) is not None:
            d = e
    e = shift(gw[inner], go, om, 1.0, d + margin)
    if e is None:
        return {**res, "skipped": "local shift did not converge"}
    dx, dy = e - margin
    if np.hypot(dx, dy) * gsd > MAX_SHIFT:
        return {**res, "skipped": "local shift %.2f m" % (np.hypot(dx, dy) * gsd)}
    T = place(dx, dy)
    pw, pm = warp(T)
    o, p, valid = o[inner], pw[inner], (om & pm)[inner]
    if valid.mean() < MIN_VALID:
        return {**res, "skipped": "coverage %.2f" % valid.mean()}
    # The photo's energy on its own full-size grid, on the ground the ortho covers: warping it would blur it.
    Tn = T @ np.diag([k, k, 1])
    poly = cv2.perspectiveTransform(np.float32([[[margin, margin], [margin + side, margin], [margin + side, margin + side], [margin, margin + side]]]), np.linalg.inv(Tn))[0]
    (a, b), (c, d) = np.floor(poly.min(0)).astype(int), np.ceil(poly.max(0)).astype(int)
    if a < 0 or b < 0 or c > img.shape[1] or d > img.shape[0]:
        return {**res, "skipped": "photo edge"}
    cover = np.zeros(om.shape, np.uint8)
    cover[inner] = valid
    seen = cv2.warpPerspective(cover, Tn @ np.array([[1, 0, a], [0, 1, b], [0, 0, 1.0]]), (c - a, d - b), flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP) > 0
    # One Laplacian of Gaussian in metres on both grids: shrinking either side to the other's cell blurs
    # it unless the ratio is a whole number, which made the ratio jump 3x at lam = 1.
    s = SIGMA * max(1.0, lam)
    # Gain and offset between the two cancel through the contrast, measured on the ortho grid.
    eo, ep, gain = energy(o, valid, s), energy(img[b:d, a:c], seen, s / lam), contrast(o, p, valid, s)
    if eo is None or ep is None or gain is None:
        return {**res, "skipped": "sharpness support"}
    go, gp = gray(o)[valid], gray(p)[valid]
    ncc = float(np.corrcoef(go, gp)[0, 1]) if go.std() > 0 and gp.std() > 0 else 0.0
    res.update(shift_m=[round(dx * gsd, 3), round(-dy * gsd, 3)], ncc=round(ncc, 3), coverage=round(float(valid.mean()), 4))
    res["edges"] = flat(p, valid)
    res.setdefault("flat", res["edges"] < EDGES)
    res["sharpness"] = eo / (gain * gain * ep)
    res["patch_m2"], res["patches"] = patches(o, p, valid, gsd) if res["flat"] else (0.0, 0)
    if lab is not None:
        lw = lab.read(1, window=Window(x0, y0, side, side))
        res["seam_steps"] = seams(lw, o, p, valid, gsd)
    return res


def crop(src, name, x, y, side, gsd, folder):
    """The ortho around (x, y) at its own cell, at most 1024 px, as PNG."""
    n = round(side / gsd)
    col, row = ~src.transform * (x, y)
    c0, r0 = max(0, round(col - n / 2)), max(0, round(row - n / 2))
    c1, r1 = min(src.width, round(col + n / 2)), min(src.height, round(row + n / 2))
    if c1 <= c0 or r1 <= r0:
        return {"name": name, "x": x, "y": y, "side_m": side, "skipped": "outside the ortho"}
    rgb, mask = read(src, c0, r0, c1 - c0, r1 - r0)
    img = rgb.clip(0, 255).astype(np.uint8)
    if max(img.shape[:2]) > 1024:
        f = 1024 / max(img.shape[:2])
        img = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    path = folder / (name + ".png")
    # Encoded here, written by Python: cv2.imwrite cannot open a non-ASCII path on Windows, and fails by
    # returning False. A full disk or a folder that cannot be written raises OSError here.
    ok, png = cv2.imencode(".png", cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
    try:
        if ok:
            path.write_bytes(png.tobytes())
    except OSError:
        ok = False
    if not ok:
        return {"name": name, "x": x, "y": y, "side_m": side, "skipped": "write failed"}
    return {"name": name, "x": x, "y": y, "side_m": side, "png": str(path), "px": list(img.shape[1::-1])}


def main(argv=None):
    a = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    a.add_argument("ortho")
    a.add_argument("photos")
    a.add_argument("--out", required=True)
    a.add_argument("--n", type=int, default=12)
    a.add_argument("--labels")
    a.add_argument("--like")
    a.add_argument("--crops")
    a.add_argument("--crop", action="append", default=[], help="NAME,X,Y,SIDE_M in the ortho CRS")
    args = a.parse_args(argv)
    # Every argument is checked here, before minutes of measuring that a bad one would crash at the end.
    for flag, path, kind in (("ortho", args.ortho, "file"), ("photos", args.photos, "folder"), ("--labels", args.labels, "file"), ("--like", args.like, "file")):
        if path is not None and not (Path(path).is_file() if kind == "file" else Path(path).is_dir()):
            a.error("%s: no such %s: %s" % (flag, kind, path))
    if Path(args.out).is_dir() or not Path(args.out).parent.is_dir():
        a.error("--out must be a file in a folder that exists: %s" % args.out)
    if args.crops and Path(args.crops).exists() and not Path(args.crops).is_dir():
        a.error("--crops is not a folder: %s" % args.crops)
    if args.n < 1:
        a.error("--n must be at least 1, not %d" % args.n)
    extra = []
    for c in args.crop:
        f = c.split(",")
        try:
            name, x, y, side = f[0], *map(float, f[1:])
        except ValueError:  # not 4 fields, or one that is not a number
            a.error("--crop must be NAME,X,Y,SIDE_M, not %s" % c)
        if not re.fullmatch(CROP_NAME, name) or name.casefold().startswith("window-"):
            a.error("--crop %s: the name, which names the PNG, must be letters, digits, _ or -, not window-..., the photo windows' crops" % c)
        if not (np.isfinite([x, y, side]).all() and side > 0):
            a.error("--crop %s: X and Y must be finite and SIDE_M above 0" % c)
        # Without case: Road.png and road.png are one file on Windows and macOS.
        if name.casefold() in {e[0].casefold() for e in extra}:
            a.error("--crop %s: the name %s is given twice" % (c, name))
        extra.append((name, x, y, side))
    result = measure(args.ortho, args.photos, args.n, args.labels, args.like, args.crops, extra)
    Path(args.out).write_text(json.dumps(result, indent=1, allow_nan=False), encoding="utf8")
    print(json.dumps(result["summary"]))


if __name__ == "__main__":
    sys.exit(main())
