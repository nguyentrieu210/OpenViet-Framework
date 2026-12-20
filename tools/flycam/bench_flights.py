"""Compare projected orthos per flight. Input is a JSON list of objects:
[{"name":"flight", "previous":"a.tif", "flycam":"b.tif", "metashape":"c.tif"}]
Paths relative to the manifest. Metashape is optional and never synthesized.
The common-area gradient is an image diagnostic, not an accuracy or MTF test.
"""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import ColorInterp, Resampling
from rasterio.vrt import WarpedVRT
from rasterio.windows import Window


def compare(files):
    with ExitStack() as stack:
        src = {k: stack.enter_context(rasterio.open(v)) for k, v in files.items()}
        base = src["previous"]
        if not base.crs or not base.crs.is_projected:
            raise ValueError("Expected a projected reference raster")
        inputs = {}
        for key, ds in src.items():
            if ds.crs != base.crs or ds.count not in (3, 4) or set(ds.dtypes) != {"uint8"}:
                raise ValueError("Export 8-bit RGB or RGBA in a single projected CRS")
            if ds.count == 4 and ds.colorinterp[-1] != ColorInterp.alpha:
                raise ValueError("Expected alpha in band 4")
            if ds.transform == base.transform and ds.shape == base.shape:
                inputs[key] = ds
            else:
                inputs[key] = stack.enter_context(WarpedVRT(
                    ds, crs=base.crs, transform=base.transform, width=base.width, height=base.height,
                    add_alpha=ds.count == 3, resampling=Resampling.bilinear))
        counts = dict.fromkeys(src, 0)
        metrics = {k: [] for k in src}
        common = 0
        for y in range(0, base.height, 512):
            for x in range(0, base.width, 512):
                win = Window(x, y, min(512, base.width-x), min(512, base.height-y))
                valid = np.ones((int(win.height), int(win.width)), bool)
                for key, ds in inputs.items():
                    mask = ds.dataset_mask(window=win) > 0
                    counts[key] += int(mask.sum())
                    valid &= mask
                common += int(valid.sum())
                keep = valid[:-1, :-1] & valid[:-1, 1:] & valid[1:, :-1]
                if keep.sum() < 4096:
                    continue
                for key, ds in inputs.items():
                    rgb = ds.read([1, 2, 3], window=win).astype('f')
                    luma = rgb[0]*.299 + rgb[1]*.587 + rgb[2]*.114
                    a = luma[:-1, :-1]
                    gradient = np.hypot(luma[:-1, 1:]-a, luma[1:, :-1]-a)
                    metrics[key].append(float(np.mean(gradient[keep])))
        if not metrics["previous"]:
            raise ValueError("No shared area large enough to measure")
        total = base.width*base.height
        return dict(common_fraction=common/total, windows=len(metrics["previous"]),
                    outputs={k: dict(mask_fraction=counts[k]/total, gsd=ds.res,
                                     gradient_median=float(np.median(metrics[k]))) for k, ds in src.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    output = {}
    for row in json.loads(args.manifest.read_text(encoding="utf8")):
        if row["name"] in output or not row.get("flycam") or not row.get("previous"):
            parser.error("Each flight needs a unique name, previous, and flycam")
        output[row["name"]] = compare({k: args.manifest.parent / row[k] for k in
                                      ("previous", "flycam", "metashape") if row.get(k)})
    print(json.dumps(output, allow_nan=False, indent=2))


if __name__ == "__main__":
    main()
