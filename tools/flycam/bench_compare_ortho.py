"""Compare orthos in one projected CRS. Keep source windows and reference seams fixed.

python tools/flycam/bench_compare_ortho.py images previous.json previous-labels.tif \
  --flycam new.tif --metashape agisoft.tif --odm odm.tif \
  --report report.json --checkpoints GCP --reference previous.tif
"""
import argparse
import csv
import json
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.vrt import WarpedVRT
from rasterio.enums import Resampling

from ortho_quality import measure, summarize


def checkpoints(report, folder, photos):
    """Intersect held-out Helenenschacht rays. No alignment or datum fitting here."""
    config = report["config"]
    if report["fit"]["epsg"] != 32633 or report["fit"]["mode"] != "gps":
        raise ValueError("Expected the GPS-only Helenenschacht reconstruction, UTM 33N")
    files = sorted(p for p in photos.iterdir() if p.suffix.lower() in (".jpg", ".jpeg"))
    if len(files) != report["total"]:
        raise ValueError("Photo count differs from the reconstruction")
    cameras = {files[a["index"]].name: a for a in report["cameras"]}
    c = config["camera"]
    lenses = config.get("sensorLenses") or {}
    side = max(c["width"], c["height"])
    observations = [s.split() for s in (folder / "gcp_list.txt").read_text().splitlines()[1:] if s.strip()]
    errors = {}
    robust = {}
    accepted = []
    with (folder / "latlon-easting_northing.csv").open(encoding="utf-8-sig") as f:
        for row in csv.DictReader(f, delimiter=";"):
            a, b = np.zeros((3, 3)), np.zeros(3)
            used = set()
            rays = []
            for _, _, _, u, v, name, marker in observations:
                if marker != row["Name"] or name not in cameras or name in used:
                    continue
                used.add(name)
                pose = cameras[name]
                lens = lenses.get(str(pose["index"])) or config.get("lens") or {}
                with Image.open(photos / name) as im:
                    x0 = (float(u) / im.width - .5) * c["width"] / side
                    y0 = (float(v) / im.height - .5) * c["height"] / side
                x, y = x0, y0
                if lens:
                    for _ in range(8):
                        r = x*x + y*y
                        d = r * (lens["k1"] + r*lens["k2"])
                        x, y = (
                            x0 - x*d - 2*lens["p1"]*x*y - lens["p2"]*(r+2*x*x) - lens["skew"]*y,
                            y0 - y*d - lens["p1"]*(r+2*y*y) - 2*lens["p2"]*x*y,
                        )
                ray = np.array(pose["rotation"]).reshape(3, 3).T @ [
                    x*side + c["width"]/2 - c["cx"], y*side + c["height"]/2 - c["cy"], c["focal"]]
                projection = np.eye(3) - np.outer(ray, ray) / np.dot(ray, ray)
                rays.append((np.asarray(pose["center"]), ray / np.linalg.norm(ray)))
                a += projection
                b += projection @ pose["center"]
            if len(used) < 2 or np.linalg.cond(a) > 1e8:
                raise ValueError("Insufficient independent rays at " + row["Name"])
            truth = [float(row[k]) for k in ("Easting", "Northing", "Elevation")]
            base = np.linalg.solve(a, b)
            errors[row["Name"]] = ((base - truth)*100).tolist()
            # Keep the original metric intact alongside the alternate estimate.
            sample = rays[::max(1, (len(rays)+63)//64)]
            pairs, seen = [], set()
            for i, (o, d) in enumerate(sample):
                for j, (q, e) in enumerate(sample[:i]):
                    cosine = d @ e
                    det = 1 - cosine*cosine
                    if det < np.sin(np.pi/30)**2:
                        continue
                    u, v = d @ (q-o), e @ (q-o)
                    t, h = (u-cosine*v)/det, (cosine*u-v)/det
                    if t > 0 and h > 0:
                        pairs.append((o+q+t*d+h*e)/2)
                        seen.update([i, j])
            def residual(x):
                values = []
                for o, d in sample:
                    depth = (x-o) @ d
                    values.append(np.linalg.norm(x-o-d*depth)/depth if depth > 0 else np.inf)
                return sorted(values)[len(values)//2]
            estimate = base
            if len(pairs) >= 4 and len(seen) >= max(4, len(sample)*.6):
                candidate = np.median(pairs, axis=0)
                err = residual(candidate)
                if np.isfinite(err) and err <= 1.3*residual(base)+1e-10:
                    estimate = candidate
                    accepted.append(row["Name"])
            robust[row["Name"]] = ((estimate-truth)*100).tolist()
    if len(errors) != 5:
        raise ValueError("Expected all five checkpoints")
    e = np.array(list(errors.values()))
    m = np.array(list(robust.values()))
    alt = dict(errors_cm=robust, selected=accepted,
               horizontal_cm=np.sqrt(np.mean(np.sum(m[:, :2]**2, axis=1))),
               vertical_cm=np.sqrt(np.mean(m[:, 2]**2)))
    return dict(pair_median=alt, errors_cm=errors, horizontal_cm=np.sqrt(np.mean(np.sum(e[:, :2]**2, axis=1))),
                vertical_cm=np.sqrt(np.mean(e[:, 2]**2)))


def compare(path, args):
    # Resample categorical source IDs only. Never resample an ortho to make it match.
    with rasterio.open(path) as src, rasterio.open(args.labels) as labels:
        if src.crs != labels.crs:
            raise ValueError("Re-export all products in the same CRS")
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "reference.tif"
            grid = dict(crs=src.crs, width=src.width, height=src.height, transform=src.transform)
            with WarpedVRT(labels, **grid, resampling=Resampling.nearest) as vrt, rasterio.open(
                target, "w", driver="GTiff", **grid, count=1, dtype=labels.dtypes[0],
                tiled=True, compress="deflate") as dst:
                for _, win in dst.block_windows(1):
                    dst.write(vrt.read(1, window=win), 1, window=win)
            return measure(path, args.photos, labels=target, like=args.previous)


def coverage(reference, candidate):
    """Compare orthos over the reference extent, including uncovered candidate edges."""
    with rasterio.open(reference) as ref, rasterio.open(candidate) as src:
        if not ref.crs or ref.crs != src.crs or min(ref.count, src.count) != 4 or max(ref.count, src.count) != 4:
            raise ValueError("Two RGBA orthos in the same CRS required")
        total = ref.width * ref.height
        retained = lost = gained = 0
        with WarpedVRT(src, crs=ref.crs, transform=ref.transform, width=ref.width, height=ref.height,
                       resampling=Resampling.nearest, src_alpha=4) as vrt:
            for _, window in ref.block_windows(4):
                old = ref.read(4, window=window) > 0
                new = vrt.read(4, window=window) > 0
                retained += np.count_nonzero(old & new)
                gained += np.count_nonzero(new & ~old)
                lost += np.count_nonzero(old & ~new)
        native = sum(np.count_nonzero(src.read(4, window=w)) for _, w in src.block_windows(4))
        return dict(previous=(retained+lost)/total, current=(retained+gained)/total,
                    gained=gained/total, lost=lost/total, native=native/(src.width*src.height))



def targets(path, folder):
    """Diagnostic only. Find printed checkerboards on the final Helenenschacht raster.

    Highest NCC in a 2 m radius window per axis, plus a spatially separate runner-up.
    Does not fit alignment. Inspect weak or ambiguous matches before interpreting RMSE.
    """
    import cv2
    with rasterio.open(path) as src, (folder / "latlon-easting_northing.csv").open(encoding="utf-8-sig") as f:
        step = src.res[0]
        if src.crs != rasterio.crs.CRS.from_epsg(32633) or not .002 <= step <= .04 or not np.isclose(step, src.res[1]):
            raise ValueError("Expected square UTM 33N pixels at 0.2 to 4 cm")
        n, k = int(2 / step), round(.23 / step)
        a, b = np.mgrid[-k:k+1, -k:k+1] * step
        templates = []
        for angle in np.deg2rad(np.arange(0, 90, 5)):
            x = a*np.cos(angle) + b*np.sin(angle)
            y = b*np.cos(angle) - a*np.sin(angle)
            for r in (.155, .18, .205):
                templates.append(np.where(np.maximum(abs(x), abs(y)) < r, np.where(x*y > 0, 1, .46), 0).astype('f'))
        hits, offsets = {}, []
        for row in csv.DictReader(f, delimiter=";"):
            x, y = float(row["Easting"]), float(row["Northing"])
            i, j = src.index(x, y)
            window = rasterio.windows.Window(j-n, i-n, 2*n, 2*n)
            if not src.dataset_mask(window=window, boundless=True).all():
                raise ValueError("Incomplete search area for marker " + row["Name"])
            patch = src.read([1, 3], window=window).mean(axis=0).astype('f')
            heat = np.maximum.reduce([cv2.matchTemplate(patch, t, cv2.TM_CCOEFF_NORMED) for t in templates])
            pair = []
            for rank in range(2):
                _, score, _, (u, w) = cv2.minMaxLoc(heat)
                xx, yy = src.xy(i-n+k+w, j-n+k+u)
                delta = [(xx-x)*100, (yy-y)*100]
                if rank == 0:
                    offsets.append(delta)
                pair.append(dict(ncc=score, offset_cm=delta))
                cv2.circle(heat, (u, w), 2*k, 0, -1)
            hits[row["Name"]] = pair
        if len(hits) != 5:
            raise ValueError("Expected five checkerboards")
        return dict(matches=hits, apparent_xy_cm=np.sqrt(np.mean(np.sum(np.square(offsets), axis=1))))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("photos", "previous", "labels"):
        parser.add_argument(key, type=Path)
    for key in ("flycam", "metashape", "odm", "report", "checkpoints", "reference"):
        parser.add_argument("--" + key, type=Path, required=key == "flycam")
    parser.add_argument("--targets", action="store_true", help="Inspect printed targets on the exported Helenenschacht ortho")
    args = parser.parse_args()
    if args.targets and not args.checkpoints:
        parser.error("--targets requires --checkpoints and --report")
    if bool(args.report) != bool(args.checkpoints):
        parser.error("Provide both --report and --checkpoints")
    runs = {"previous": json.loads(args.previous.read_text())}
    for key in ("flycam", "metashape", "odm"):
        if path := getattr(args, key):
            runs[key] = compare(path, args)
    windows = {k: {(w["photo"], w["x"], w["y"]): w for w in v["windows"] if "sharpness" in w}
               for k, v in runs.items()}
    common = set.intersection(*(set(m) for m in windows.values()))
    if not common:
        parser.error("No shared measurable windows")
    out = {}
    for k, m in windows.items():
        measured = [m[i] for i in sorted(common)]
        out[k] = {**summarize(measured), "gsd_m": runs[k]["gsd"], "available": len(m),
                  "median_ncc": float(np.median([w["ncc"] for w in measured]))}
    if args.reference:
        out["flycam"]["coverage"] = coverage(args.reference, args.flycam)
    if args.report:
        out["flycam"]["checks"] = checkpoints(json.loads(args.report.read_text()), args.checkpoints, args.photos)
    if args.targets:
        out["flycam"]["targets"] = targets(args.flycam, args.checkpoints)
    print(json.dumps(out, allow_nan=False, indent=2))


if __name__ == "__main__":
    main()
