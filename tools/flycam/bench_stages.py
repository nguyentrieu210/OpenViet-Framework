"""Stage micro-benchmarks for the Flycam desktop worker (SPEC 116 audit).

  python bench_stages.py decode PROJECT SIDE [--workers N] [--draft]
  python bench_stages.py stereo MODEL [--workers N] [--threads N]

MODEL is a kept `aligned` cache folder (bench_flight.py run --keep). Every command
prints one JSON line with wall seconds, CPU seconds and peak RSS. FLYCAM_SRC selects
another tools/flycam folder to import, as in bench_flight.py.
"""

import argparse, cProfile, json, os, pstats, resource, shutil, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, os.environ.get("FLYCAM_SRC") or sys.path[0])


def cpu():
    a, b = resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)
    return a.ru_utime + a.ru_stime + b.ru_utime + b.ru_stime


def report(name, t0, c0, **extra):
    wall = time.monotonic() - t0
    print(json.dumps(dict(name=name, wall=round(wall, 2), cpu=round(cpu() - c0, 2),
                          cores=round((cpu() - c0) / wall, 2),
                          peakMiB=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024),
                          load=os.getloadavg()[0], **extra)), flush=True)


def decode(project, side, workers, draft):
    from PIL import Image, ImageOps
    from alignment import camera_image
    try:
        from alignment import read_photo  # SPEC 116: the shipped draft decode
    except ImportError:
        read_photo = None
    files = sorted((Path(project) / "images").glob("*.jpg"), key=lambda f: int(f.stem))
    out = Path(tempfile.mkdtemp(prefix="decode-"))

    def one(f):
        if draft and read_photo:
            img = read_photo(f, side)[0]
        elif draft:
            # Same steps as camera_image, plus JPEG DCT scaling. draft keeps both
            # sides >= the request, so ask for the thumbnail size, not (side, side).
            with Image.open(f) as im:
                k = side / max(im.size)
                im.draft("RGB", (round(im.size[0] * k), round(im.size[1] * k)))
                img = ImageOps.exif_transpose(im).convert("RGB")
        else:
            img = camera_image(f)
        img.thumbnail((side, side), Image.Resampling.LANCZOS)
        img.save(out / f"{int(f.stem):09d}.jpg", quality=97)
        return np.asarray(img)

    t0, c0 = time.monotonic(), cpu()
    with ThreadPoolExecutor(workers) as ex:
        arrays = list(ex.map(one, files))
    report("decode", t0, c0, images=len(files), workers=workers, draft=draft, size=list(arrays[0].shape))
    keep = [np.asarray(arrays[0], np.int16)]
    ref = out.parent / "decode-0.npy"
    if draft and ref.exists():
        diff = np.abs(np.load(ref) - keep[0])
        print(json.dumps(dict(name="decode-diff", meanAbs=round(float(diff.mean()), 3), p99=float(np.percentile(diff, 99)))))
    elif not draft:
        np.save(ref, keep[0])
    shutil.rmtree(out)


def pair_list(views):
    """Same pair choice as products.dense."""
    from scipy.spatial import cKDTree
    centers = np.array([v["c"] for v in views])
    tree = cKDTree(centers)
    pairs = set()
    for i, c in enumerate(centers):
        def rank(j):
            dx, dy, dz = np.abs(np.array(views[i]["r"]) @ (centers[j] - c))
            return np.linalg.norm(centers[j] - c) + min(dx, dy) + 4 * dz
        for j in sorted(tree.query(c, k=min(10, len(views)))[1][1:], key=rank)[:2]:
            pairs.add(tuple(sorted((i, int(j)))))
    return sorted(pairs)


def stereo(model, workers, threads, limit):
    """Time products.stereo + np.savez on the first LIMIT pairs; workers>1 overlaps pairs."""
    import products
    cv2.setNumThreads(threads)
    src = Path(model)
    views = json.loads((src.parent / "model.json").read_text())["model"]["views"]
    sparse = np.load(src / "sparse.npy")[:, :3]
    pairs = pair_list(views)
    todo = pairs[:limit]
    out = Path(tempfile.mkdtemp(prefix="stereo-", dir=src.parent))
    stats = dict(points=0, bytes=0)

    def one(ab):
        a, b = ab
        r = products.stereo(views[a], views[b], src, sparse)
        if r is None:
            return 0, 0
        f = out / f"{a}-{b}.npz"
        np.savez(f, xyz=r[0], rgb=r[1])
        n, size = len(r[0]), f.stat().st_size
        f.unlink()
        return n, size

    prof = cProfile.Profile() if workers == 1 else None
    t0, c0 = time.monotonic(), cpu()
    if prof:
        prof.enable()
    with ThreadPoolExecutor(workers) as ex:
        for n, size in ex.map(one, todo):
            stats["points"] += n
            stats["bytes"] += size
    if prof:
        prof.disable()
    rows = sorted(pstats.Stats(prof).stats.items(), key=lambda kv: -kv[1][2])[:14] if prof else []
    report("stereo", t0, c0, workers=workers, threads=threads, pairs=len(todo), allPairs=len(pairs),
           side=[views[0]["w"], views[0]["h"]], **stats,
           top=[[f"{Path(f).name}:{l}:{n}", round(v[2], 2), v[1]] for (f, l, n), v in rows])
    out.rmdir()


def small(model):
    """Per-call costs of products.py inner loops on real cache data (balanced model)."""
    src = Path(model)
    png = sorted(src.glob("*.png"), key=lambda f: int(f.stem))
    tmp = Path(tempfile.mkdtemp(prefix="small-", dir=src.parent))
    res = {}

    def timed(key, fn, n=3):
        ts = []
        for _ in range(n):
            t = time.perf_counter()
            out = fn()
            ts.append(time.perf_counter() - t)
        res[key] = round(sorted(ts)[len(ts) // 2], 4)
        return out

    img = cv2.imread(str(png[0]))
    # products.py:341-344 stages each selected camera per tile (<=16) as raw RGB.
    timed("stage16_imread_tofile", lambda: [cv2.imread(str(p))[:, :, ::-1].copy().tofile(tmp / f"{j}.rgb") for j, p in enumerate(png[:16])])
    res["stage16_MiB"] = round(16 * img.nbytes / 2**20)
    timed("imread_png", lambda: cv2.imread(str(png[0])))
    for level in (1, 3):
        timed(f"imwrite_png_c{level}", lambda: cv2.imwrite(str(tmp / "a.png"), img, [cv2.IMWRITE_PNG_COMPRESSION, level]))
        res[f"png_c{level}_MiB"] = round((tmp / "a.png").stat().st_size / 2**20, 1)
    timed("imwrite_png_default", lambda: cv2.imwrite(str(tmp / "a.png"), img))
    timed("tofile_raw", lambda: img.tofile(tmp / "a.raw"))
    # products.py:300-312 DEM max/min per cell; 2M points into a 768 x 768 tile.
    rng = np.random.default_rng(1)
    n, side = 2_000_000, 768
    y, x = rng.integers(0, side, n), rng.integers(0, side, n)
    z = rng.random(n)
    def at():
        up = np.full((side, side), -np.inf, "f")
        np.maximum.at(up, (y, x), z)
        return up
    def sort():
        flat = y * side + x
        o = np.lexsort((z, flat))
        last = np.r_[flat[o][1:] != flat[o][:-1], True]
        up = np.full(side * side, -np.inf, "f")
        up[flat[o][last]] = z[o][last]
        return up.reshape(side, side)
    a, b = timed("dem_ufunc_at_2M", at), timed("dem_lexsort_2M", sort)
    assert np.array_equal(a, b)
    from scipy.ndimage import median_filter
    timed("median3_768", lambda: median_filter(a, 3))
    # products.py:373-383 OBJ text for one 768 x 768 tile.
    v = rng.random((side * side, 5))
    tris = rng.integers(1, side * side, (2 * side * side, 3))
    import io
    def savetxt():
        f = io.StringIO()
        np.savetxt(f, v[:, :3], fmt="v %.5f %.5f %.5f")
        np.savetxt(f, v[:, 3:], fmt="vt %.8f %.8f")
        np.savetxt(f, np.repeat(tris, 2, axis=1), fmt="f %d/%d %d/%d %d/%d")
    timed("obj_savetxt_768tile", savetxt, n=1)
    shutil.rmtree(tmp)
    print(json.dumps(dict(name="small", load=os.getloadavg()[0], **res)), flush=True)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("cmd")
    a.add_argument("args", nargs="*")
    a.add_argument("--workers", type=int, default=1)
    a.add_argument("--threads", type=int, default=4)
    a.add_argument("--draft", action="store_true")
    a.add_argument("--limit", type=int, default=16)
    x = a.parse_args()
    if x.cmd == "decode":
        decode(x.args[0], int(x.args[1]), x.workers, x.draft)
    elif x.cmd == "stereo":
        stereo(x.args[0], x.workers, x.threads, x.limit)
    elif x.cmd == "small":
        small(x.args[0])
