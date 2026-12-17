"""Flycam desktop stage benchmark (SPEC 116). Synthetic data only.

  python bench_flight.py make DIR [--count 54] [--width 4000] [--gps]
  python bench_flight.py run DIR [--mode balanced] [--pairs sequence] [--profile out.prof] [--out run.json]
  python bench_flight.py table RUN.json...   (median of runs; bench.sh is the runner)

`make` scales fixture.make to WIDTHx(3/4 WIDTH) JPEGs with sensor noise and keeps the
GCP marks, so the full chain (align, depth, DSM/DTM, ortho, mesh) runs. `run` uses a
fresh cache, records wall, CPU (self + children) and peak RSS per progress stage, then
deletes the cache and the .ovresult folder. Set FLYCAM_KERNEL to the Rust kernel and
FLYCAM_SRC to another tools/flycam folder (for example main) to time that code instead.
`make --gps` stores WGS84 photo positions from the route so GPS pairing runs.
"""

import argparse, cProfile, hashlib, json, os, pstats, shutil, statistics, sys, tempfile, threading, time
from pathlib import Path
import cv2
import numpy as np
import psutil

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, os.environ.get("FLYCAM_SRC") or sys.path[0])
import flight  # noqa: E402
from fixture import make as fixture  # noqa: E402

STAGES = [
    ("Xác minh", "verify"), ("Đọc ảnh", "decode"), ("Tìm đặc trưng", "extract"),
    ("Ghép cặp", "match"), ("Căn ảnh", "mapping+undistort"), ("Tiếp tục", "resume"),
    ("Định vị", "georef"), ("Chiều sâu", "stereo"), ("Lập chỉ mục", "binning"),
    ("Bề mặt", "tiles"), ("Kiểm tra toàn vẹn", "finalize"),
]


def make(root, count, width, gps=False):
    root = Path(root)
    cols = 9
    route = [
        ((i % cols if (i // cols) % 2 == 0 else cols - 1 - i % cols) * 4 - 16, (i // cols) * 4 - 14)
        for i in range(count)
    ]
    p = fixture(root, route=route)
    (root / "route.json").write_text(json.dumps([[x, y, 40 + (i % 3) * 1.3] for i, (x, y) in enumerate(route)]))
    k = width / 800
    rng = np.random.default_rng(300)
    total = 0
    for i, photo in enumerate(p["photos"]):
        x = cv2.resize(cv2.imread(str(root / "images" / f"{i}.jpg")), (width, width * 3 // 4), interpolation=cv2.INTER_CUBIC)
        img = np.clip(x + rng.integers(-11, 12, x.shape, dtype=np.int16), 0, 255).astype("u1")
        data = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes()
        total += len(data)
        (root / "images" / f"{i}.jpg").write_bytes(data)
        photo["sha256"] = hashlib.sha256(data).hexdigest()
    for mark in p["marks"]:
        mark["observations"] = [[i, u * k, v * k] for i, u, v in mark["observations"]]
    p["ref"]["focal"] = 720 * k
    if gps:
        from rasterio.warp import transform
        # The fixture scene sits at UTM 48N 500000 E, 1200000 N; cameras fly 40 m over 50 m ground.
        lon, lat = transform(32648, 4326, [500000 + x for x, _ in route], [1200000 + y for _, y in route])
        for i, photo in enumerate(p["photos"]):
            photo["position"] = dict(longitude=lon[i], latitude=lat[i], altitude=90 + (i % 3) * 1.3)
    (root / "project.json").write_text(json.dumps(p), encoding="utf8")
    print(json.dumps(dict(images=count, bytes=total, width=width)))


class Meter:
    """Per-stage wall, CPU and peak RSS of this process. Kernel subprocess peaks are in
    maxrssChildrenMiB. The sampler thread is off under --profile so it cannot skew cProfile."""

    def __init__(self, sample=True):
        self.proc = psutil.Process()
        self.rows, self.peak, self.label = [], 0, None
        self.stop = False
        if sample:
            threading.Thread(target=self.sample, daemon=True).start()

    def rss(self):
        # Own process only: scanning children walks all of /proc and costs ~15 ms per call.
        return self.proc.memory_info().rss

    def sample(self):
        while not self.stop:
            self.peak = max(self.peak, self.rss())
            time.sleep(0.25)

    def cpu(self):
        t = self.proc.cpu_times()
        return t.user + t.system + t.children_user + t.children_system

    def mark(self, label, percent):
        stage = next((n for p, n in STAGES if label.startswith(p)), label)
        now, cpu = time.monotonic(), self.cpu()
        if self.label != stage:
            if self.label:
                self.close(now, cpu)
            self.label, self.t0, self.c0, self.peak = stage, now, cpu, self.rss()

    def close(self, now=None, cpu=None):
        now, cpu = now or time.monotonic(), cpu if cpu is not None else self.cpu()
        wall = now - self.t0
        self.rows.append(dict(stage=self.label, wall=round(wall, 2), cpu=round(cpu - self.c0, 2),
                              cores=round((cpu - self.c0) / max(wall, 1e-6), 2), peakMiB=round(self.peak / 2**20)))


def keep_tile(dest):
    """Copy the inputs of the first surface tile so the Rust kernel can be timed alone."""
    import products
    real = products.kernel

    def capture(payload, cwd):
        if "grid" in payload and not dest.exists():
            dest.mkdir(parents=True)
            for f in Path(cwd).iterdir():
                if f.is_file() and f.suffix in (".bin", ".rgb"):
                    shutil.copy(f, dest)
            (dest / "payload.json").write_text(json.dumps(payload))
        return real(payload, cwd)

    products.kernel = capture


def run(root, mode, pairs, profile, out, phase, keep=False, outputs="cloud,ortho,dsm,dtm,mesh", custom=None, tile=None):
    root = Path(root).resolve()
    data = json.loads((root / "project.json").read_text(encoding="utf8"))
    data["profile"].update(mode=mode, pairs=pairs, stage="full", outputs=outputs.split(","))
    if custom:
        data["profile"].update(zip(("side", "threads", "ram", "tile"), map(int, custom.split(","))))
    if tile:
        keep_tile(Path(tile))
    (root / "project.json").write_text(json.dumps(data), encoding="utf8")
    load = [round(x, 2) for x in psutil.getloadavg()]
    meter = Meter(sample=not profile)
    flight.progress = meter.mark
    cache = Path(tempfile.mkdtemp(prefix="flycam-bench-", dir=root.parent))
    prof = cProfile.Profile() if profile else None
    start = time.monotonic()
    try:
        if prof:
            prof.enable()
        result = flight.run(root, cache_dir=cache, phase=phase)
        if prof:
            prof.disable()
        meter.close()
        total = time.monotonic() - start
        report = json.loads((result / "report.json").read_text(encoding="utf8"))
        sizes = {f.name: f.stat().st_size for f in result.iterdir()}
        work = next(cache.iterdir())
        cache_bytes = sum(f.stat().st_size for f in work.rglob("*") if f.is_file())
        shutil.rmtree(result)
    finally:
        meter.stop = True
        if not keep:
            shutil.rmtree(cache, ignore_errors=True)
    summary = dict(
        mode=mode, pairs=pairs, total=round(total, 2), stages=meter.rows,
        config={k: report["config"].get(k) for k in ("side", "threads", "memoryMiB", "freeMiB", "tile", "pairing", "focalSource")},
        pairCount=report.get("pairs"), reportStages=report.get("stages"), reportSeconds=report.get("seconds"),
        registered=report["registered"], images=report["total"], ties=report["ties"], error=report["error"],
        dense=report.get("dense"), grid=report.get("grid"), faces=report.get("faces"),
        coverage=report.get("coverage"), status=report["status"], outputBytes=sizes, cacheBytes=cache_bytes,
        maxrssSelfMiB=round(__import__("resource").getrusage(0).ru_maxrss / 1024),
        maxrssChildrenMiB=round(__import__("resource").getrusage(-1).ru_maxrss / 1024),
        cache=str(cache) if keep else None,
        loadStart=load, load=list(map(lambda x: round(x, 2), psutil.getloadavg())),
    )
    if prof:
        prof.dump_stats(profile)
        stats = pstats.Stats(prof)
        rows = sorted(stats.stats.items(), key=lambda kv: -kv[1][2])[:25]
        summary["tottime"] = [[f"{Path(f).name}:{l}:{n}", round(v[2], 2), round(v[3], 2), v[1]] for (f, l, n), v in rows]
    text = json.dumps(summary, ensure_ascii=False, indent=1)
    if out:
        Path(out).write_text(text, encoding="utf8")
    print(text)


def table(files):
    """Median wall, CPU and peak RSS per stage over runs, with the 1-min load of each run."""
    runs = [json.loads(Path(f).read_text(encoding="utf8")) for f in files]
    med = lambda xs: round(statistics.median(xs), 2) if xs else None  # noqa: E731
    print(f"runs {len(runs)}; 1-min load at start {[r.get('loadStart', [None])[0] for r in runs]}, "
          f"at end {[r['load'][0] for r in runs]}; threads {[r['config']['threads'] for r in runs]}; "
          f"free MiB {[r['config'].get('freeMiB') for r in runs]}")
    print(f"total {med([r['total'] for r in runs])} s {[r['total'] for r in runs]}; registered "
          f"{[r['registered'] for r in runs]}/{runs[0]['images']}; error {[round(r['error'], 4) for r in runs]} px; "
          f"ties {[r['ties'] for r in runs]}; pairs {[r.get('pairCount') for r in runs]}")
    print("| stage | wall s | CPU s | cores | peak MiB |\n|---|---|---|---|---|")
    for name in dict.fromkeys(s["stage"] for r in runs for s in r["stages"]):
        rows = [s for r in runs for s in r["stages"] if s["stage"] == name]
        print(f"| {name} | {med([s['wall'] for s in rows])} | {med([s['cpu'] for s in rows])} | "
              f"{med([s['cores'] for s in rows])} | {med([s['peakMiB'] for s in rows])} |")


if __name__ == "__main__":
    if sys.argv[1:2] == ["table"]:
        table(sys.argv[2:])
        sys.exit()
    a = argparse.ArgumentParser()
    a.add_argument("cmd", choices=["make", "run"])
    a.add_argument("root")
    a.add_argument("--count", type=int, default=54)
    a.add_argument("--width", type=int, default=4000)
    a.add_argument("--mode", default="balanced")
    a.add_argument("--pairs", default="sequence")
    a.add_argument("--phase", default="auto")
    a.add_argument("--profile")
    a.add_argument("--out")
    a.add_argument("--keep", action="store_true", help="keep the cache for bench_stages.py")
    a.add_argument("--outputs", default="cloud,ortho,dsm,dtm,mesh")
    a.add_argument("--custom", help="side,threads,ram,tile for --mode custom")
    a.add_argument("--keep-tile", help="copy the first surface tile inputs here")
    a.add_argument("--gps", action="store_true", help="make: store WGS84 photo positions")
    x = a.parse_args()
    if x.cmd == "make":
        make(x.root, x.count, x.width, x.gps)
    else:
        run(x.root, x.mode, x.pairs, x.profile, x.out, x.phase, x.keep, x.outputs, x.custom, x.keep_tile)
