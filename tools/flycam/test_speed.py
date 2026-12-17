"""SPEC 116 desktop compute: thread budget, parallel decode, EXIF focal, GPS pairing, report fields."""

import copy
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import cv2
import numpy as np
import pycolmap as pc
from PIL import Image
from fixture import make
from profiles import settings
from alignment import align, camera_image, exif_focal, gps_priors, locate, read_photo
from flight import run

GIB = 2**30


def with_exif(root, p, f35):
    """Insert an APP1 Exif segment with FocalLengthIn35mmFilm, keeping the JPEG pixels."""
    exif = Image.Exif()
    exif.get_ifd(0x8769)[0xA405] = f35
    app1 = exif.tobytes()
    for i, photo in enumerate(p["photos"]):
        f = root / "images" / f"{i}.jpg"
        data = f.read_bytes()
        data = data[:2] + b"\xff\xe1" + (len(app1) + 2).to_bytes(2, "big") + app1 + data[2:]
        f.write_bytes(data)
        photo["sha256"] = hashlib.sha256(data).hexdigest()


def with_gps(p, route):
    """Fixture metres to WGS84 near UTM 48N 500000 E, 1200000 N (about 9e-6 degree per metre)."""
    for photo, (x, y) in zip(p["photos"], route):
        photo["position"] = dict(longitude=105 + x / 109000, latitude=10.85 + y / 110000, altitude=90)


ROUTE = [(-8, -5), (0, -5), (8, -5), (8, 4), (0, 4), (-8, 4), (-5, 0), (5, 0)]


class Threads(unittest.TestCase):
    def pick(self, mode, free_gib, cores=8, **custom):
        options = dict(mode=mode, pairs="sequence", stage="align", outputs=[], **custom)
        with patch("profiles.psutil.virtual_memory") as memory, patch(
            "profiles.os.cpu_count", return_value=cores
        ):
            memory.return_value.available = int(free_gib * GIB)
            return settings(options)

    def test_high_preset_on_16_gb_with_10_free(self):
        cfg = self.pick("high", 10, cores=16)
        self.assertLessEqual(cfg["threads"], 4)
        self.assertEqual(cfg["freeMiB"], 10 * 1024)

    def test_balanced_uses_every_core_when_ram_allows(self):
        self.assertEqual(self.pick("balanced", 9.5)["threads"], 8)
        self.assertEqual(self.pick("balanced", 4)["threads"], 3)
        self.assertEqual(self.pick("low", 2, cores=4)["threads"], 4)

    def test_custom_keeps_the_entered_threads(self):
        cfg = self.pick("custom", 16, side=1800, threads=3, ram=8, tile=768)
        self.assertEqual((cfg["threads"], cfg["memoryMiB"]), (3, 8192))


class Decode(unittest.TestCase):
    def test_draft_matches_full_decode(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make(root)
            f = root / "images" / "0.jpg"
            # Like bench_flight.py make: an upscaled view with sensor noise, here 1600 x 1200 to 720 px.
            img = cv2.resize(cv2.imread(str(f)), (1600, 1200), interpolation=cv2.INTER_CUBIC)
            noise = np.random.default_rng(1).integers(-11, 12, img.shape, dtype=np.int16)
            cv2.imwrite(str(f), np.clip(img + noise, 0, 255).astype("u1"), [cv2.IMWRITE_JPEG_QUALITY, 95])
            full = camera_image(f)
            full.thumbnail((720, 720), Image.Resampling.LANCZOS)
            small, size, f35 = read_photo(f, 720)
            self.assertEqual((size, f35), ((1600, 1200), 0.0))
            self.assertEqual(small.size, (800, 600))  # 1/2 DCT scale
            small.thumbnail((720, 720), Image.Resampling.LANCZOS)
            self.assertEqual(small.size, full.size)
            diff = np.abs(np.asarray(small, np.int16) - np.asarray(full, np.int16))
            self.assertLessEqual(diff.mean(), 2)
            # Sizes not divisible by 8 decode in full so the pixel grid stays exact.
            Image.open(f).crop((0, 0, 1598, 1200)).save(f)
            self.assertEqual(read_photo(f, 720)[0].size, (1598, 1200))

    def test_mixed_sizes_stop_before_matching(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            p = make(root)
            Image.open(root / "images/5.jpg").crop((0, 0, 640, 480)).save(root / "images/5.jpg")
            with self.assertRaisesRegex(ValueError, "khác kích thước"):
                align(p, root, root, settings(p["profile"]), lambda *_: None)

    def test_gps_pairing_needs_distinct_fixes(self):
        stuck = dict(photos=[dict(position=dict(longitude=105.8, latitude=21.0))] * 10)
        self.assertFalse(gps_priors(stuck, None))


class Alignment(unittest.TestCase):
    """One plain alignment and one with EXIF focal, GPS positions and the report fields."""

    # COLMAP results on 8 small photos vary with the thread count; compare at the same count.
    PROFILE = dict(mode="custom", side=960, threads=2, ram=2, tile=480, pairs="sequence")

    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        base = Path(tmp.name)
        plain = make(base / "plain")
        plain["ref"]["focal"] = 0
        plain["profile"].update(cls.PROFILE)
        (base / "plain/work").mkdir()
        cls.plain = align(plain, base / "plain", base / "plain/work", settings(plain["profile"]), lambda *_: None)
        cls.project, cls.work = plain, base / "plain/work"
        root = base / "exif"
        p = make(root)
        p["ref"]["focal"] = 0
        p["profile"].update(cls.PROFILE, stage="align")
        # True focal 720 px on an 800 px wide frame: 720 * 1000 / 43.27 mm = 31.1 mm.
        with_exif(root, p, 31)
        with_gps(p, ROUTE)
        (root / "project.json").write_text(json.dumps(p))
        cls.cache = base / "cache"
        result = run(root, cache_dir=cls.cache)
        cls.report = json.loads((result / "report.json").read_text(encoding="utf8"))

    def test_exif_focal_is_the_initial_camera(self):
        db = next(self.cache.iterdir()) / "aligned" / "matches.db"
        with pc.Database.open(str(db)) as conn:
            f = conn.read_all_cameras()[0].params[0]
        self.assertLess(abs(f - 31 * 1000 / 43.27), 1)
        self.assertLess(abs(exif_focal(31, 800, 600) - 716.4), 0.1)
        self.assertEqual(self.report["config"]["focalSource"], "exif")
        self.assertEqual(self.plain["focalSource"], "estimated")

    def test_exif_and_gps_align_no_worse(self):
        r = self.report
        self.assertEqual(r["config"]["pairing"], "gps")
        self.assertEqual(self.plain["pairing"], "sequence")
        self.assertGreaterEqual(r["registered"], len(self.plain["views"]))
        self.assertLessEqual(r["error"], max(1.1 * self.plain["error"], self.plain["error"] + 0.05))
        self.assertGreater(r["pairs"], 0)

    def test_report_fields(self):
        r = self.report
        self.assertGreaterEqual(r["config"]["threads"], 1)
        self.assertGreater(r["config"]["freeMiB"], 0)
        self.assertEqual(os.environ["OMP_NUM_THREADS"], str(r["config"]["threads"]))
        names = [s["name"] for s in r["stages"]]
        self.assertEqual(names[:4], ["inspect", "decode", "features", "matching"])
        self.assertIn("finalize", names)
        self.assertLessEqual(abs(sum(s["seconds"] for s in r["stages"]) - r["seconds"]), 0.05 * r["seconds"])
        markers = {m["id"]: m for m in r["fit"]["markers"]}
        self.assertEqual(len(markers), 7)
        self.assertEqual({m["role"] for m in markers.values()}, {"control", "check"})
        self.assertTrue(all(m["rays"] >= 2 for m in markers.values()))
        # fit.markers repeats the kernel's triangulation, so check marks equal its residuals.
        for q in r["fit"]["residuals"]:
            m = markers[q["id"]]
            self.assertLess(np.abs(np.array([m["dx"], m["dy"], m["dz"]]) - q["delta_m"]).max(), 0.001)

    def test_bad_click_is_dropped_like_the_kernel(self):
        """One click 40 px off on a check and a control mark: the kernel keeps the other rays."""
        p = copy.deepcopy(self.project)
        seen = {v["i"] for v in self.plain["views"]}
        rays = {}
        for role in ("check", "control"):
            m = max((m for m in p["marks"] if m["role"] == role), key=lambda m: len(m["observations"]))
            next(o for o in m["observations"] if o[0] in seen)[1] += 40
            rays[m["id"]] = sum(o[0] in seen for o in m["observations"]) - 1
        fit = locate(p, self.plain["views"], self.work)
        markers = {m["id"]: m for m in fit["markers"]}
        self.assertTrue(fit["passed"])
        self.assertEqual({i: markers[i]["rays"] for i in rays}, rays)
        clean = {m["id"]: m for m in locate(self.project, self.plain["views"], self.work)["markers"]}
        for i in rays:
            # An intersection over every click moved these marks by 1.4 to 1.9 m.
            self.assertLess(max(abs(markers[i][k] - clean[i][k]) for k in ("dx", "dy", "dz")), 0.01)
        for q in fit["residuals"]:
            m = markers[q["id"]]
            self.assertLess(np.abs(np.array([m["dx"], m["dy"], m["dz"]]) - q["delta_m"]).max(), 0.001)


class GpsResiduals(unittest.TestCase):
    def test_camera_residuals_follow_the_fit(self):
        views = [
            dict(i=i, c=[x, y, 10], r=np.eye(3).tolist(), w=100, h=100, k=[50, 50, 50, 50])
            for i, (x, y) in enumerate([(0, 0), (10, 0), (0, 10), (10, 10)])
        ]
        project = dict(ref=dict(mode="gps"), photos=[{} for _ in views])
        with_gps(project, [v["c"][:2] for v in views])
        project["photos"][3]["position"]["longitude"] += 2 / 109000
        with tempfile.TemporaryDirectory() as tmp:
            fit = locate(project, views, Path(tmp))
        self.assertEqual([c["index"] for c in fit["cameras"]], [0, 1, 2, 3])
        d = np.array([[c["dx"], c["dy"], c["dz"]] for c in fit["cameras"]])
        self.assertAlmostEqual(np.sqrt((d[:, :2] ** 2).sum(1).mean()), fit["fitXY"], delta=0.02)
        self.assertGreater(abs(d[3, 0]), 0.2)


if __name__ == "__main__":
    unittest.main()
