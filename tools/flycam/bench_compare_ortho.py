"""Compare orthos in one projected CRS. Keep source windows and reference seams fixed.

python tools/flycam/bench_compare_ortho.py images previous.json previous-labels.tif \
  --flycam new.tif --metashape agisoft.tif --odm odm.tif \
  --report report.json --checkpoints GCP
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
    lens = config.get("lens") or {}
    side = max(c["width"], c["height"])
    observations = [s.split() for s in (folder / "gcp_list.txt").read_text().splitlines()[1:] if s.strip()]
    errors = {}
    with (folder / "latlon-easting_northing.csv").open(encoding="utf-8-sig") as f:
        for row in csv.DictReader(f, delimiter=";"):
            a, b = np.zeros((3, 3)), np.zeros(3)
            used = set()
            for _, _, _, u, v, name, marker in observations:
                if marker != row["Name"] or name not in cameras or name in used:
                    continue
                used.add(name)
                pose = cameras[name]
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
                a += projection
                b += projection @ pose["center"]
            if len(used) < 2 or np.linalg.cond(a) > 1e8:
                raise ValueError("Insufficient independent rays at " + row["Name"])
            truth = [float(row[k]) for k in ("Easting", "Northing", "Elevation")]
            errors[row["Name"]] = ((np.linalg.solve(a, b) - truth)*100).tolist()
    if len(errors) != 5:
        raise ValueError("Expected all five checkpoints")
    e = np.array(list(errors.values()))
    return dict(errors_cm=errors, horizontal_cm=np.sqrt(np.mean(np.sum(e[:, :2]**2, axis=1))),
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("photos", "previous", "labels"):
        parser.add_argument(key, type=Path)
    for key in ("flycam", "metashape", "odm", "report", "checkpoints"):
        parser.add_argument("--" + key, type=Path, required=key == "flycam")
    args = parser.parse_args()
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
    if args.report:
        out["flycam"]["checks"] = checkpoints(json.loads(args.report.read_text()), args.checkpoints, args.photos)
    print(json.dumps(out, allow_nan=False, indent=2))


if __name__ == "__main__":
    main()
