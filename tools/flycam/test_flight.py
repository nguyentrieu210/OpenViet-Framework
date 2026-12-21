import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import numpy as np
import rasterio
from PIL import Image
from fixture import make
from profiles import settings, space
from flight import cache_lock, run, inspect
from alignment import locate
from products import dense


class WorkerLock(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.cache = Path(directory.name) / "cache"
        self.root = Path(directory.name) / "project"
        self.root.mkdir()
        project = dict(
            id="fa74aa19-5de9-4ff1-ac8c-f2a8aeab3092",
            version=1,
            photos=[],
            ref=dict(focal=0),
            profile=dict(mode="low", stage="align", pairs="all", outputs=[]),
        )
        (self.root / "project.json").write_text(json.dumps(project))
        self.assert_can_start()
        self.marker = next(self.cache.iterdir()) / "running"

    def assert_can_start(self):
        # Stop at the first disk check, after acquiring the per-cache lock.
        with patch("flight.space", side_effect=InterruptedError("probe")):
            with self.assertRaisesRegex(InterruptedError, "probe"):
                run(self.root, cache_dir=self.cache)

    def test_interrupted_legacy_pid(self):
        for data in (None, b"", b"invalid", b"\xff", b"9" * 100):
            with self.subTest(data=data):
                self.marker.mkdir(exist_ok=True)
                if data is not None:
                    owner = self.marker / "pid"
                    owner.write_bytes(data)
                    os.utime(owner, (1_700_000_000, 1_700_000_000))
                self.assert_can_start()
                self.assertFalse(self.marker.exists())

    def test_live_worker_exclusion_and_abrupt_exit(self):
        # A separate interpreter attempts to use this same cache mid-run.
        probe = """
import os, sys
from pathlib import Path
from flight import cache_lock
try:
    with cache_lock(Path(sys.argv[1])):
        os._exit(23)
except ValueError as error:
    if "đang được xử lý" not in str(error):
        raise
    sys.exit(24)
"""

        def child(work):
            return subprocess.run(
                [sys.executable, "-c", probe, str(work)],
                cwd=Path(__file__).parent,
                timeout=30,
            ).returncode

        work = self.marker.parent
        with cache_lock(work):
            self.assertEqual(child(work), 24)
            with self.assertRaises(OSError):
                (self.marker / "pid").write_text(str(os.getpid()))
            self.assertTrue(self.marker.is_file())
            with cache_lock(self.root):
                self.assertTrue((self.root / "running").is_file())
        self.assertEqual(child(work), 23)
        self.assertTrue(self.marker.is_file())
        self.assert_can_start()
        self.assertFalse(self.marker.exists())

    def test_legacy_pid_write_in_progress(self):
        self.marker.mkdir()
        owner = self.marker / "pid"
        owner.touch()
        with patch("flight.time.time", return_value=owner.stat().st_mtime):
            with self.assertRaisesRegex(ValueError, "đang được xử lý"):
                run(self.root, cache_dir=self.cache)
        self.assertTrue(owner.exists())

    def test_dead_legacy_owner(self):
        self.marker.mkdir()
        (self.marker / "pid").write_text("12345")
        with patch("psutil.pid_exists", return_value=False) as alive:
            self.assert_can_start()
            alive.assert_called_once_with(12345)
        self.assertFalse(self.marker.exists())

    def test_live_legacy_owner(self):
        self.marker.mkdir()
        owner = self.marker / "pid"
        owner.write_text(str(os.getpid()))
        with self.assertRaisesRegex(ValueError, "đang được xử lý"):
            run(self.root, cache_dir=self.cache)
        self.assertEqual(owner.read_text(), str(os.getpid()))


class DepthCache(unittest.TestCase):
    def test_bounded_stereo_search(self):
        from products import fits_stereo_window

        self.assertFalse(fits_stereo_window(800, 556, 304))
        self.assertFalse(fits_stereo_window(800, -859, 304))
        self.assertFalse(fits_stereo_window(800, -795, 128))
        self.assertTrue(fits_stereo_window(800, 56, 304))
        self.assertTrue(fits_stereo_window(800, -359, 304))
        self.assertTrue(fits_stereo_window(600, -96, 192))

    def test_repair_only_damaged_pairs(self):
        views = [{"i": i, "c": [i, 0, 0], "r": np.eye(3)} for i in range(3)]
        result = (np.ones((2, 3), "f4"), np.zeros((2, 3), dtype=np.uint8), np.eye(3))
        with (
            tempfile.TemporaryDirectory() as directory,
            patch("products.stereo", return_value=result) as stereo,
        ):
            work = Path(directory)
            np.save(work / "sparse.npy", np.ones((3, 3)))

            def build():
                return dense(views, work, lambda *_: None)

            paths = build()
            self.assertEqual(len(paths), 3)
            for target, data in [
                (paths[0].with_suffix(".sha256"), bytes([255, 0])),
                (paths[1].with_suffix(".sha256"), b"partial"),
                (paths[2], b"interrupted"),
            ]:
                with self.subTest(target=target.name):
                    stereo.reset_mock()
                    target.write_bytes(data)
                    self.assertEqual(build(), paths)
                    stereo.assert_called_once()
                    pair = stereo.call_args.args[:2]
                    self.assertEqual(target.name.split(".")[0], "-".join(str(v["i"]) for v in pair))
                    stereo.reset_mock()
                    self.assertEqual(build(), paths)
                    stereo.assert_not_called()


class Workflow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.base = Path(cls.temp.name)
        cls.root = cls.base / "survey.ovfly"
        cls.p = make(cls.root)
        cls.cache = cls.base / "cache"
        with patch("accelerator.probe", return_value={}):
            cls.result = run(cls.root, cache_dir=cls.cache)
        cls.r = json.loads((cls.result / "report.json").read_text(encoding="utf8"))

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    @patch("accelerator.probe", return_value={})
    def test_cached_align_disk_budget(self, probe):
        def large(root, sources):
            p, _, sha = inspect(root, sources)
            return p, 2**31, sha

        with (
            patch("flight.inspect", side_effect=large),
            patch("profiles.shutil.disk_usage") as disk,
        ):
            disk.return_value.free = 256 * 2**20
            out = run(self.root, cache_dir=self.cache, phase="align")
            self.assertTrue(json.loads((out / "report.json").read_text())["resumed"])
            for phase, cache in (("align", self.base / "empty"), ("auto", self.cache)):
                with self.assertRaisesRegex(ValueError, "Thiếu dung lượng"):
                    run(self.root, cache_dir=cache, phase=phase)
            disk.return_value.free = 5
            with self.assertRaisesRegex(ValueError, "Thiếu dung lượng"):
                run(self.root, cache_dir=self.cache, phase="align")

    @patch("accelerator.probe", return_value={"cuda": "GPU test"})
    def test_gpu_fault_has_clean_cpu_fallback(self, probe):
        partial = []

        from accelerator import AccelerationError
        def fail(images, gpu, progress):
            partial.append(images / "partial")
            partial[-1].write_bytes(b"partial")
            raise AccelerationError()

        with patch("alignment.reconstruct", side_effect=fail):
            out = run(self.root, cache_dir=self.cache, phase="align")
        result = json.loads((out / "report.json").read_text())
        self.assertEqual(len(partial), 1)
        self.assertFalse(partial[0].exists())
        self.assertTrue(result["resumed"])
        self.assertEqual(result["config"]["acceleration"]["backend"], "cpu")
        self.assertIn("thất bại", result["config"]["acceleration"]["reason"])
        self.assertTrue(result["fit"]["passed"])

    def test_success(self):
        r = self.r
        self.assertTrue(r["fit"]["passed"])
        self.assertGreaterEqual(r["registered"] / r["total"], 0.8)
        self.assertGreater(r["ties"], 100)
        self.assertLess(r["error"], 2)
        self.assertGreater(r["dense"], 1000)
        self.assertLess(max(r["fit"]["xy"], r["fit"]["z"]), 0.5)
        self.assertEqual([q["id"] for q in r["fit"]["residuals"]], ["M5", "M6"])
        self.assertGreater(r["coverage"], 0.5)
        self.assertGreater(r["faces"], 0)
        with (self.result / "cloud.ply").open("rb") as f:
            header = []
            while True:
                row = f.readline()
                self.assertTrue(row)
                if row == b"end_header\n":
                    break
                header.append(row.decode().strip())
            self.assertIn(f"element vertex {r['dense']}", header)
            self.assertEqual(
                (self.result / "cloud.ply").stat().st_size - f.tell(), 27 * r["dense"]
            )
            v = np.fromfile(f, dtype=[("xyz", "<f8", 3), ("rgb", "u1", 3)], count=512)
            self.assertTrue(np.isfinite(v["xyz"]).all())
            self.assertGreater(v["rgb"].std(), 1)
        nv = nt = nf = 0
        with (self.result / "model.obj").open() as f:
            for line in f:
                if line.startswith("v "):
                    nv += 1
                if line.startswith("vt "):
                    nt += 1
                if line.startswith("f "):
                    nf += 1
                    for pair in line.split()[1:]:
                        a, b = map(int, pair.split("/"))
                        self.assertTrue(0 < a <= nv and 0 < b <= nt)
        self.assertEqual(nf, r["faces"])
        grid = r["grid"]
        with Image.open(self.result / "texture.png") as image:
            image.verify()
        for name in ["ortho", "dsm", "dtm"]:
            with rasterio.open(self.result / (name + ".tif")) as ds:
                self.assertEqual(ds.crs.to_epsg(), 32648)
                self.assertEqual([ds.width, ds.height], [grid["width"], grid["height"]])
                self.assertLess(ds.transform.e, 0)
                self.assertAlmostEqual(ds.transform.c, grid["left"])
                self.assertTrue(ds.bounds.left < 500000 < ds.bounds.right)
                self.assertTrue(ds.bounds.bottom < 1200000 < ds.bounds.top)
                self.assertEqual(ds.tags(ns="IMAGE_STRUCTURE").get("LAYOUT"), "COG")
                self.assertTrue(ds.overviews(1))
                if name == "ortho":
                    self.assertEqual(ds.count, 4)
                    self.assertGreater(ds.read(4).std(), 0)
                else:
                    self.assertEqual(ds.nodata, -9999)
                    z = ds.read(1)
                    self.assertTrue(np.isfinite(z).all())
                    valid = z != -9999
                    self.assertTrue(valid.any() and not valid.all())
                    self.assertLess(abs(float(np.median(z[valid])) - 50), 1)
                    before, after = r[name + "Coverage"]
                    self.assertLessEqual(before, after)
                    self.assertAlmostEqual(after, valid.sum() / z.size)

    def test_independent_check_and_resume(self):
        p = copy.deepcopy(self.p)
        p["marks"][-1]["xyz"][0] += 5
        f = self.root / "project.json"
        original = f.read_bytes()
        try:
            f.write_text(json.dumps(p))
            result = run(self.root, cache_dir=self.cache)
            r = json.loads((result / "report.json").read_text(encoding="utf8"))
            self.assertTrue(r["resumed"])
            self.assertEqual(r["fit"]["offset"], self.r["fit"]["offset"])
            self.assertEqual(r["fit"]["rotation"], self.r["fit"]["rotation"])
            self.assertGreater(r["fit"]["xy"], 3)
            self.assertEqual(r["status"], "rejected")
            self.assertEqual(r["files"], {})
            self.assertFalse((result / "ortho.tif").exists())
        finally:
            f.write_bytes(original)

    def test_modes(self):
        modes = [
            settings(dict(self.p["profile"], mode=mode))
            for mode in ["low", "balanced", "high"]
        ]
        self.assertEqual([m["side"] for m in modes], [960, 1800, 3200])
        q = settings(
            dict(self.p["profile"], mode="custom", ram=1, side=840, threads=1, tile=160)
        )
        self.assertEqual((q["side"], q["threads"], q["tile"]), (840, 1, 160))
        with patch("profiles.shutil.disk_usage") as usage:
            usage.return_value.free = 5
            with self.assertRaisesRegex(ValueError, "dung lượng"):
                space(self.base, 100)

    def test_sequence_and_relative(self):
        root = self.base / "sequence"
        p = make(root)
        p["profile"].update(stage="align", pairs="sequence")
        p["ref"]["mode"] = "relative"
        (root / "project.json").write_text(json.dumps(p))
        result = run(root, cache_dir=self.cache)
        r = json.loads((result / "report.json").read_text(encoding="utf8"))
        self.assertIsNone(r["fit"]["epsg"])
        self.assertFalse(r["files"])
        self.assertEqual(r["registered"], 8)

    def test_gps_and_bad_network(self):
        views = [
            dict(c=[0, 0, 10], r=np.eye(3).tolist(), w=100, h=100, k=[50, 50, 50, 50])
        ]
        views = [
            dict(views[0], i=i, c=[x, y, 10])
            for i, (x, y) in enumerate([(0, 0), (10, 0), (0, 10), (10, 10)])
        ]
        project = dict(
            ref=dict(mode="gps"),
            photos=[
                dict(
                    position=dict(
                        longitude=105 + v["c"][0] / 110000,
                        latitude=10 + v["c"][1] / 110000,
                        altitude=90,
                    )
                )
                for v in views
            ],
        )
        fit = locate(project, views, self.base)
        self.assertEqual(fit["epsg"], 32648)
        self.assertLess(fit["fitXY"], 0.2)
        project["photos"][1].clear()
        project["photos"][2].clear()
        with self.assertRaises(ValueError):
            locate(project, views, self.base)

    def test_blank_and_corrupt(self):
        root = self.base / "blank"
        make(root, True)
        with self.assertRaisesRegex(ValueError, "Không ghép được ảnh|điểm"):
            run(root, cache_dir=self.cache)
        (root / "images/0.jpg").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "thay đổi"):
            inspect(root)


class InputReview(unittest.TestCase):
    def test_distinct_readable_before_matching(self):
        from alignment import align

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            p = make(root)
            p["photos"] = p["photos"][:4]
            p["photos"][2] = p["photos"][1]
            (root / "images/3.jpg").write_bytes(b"corrupt")
            with self.assertRaisesRegex(
                ValueError, "2/4.*1 trùng.*1 không đọc được.*thêm 1"
            ):
                align(p, root, root, settings(p["profile"]), lambda *_: None)

    def test_multi_picture_and_exif_fallback(self):
        from alignment import camera_image

        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "ảnh.JPG"
            frame = Image.new("RGB", (32, 16), "red")
            frame.save(f, format="MPO", save_all=True, append_images=[frame.copy()])
            with Image.open(f) as sample:
                self.assertEqual(sample.format, "MPO")
            self.assertEqual(camera_image(f).size, frame.size)
            frame.save(f, "JPEG")
            with patch(
                "alignment.ImageOps.exif_transpose", side_effect=ValueError("EXIF")
            ):
                self.assertGreater(camera_image(f).getpixel((1, 1))[0], 240)

    def test_linked_sources_are_out_of_band(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f = root / "ảnh ngoài.jpg"
            f.write_bytes(b"sample")
            from flight import digest

            p = dict(
                id="fa74aa19-5de9-4ff1-ac8c-f2a8aeab3092",
                version=2,
                photos=[dict(sha256=digest(f), path=str(f))],
            )
            (root / "project.json").write_text(json.dumps(p))
            with self.assertRaises(ValueError):
                inspect(root)
            self.assertEqual(inspect(root, [str(f)])[1], 6)
            f.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "thay đổi"):
                inspect(root, [str(f)])
