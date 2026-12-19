"""SPEC 118 FR-1186: the ortho quality metrics move the right way on synthetic images."""

import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
import rasterio
from PIL import Image, TiffImagePlugin
from rasterio.transform import from_origin
from rasterio.warp import transform as project

import ortho_quality as oq

CRS, LEFT, TOP = "EPSG:32633", 610800.0, 5277800.0


def scene(size=3000):
    """1 cm ground: colour field and discs for features, a 6 m flat road with dashes at 12-18 m."""
    rng = np.random.default_rng(7)
    g = cv2.resize(rng.uniform(60, 200, (8, 8, 3)).astype(np.float32), (size, size), interpolation=cv2.INTER_CUBIC)
    for _ in range(2500):
        x, y, r = rng.integers(0, size, 2).tolist() + [int(rng.integers(4, 30))]
        cv2.circle(g, (x, y), r, rng.uniform(20, 235, 3).tolist(), -1)
    g += rng.normal(0, 3, g.shape)
    g[1200:1800] = 150 + rng.normal(0, 1.5, (600, size, 3))
    for x in range(0, size, 300):
        g[1490:1510, x : x + 100] = 235
    return g.clip(0, 255).astype(np.uint8)


def geotiff(path, rgb, alpha=None, crs=CRS, gsd=0.02, origin=(LEFT, TOP), transform=None):
    opaque = np.iinfo(rgb.dtype).max if rgb.dtype.kind in "iu" else 1
    alpha = np.full(rgb.shape[:2], opaque, rgb.dtype) if alpha is None else alpha
    with rasterio.open(
        path, "w", driver="GTiff", width=rgb.shape[1], height=rgb.shape[0], count=4, dtype=rgb.dtype.name,
        crs=crs, transform=transform or from_origin(*origin, gsd, gsd), photometric="RGB", alpha="YES",
    ) as f:
        f.write(np.dstack([rgb, alpha]).transpose(2, 0, 1))


def dms(v):
    r = TiffImagePlugin.IFDRational
    d, m = int(v), int(v * 60) % 60
    return (r(d), r(m), r(round((v * 3600 - d * 3600 - m * 60) * 10000), 10000))


def shoot(ground, folder, name, cx, cy, angle):
    """A nadir photo of 16 x 12 m at 1 cm, centred on (cx, cy) metres from the top-left, turned by angle."""
    c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle))
    a = np.array([[c, -s, cx * 100 - c * 800 + s * 600], [s, c, cy * 100 - s * 800 - c * 600]])
    img = cv2.warpAffine(ground, a, (1600, 1200), flags=cv2.INTER_LANCZOS4 | cv2.WARP_INVERSE_MAP)
    [lon], [lat] = project(CRS, "EPSG:4326", [LEFT + cx], [TOP - cy])
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: dms(lat), 3: "E", 4: dms(lon)}
    exif[0x8769] = {0x920A: TiffImagePlugin.IFDRational(24, 10), 0xA20E: TiffImagePlugin.IFDRational(10583333, 1000), 0xA210: 2}
    xmp = ('<x:xmpmeta><rdf:RDF><rdf:Description drone-dji:RelativeAltitude="+10.00" drone-dji:GimbalPitchDegree="-90.0" drone-dji:GimbalYawDegree="%.1f"/></rdf:RDF></x:xmpmeta>' % angle).encode()
    Image.fromarray(img).save(folder / name, exif=exif, xmp=xmp, quality=97)


class Inputs(unittest.TestCase):
    """What the tool reads from a photo's EXIF and XMP, and where an ortho has data."""

    def meta(self, ex, alt="+10.00", gps=None):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "P.JPG"
            exif = Image.Exif()
            exif[0x8825] = gps or {1: "N", 2: dms(47.6), 3: "E", 4: dms(13.5)}
            exif[0x8769] = ex
            xmp = '<x:xmpmeta><rdf:RDF><rdf:Description drone-dji:RelativeAltitude="%s"/></rdf:RDF></x:xmpmeta>' % alt
            Image.new("RGB", (64, 48)).save(path, exif=exif, xmp=xmp.encode())
            return oq.meta(path)

    def test_focal_length_in_every_focal_plane_unit(self):
        r = TiffImagePlugin.IFDRational
        # 2.4 mm at 1000 / 2.4 px per mm, written per inch, cm, mm and um, and per inch with no unit tag.
        for unit, mm in ((2, 25.4), (3, 10), (4, 1), (5, 0.001), (None, 25.4)):
            ex = {0x920A: r(24, 10), 0xA20E: r(1000 / 2.4 * mm), **({0xA210: unit} if unit else {})}
            self.assertAlmostEqual(self.meta(ex).get("focal"), 1000, delta=0.01, msg=unit)
        # Unit 1 has no length: the 35 mm equivalent, else no focal length.
        ex = {0x920A: r(24, 10), 0xA20E: r(1000), 0xA210: 1}
        self.assertAlmostEqual(self.meta({**ex, 0xA405: 24})["focal"], 24 / 36 * 64)
        self.assertEqual(self.meta(ex), {"reason": "no focal length"})

    def test_a_photo_at_or_below_the_ground_or_without_focal_length_is_unusable(self):
        r = TiffImagePlugin.IFDRational
        ex = {0x920A: r(24, 10), 0xA20E: r(10583333, 1000), 0xA210: 2}
        self.assertEqual(self.meta(ex)["height"], 10)
        for alt in ("0", "-5.0"):
            self.assertIn("reason", self.meta(ex, alt), alt)
        self.assertIn("reason", self.meta({**ex, 0x920A: r(0, 1)}))

    def test_bad_exif_is_a_reason_not_a_crash(self):
        r = TiffImagePlugin.IFDRational
        ex = {0x920A: r(24, 10), 0xA20E: r(10583333, 1000), 0xA210: 2}
        self.assertEqual(self.meta(ex, gps={1: "N", 2: (r(47), r(36)), 3: "E", 4: dms(13.5)}), {"reason": "bad EXIF"})
        self.assertEqual(self.meta({**ex, 0x920A: (r(24, 10), r(1))}), {"reason": "bad EXIF"})

    def test_an_exif_block_that_is_not_tiff_is_a_reason_not_a_crash(self):
        # With JFIF dots per inch, Pillow leaves the Exif block unread until getexif().
        with tempfile.TemporaryDirectory() as d:
            for raw in (b"Exif\x00\x00" + bytes(range(7, 200)), b"Exif\x00\x00II*\x00\x08"):  # SyntaxError, struct.error
                path = Path(d) / "P.JPG"
                Image.new("RGB", (64, 48)).save(path, dpi=(72, 72), exif=raw)
                self.assertEqual(oq.meta(path), {"reason": "bad EXIF"})

    def test_focal_length_of_a_photo_shrunk_with_its_exif(self):
        # 1000 px on the 128 px sensor width the EXIF names; the photo kept is 64 px wide.
        r = TiffImagePlugin.IFDRational
        ex = {0x920A: r(24, 10), 0xA20E: r(1000 / 2.4 * 25.4), 0xA210: 2}
        self.assertAlmostEqual(self.meta({**ex, 0xA002: 128})["focal"], 500, delta=0.01)
        self.assertAlmostEqual(self.meta({**ex, 0xA002: 64})["focal"], 1000, delta=0.01)

    def test_ortho_data_is_the_dataset_mask(self):
        # RGB with nodata 0 (Agisoft, GDAL): red 0 is data, only 0 in every band is not.
        a = np.full((3, 64, 64), 120, np.uint8)
        a[0, :, :32] = 0
        a[:, 48:, 48:] = 0
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "rgb.tif"
            with rasterio.open(path, "w", driver="GTiff", width=64, height=64, count=3, dtype="uint8", crs=CRS, transform=from_origin(LEFT, TOP, 0.02, 0.02), nodata=0) as f:
                f.write(a)
            with rasterio.open(path) as src:
                self.assertEqual(int(oq.read(src, 0, 0, 64, 64)[1].sum()), 64 * 64 - 16 * 16)
                self.assertEqual((oq.valid_at(src, 10, 10), oq.valid_at(src, 50, 50)), (True, False))


class Windows(unittest.TestCase):
    """The window metrics on arrays, where the truth is exact."""

    def setUp(self):
        rng = np.random.default_rng(1)
        self.p = (140 + rng.normal(0, 2, (256, 256, 3))).astype(np.float32)
        self.valid = np.ones((256, 256), bool)

    def test_patch_area_counts_only_patches_from_a_tenth_of_a_square_metre(self):
        o = self.p.copy()
        o[40:90, 40:90] = (80, 110, 50)  # 50 x 50 cells at 2 cm: 1 m^2 of grass
        o[150:175, 150:175] = (80, 110, 50)  # 0.25 m^2
        o[220:230, 30:40] = (80, 110, 50)  # 0.04 m^2: below the minimum
        area, count = oq.patches(o, self.p, self.valid, 0.02)
        self.assertEqual(count, 2)
        # 1.25 m^2: the blurred edge crosses TAU about half a cell inside the patch.
        self.assertAlmostEqual(area, 1.25, delta=0.15)
        self.assertEqual(oq.patches(self.p * 1.1, self.p, self.valid, 0.02), (0.0, 0))

    def test_grass_between_two_paint_lines_is_a_patch(self):
        # Grey road, teal and orange paint: each channel of grass lies between them, but no photo colour
        # nor blend of neighbours comes within TAU of it (0.108 at the closest).
        p = self.p.copy()
        p[98:104, 60:200] = (45, 150, 105)
        p[126:132, 60:200] = (165, 105, 30)
        o = p.copy()
        o[104:126, 100:160] = (80, 110, 50)  # 0.53 m^2, every cell within REACH of both lines
        area, count = oq.patches(o, p, self.valid, 0.02)
        self.assertEqual(count, 1)
        self.assertAlmostEqual(area, 0.5, delta=0.12)
        self.assertEqual(oq.patches(p, p, self.valid, 0.02), (0.0, 0))

    def test_seam_step_is_the_ortho_step_minus_the_photo_step(self):
        labels = np.ones((256, 256), np.int32)
        labels[:, 128:] = 2
        o = self.p.copy()
        o[:, 128:] += 12
        self.assertAlmostEqual(float(np.median(oq.seams(labels, o, self.p, self.valid, 0.02))), 12, delta=1)
        self.assertLess(max(oq.seams(labels, self.p, self.p, self.valid, 0.02)), 1)
        # A real edge seen in the photo as well is not a seam step.
        q = self.p.copy()
        q[:, 128:] += 30
        self.assertLess(max(oq.seams(labels, q, q, self.valid, 0.02)), 1)

    def sharp(self, o, p):
        """window()'s sharpness with ortho and photo on one grid."""
        s = oq.SIGMA
        return oq.energy(o, self.valid, s) / (oq.contrast(o, p, self.valid, s) ** 2 * oq.energy(p, self.valid, s))

    def test_blur_lowers_sharpness(self):
        rng = np.random.default_rng(2)
        p = cv2.GaussianBlur(rng.uniform(40, 220, (256, 256, 3)).astype(np.float32), (0, 0), 0.7)
        s = [self.sharp(cv2.GaussianBlur(p, (0, 0), b) if b else p, p) for b in (0, 1, 2)]
        self.assertAlmostEqual(s[0], 1, delta=1e-6)
        self.assertGreater(s[0], s[1])
        self.assertGreater(s[1], s[2])
        self.assertLess(s[2], 0.2)

    def test_sharpness_ignores_brightness_gain_and_offset(self):
        rng = np.random.default_rng(2)
        p = cv2.GaussianBlur(rng.uniform(40, 200, (256, 256, 3)).astype(np.float32), (0, 0), 3)
        for gain, offset in ((1, 20), (0.8, -10), (1.3, 15)):
            self.assertAlmostEqual(self.sharp(p * gain + offset, p), 1, delta=1e-3)

    def test_sharpness_ignores_lost_low_pass_contrast(self):
        # Detail at every scale, then half the deviation of the 4-sigma smoothed grey taken away, as seam
        # levelling or colour balancing does: same fine detail, so about as sharp (1.19; T014 read 3.3x).
        rng = np.random.default_rng(3)
        p = 120 + sum(k * cv2.GaussianBlur(rng.normal(0, 40, (256, 256, 3)).astype(np.float32), (0, 0), k) for k in (1, 3, 9, 27))
        o = p - 0.5 * (cv2.GaussianBlur(p, (0, 0), 4 * oq.SIGMA) - p.mean((0, 1)))
        self.assertAlmostEqual(self.sharp(o, p), 1, delta=0.25)


@patch.object(oq, "WINDOW", 128)
@patch.object(oq, "LEVELS", (0.08, 0.04, 0.02))
@patch.object(oq, "MAX_SHIFT", 1.0)
class Pipeline(unittest.TestCase):
    """GeoTIFF and GPS photos: matching, local shift, then the same metrics. Rotated photos are rendered
    with Lanczos so they stay as sharp as the ground.

    The scene is a third of a drone photo across, so windows, registration levels and the local shift shrink with it."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name)
        cls.ground = scene()
        cls.photos = cls.root / "photos"
        cls.photos.mkdir()
        for i, (x, y, a) in enumerate([(9, 9, 0), (21, 9, 4), (9, 21, -3), (21, 21, 0), (15, 15, 12)]):
            shoot(cls.ground, cls.photos, "P%d.JPG" % i, x, y, a)
        cls.ortho = cv2.resize(cls.ground, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def run_on(self, rgb, name, alpha=None, gsd=0.02, **kw):
        path = self.root / (name + ".tif")
        geotiff(path, rgb, alpha, gsd=gsd)
        return oq.measure(path, self.photos, **kw)

    def test_sharpness_does_not_jump_at_the_photo_cell(self):
        # An ortho a few percent finer or coarser than the 1 cm photos, bilinear from the ground: both as sharp.
        s = [self.run_on(cv2.resize(self.ground, None, fx=lam, fy=lam, interpolation=cv2.INTER_LINEAR), "lam%g" % lam, gsd=0.01 / lam)["summary"]["sharpness_median"] for lam in (0.97, 1.03)]
        self.assertAlmostEqual(s[0], s[1], delta=0.1, msg=s)
        self.assertGreater(min(s), 0.8, s)

    def test_photo_energy_counts_only_ground_the_ortho_covers(self):
        # The ortho is empty at 9.2-10.4 m; P0 gets 8 cm checks at 9.4-10.2 m. Ground the ortho
        # does not cover must not move the sharpness.
        alpha = np.full(self.ortho.shape[:2], 255, np.uint8)
        alpha[460:520, 460:520] = 0
        checks = self.root / "checks"
        checks.mkdir()
        for f in self.photos.iterdir():
            shutil.copy(f, checks / f.name)
        ground = self.ground.copy()
        ground[940:1020, 940:1020] = (40 + 170 * ((np.indices((80, 80)) // 8).sum(0) % 2))[..., None]
        shoot(ground, checks, "P0.JPG", 9, 9, 0)
        path = self.root / "hole.tif"
        geotiff(path, self.ortho, alpha)
        a, b = ([w for w in oq.measure(path, p)["windows"] if w["photo"] == "P0.JPG" and w["x"] > LEFT + 9 and w["y"] < TOP - 9] for p in (self.photos, checks))
        self.assertEqual(len(a), 1, a)
        self.assertAlmostEqual(a[0]["sharpness"], b[0]["sharpness"], delta=0.02 * a[0]["sharpness"], msg=(a, b))

    def test_a_window_the_base_measured_and_this_run_lost_is_listed(self):
        base = self.run_on(self.ortho, "kept")
        (self.root / "kept.json").write_text(json.dumps(base))
        grass = self.ortho.copy()
        grass[770:820, 665:715] = (80, 110, 50)
        # The rest of the window holding the patch left empty: the run must not read as a clean ortho.
        w = next(w for w in base["windows"] if "sharpness" in w and abs(w["x"] - LEFT - 13.8) < w["side_m"] / 2 and abs(TOP - 15.9 - w["y"]) < w["side_m"] / 2)
        c, r, n = round((w["x"] - LEFT) / 0.02), round((TOP - w["y"]) / 0.02), round(w["side_m"] / 0.02)
        alpha = np.full(self.ortho.shape[:2], 255, np.uint8)
        alpha[r - n // 2 : r + n // 2, c - n // 2 : c + n // 2] = 0
        alpha[770:820, 665:715] = 255
        lost = self.run_on(grass, "lost", alpha, like=self.root / "kept.json")["summary"]
        self.assertEqual([(m["photo"], m["x"], m["y"]) for m in lost["missing"]], [(w["photo"], w["x"], w["y"])])
        self.assertTrue(lost["missing"][0]["skipped"].startswith("coverage"), lost["missing"])
        self.assertEqual(lost["windows"], base["summary"]["windows"] - 1)
        # The base summed again on the windows both runs measured.
        self.assertEqual(lost["base"]["windows"], lost["windows"])
        self.assertEqual(lost["base"]["flat_windows"], lost["flat_windows"])
        # Only the patch left empty, 1.44 m^2 of the flat window: still measured, but listed.
        self.assertTrue(w["flat"], w)
        alpha = np.full(self.ortho.shape[:2], 255, np.uint8)
        alpha[765:825, 660:720] = 0
        hidden = self.run_on(grass, "hidden", alpha, like=self.root / "kept.json")["summary"]
        self.assertEqual(hidden["windows"], base["summary"]["windows"])
        self.assertEqual([(m["photo"], m["x"], m["y"]) for m in hidden["missing"]], [(w["photo"], w["x"], w["y"])])
        self.assertIn(", base", hidden["missing"][0]["skipped"])

    def test_a_window_whose_local_shift_does_not_converge_is_skipped(self):
        # ECC throws on a flat template; the last level failing used to leave the window on its homography.
        img = np.random.default_rng(0).uniform(0, 255, (64, 64)).astype(np.float32)
        self.assertIsNone(oq.shift(np.full((32, 32), 5, np.float32), img, np.ones((64, 64), bool), 1.0, np.array([16.0, 16.0])))
        real = oq.shift
        with patch.object(oq, "shift", side_effect=lambda tpl, img, mask, f, t: None if f == 1 else real(tpl, img, mask, f, t)):
            got = self.run_on(self.ortho, "noshift")
        self.assertGreater(len(got["windows"]), 0)
        self.assertEqual({w.get("skipped") for w in got["windows"]} - {"ortho edge", "photo edge"}, {"local shift did not converge"})

    def test_the_base_must_share_crs_and_thresholds(self):
        deg = self.root / "deg.tif"
        geotiff(deg, self.ortho[:64, :64], crs="EPSG:4326", gsd=2e-7)
        with self.assertRaises(SystemExit):
            oq.measure(deg, self.photos)
        path = self.root / "same.tif"
        geotiff(path, self.ortho)
        for name, change in (("utm32", {"crs": "EPSG:32632"}), ("old", {"thresholds": {"WINDOW": 128}})):
            base = self.root / (name + ".json")
            base.write_text(json.dumps({"crs": CRS, "windows": [], "thresholds": json.loads(json.dumps(oq.limits())), **change}))
            with self.assertRaises(SystemExit):
                oq.measure(path, self.photos, like=base)

    def test_web_mercator_metres_are_not_ground_metres(self):
        # At 47.6° N a Web Mercator metre is 0.67 m on the ground: windows, shifts and patches would be sized wrong.
        [x], [y] = project(CRS, "EPSG:3857", [LEFT], [TOP])
        merc, utm = self.root / "merc.tif", self.root / "utm.tif"
        geotiff(merc, self.ortho[:64, :64], crs="EPSG:3857", origin=(x, y))
        with self.assertRaisesRegex(SystemExit, "projected CRS in ground metres"):
            oq.measure(merc, self.photos)
        # The same ortho in UTM gets past the CRS check and stops only at the base in another CRS.
        geotiff(utm, self.ortho[:64, :64])
        base = self.root / "merc.json"
        base.write_text(json.dumps({"crs": "EPSG:3857", "windows": [], "thresholds": json.loads(json.dumps(oq.limits()))}))
        with self.assertRaisesRegex(SystemExit, "the base in EPSG:3857"):
            oq.measure(utm, self.photos, like=base)

    def test_clean_and_shifted(self):
        clean = self.run_on(self.ortho, "clean")
        s = clean["summary"]
        self.assertEqual(s["photos"], 5, clean["photos"])
        self.assertGreaterEqual(s["windows"], 16, [w.get("skipped") for w in clean["windows"]])
        self.assertAlmostEqual(s["sharpness_median"], 1, delta=0.2)
        self.assertGreaterEqual(s["flat_windows"], 2)
        self.assertLess(s["patch_m2"], 0.1)
        # The ortho 0.37 m off its georeference: the homography and the local shift absorb it.
        moved = self.run_on(np.roll(self.ortho, (18, -11), (0, 1)), "moved")
        self.assertEqual(moved["summary"]["windows"], s["windows"])
        self.assertAlmostEqual(moved["summary"]["sharpness_median"], s["sharpness_median"], delta=0.1)
        self.assertLess(moved["summary"]["patch_m2"], 0.1)
        # Same input, same JSON.
        self.assertEqual(json.dumps(self.run_on(self.ortho, "clean")), json.dumps(clean))

    def test_blur_lowers_sharpness_and_a_patch_is_measured(self):
        clean = self.run_on(self.ortho, "base")
        (self.root / "base.json").write_text(json.dumps(clean))
        blur = self.run_on(cv2.GaussianBlur(self.ortho, (0, 0), 1.5), "blur", like=self.root / "base.json")
        self.assertLess(blur["summary"]["sharpness_median"], 0.5 * clean["summary"]["sharpness_median"])
        grass = self.ortho.copy()
        grass[770:820, 665:715] = (80, 110, 50)  # 1 m^2 on the road at 13.3-14.3 x 15.4-16.4 m
        # The ortho is 30 m square: crops east of it and north of it hold no ortho cell.
        extra = [("road", LEFT + 13.8, TOP - 15.9, 4.0), ("east", LEFT + 40, TOP - 15, 4.0), ("north", LEFT + 15, TOP + 10, 4.0)]
        found = self.run_on(grass, "grass", like=self.root / "base.json", crops=self.root / "crops", extra=extra)
        self.assertEqual([(w["x"], w["y"], w["flat"]) for w in found["windows"]], [(w["x"], w["y"], w["flat"]) for w in clean["windows"]])
        self.assertAlmostEqual(found["summary"]["patch_m2"], 1.0, delta=0.12)
        crops = {c["name"]: c for c in found["crops"]}
        self.assertEqual(crops["road"]["px"], [200, 200])
        self.assertTrue(Path(crops["road"]["png"]).is_file())
        for name in ("east", "north"):
            self.assertEqual(crops[name].get("skipped"), "outside the ortho", crops[name])
            self.assertNotIn("png", crops[name])

    def test_a_crop_that_cannot_be_written_says_so(self):
        path, folder = self.root / "crop.tif", self.root / "unwritable"
        geotiff(path, self.ortho)
        # A folder where the PNG goes: OpenCV returns False, as for a full disk or a read-only folder, even as root.
        (folder / "road.png").mkdir(parents=True)
        with rasterio.open(path) as src:
            bad, good = (oq.crop(src, name, LEFT + 13.8, TOP - 15.9, 4.0, 0.02, folder) for name in ("road", "road2"))
        self.assertEqual(bad, {"name": "road", "x": LEFT + 13.8, "y": TOP - 15.9, "side_m": 4.0, "skipped": "write failed"})
        self.assertTrue(Path(good["png"]).is_file())
        # A crops folder that cannot be made stops the run before it measures a photo.
        with patch.object(oq, "register", side_effect=AssertionError("measured before the crops folder")), self.assertRaises(FileExistsError):
            oq.measure(path, self.photos, crops=path)

    def test_a_window_without_sharpness_support_is_skipped(self):
        # One empty cell in every 8 x 8: 98% data, none left once the LoG border is eroded.
        alpha = np.full(self.ortho.shape[:2], 255, np.uint8)
        alpha[::8, ::8] = 0
        self.assertIsNone(oq.energy(self.ortho[:256, :256], alpha[:256, :256] > 0, 1.5))
        self.assertIsNone(oq.energy(self.ortho[:256, :256] * 0, alpha[:256, :256] >= 0, 1.5))
        got = self.run_on(self.ortho, "speckled", alpha)
        self.assertTrue(any(w.get("skipped") == "sharpness support" for w in got["windows"]), [w.get("skipped") for w in got["windows"]])
        self.assertFalse(any("sharpness" in w for w in got["windows"]))
        json.dumps(got, allow_nan=False)

    def test_an_empty_or_cut_jpeg_is_skipped_on_its_own(self):
        folder = self.root / "broken"
        folder.mkdir()
        for f in self.photos.iterdir():
            shutil.copy(f, folder / f.name)
        (folder / "P5.JPG").write_bytes(b"")
        (folder / "P6.JPG").write_bytes((self.photos / "P0.JPG").read_bytes()[:100])
        path = self.root / "broken.tif"
        geotiff(path, self.ortho)
        got = oq.measure(path, folder)
        for name, error in (("P5.JPG", "UnidentifiedImageError"), ("P6.JPG", "OSError")):
            self.assertIn({"name": name, "used": False, "reason": "photo unreadable: " + error}, got["photos"])
        self.assertEqual((got["summary"]["photos"], got["summary"]["photos_failed"]), (5, 2))

    def test_a_photo_too_big_for_pil_is_a_reason_and_the_others_are_measured(self):
        folder = self.root / "bomb"
        shutil.copytree(self.photos, folder)
        data = bytearray((self.photos / "P0.JPG").read_bytes())
        i = 2
        while data[i + 1] != 0xC0:  # from segment to segment, to the baseline frame header
            i += 2 + int.from_bytes(data[i + 2 : i + 4], "big")
        data[i + 5 : i + 9] = (20000).to_bytes(2, "big") * 2  # after the length and precision: height, width
        (folder / "P5.JPG").write_bytes(data)
        path = self.root / "bomb.tif"
        geotiff(path, self.ortho)
        got = oq.measure(path, folder)
        self.assertIn({"name": "P5.JPG", "used": False, "reason": "photo unreadable: DecompressionBombError"}, got["photos"])
        self.assertEqual((got["summary"]["photos"], got["summary"]["photos_failed"]), (5, 1))
        self.assertGreater(got["summary"]["windows"], 0)

    def test_a_photo_that_breaks_the_measurement_is_a_reason_with_the_error_type(self):
        # A bug of ours shows as skipped photos with its type, counted; no window left fails the e2e.
        with patch.object(oq, "window", side_effect=ZeroDivisionError):
            got = self.run_on(self.ortho, "bug")
        self.assertEqual([p["reason"] for p in got["photos"]], ["measurement failed: ZeroDivisionError"] * 5)
        self.assertEqual((got["summary"]["photos"], got["summary"]["photos_failed"], got["summary"]["windows"]), (0, 5, 0))

    def test_bad_arguments_stop_before_any_photo_is_measured(self):
        path, out = self.root / "args.tif", self.root / "args.json"
        geotiff(path, self.ortho)
        ok = [str(path), str(self.photos), "--out", str(out)]
        crop = lambda *c: [a for v in c for a in ("--crop", v)]
        for argv in (
            ok + crop("road,1,2"), ok + crop("road,1,2,3,4"), ok + crop("road,1,x,3"), ok + crop("road,1,2,0"),
            ok + crop("road,nan,2,3"), ok + crop("a/b,1,2,3"), ok + crop("road,1,2,3", "road,4,5,6"),
            ok + ["--n", "0"], ok + ["--like", str(self.root / "none.json")], ok + ["--labels", str(self.photos)],
            ok + ["--crops", str(path)], [str(self.root / "none.tif"), *ok[1:]], [ok[0], str(path), *ok[2:]],
            ok[:3] + [str(self.root / "none" / "q.json")], ok[:3] + [str(self.photos)],
        ):
            with patch.object(oq, "register") as register, redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit, msg=argv) as stop:
                oq.main(argv)
            self.assertEqual(stop.exception.code, 2, err.getvalue())
            register.assert_not_called()
        self.assertFalse(out.exists())
        # Right arguments get through: registration stubbed out, the JSON is written with the crop.
        with patch.object(oq, "register", return_value=(None, "stub")), redirect_stderr(io.StringIO()):
            oq.main(ok + ["--n", "2"] + crop("road-car,%r,%r,4" % (LEFT + 13.8, TOP - 15.9)))
        self.assertEqual([c["name"] for c in json.loads(out.read_text())["crops"]], ["road-car"])

    def test_an_ortho_that_is_not_8_bit_or_not_north_up_is_refused(self):
        # uint16 (Agisoft from 16-bit photos) and float hold a range the tool cannot know: convert first.
        small, eight = self.ortho[:64, :64], "must be 8-bit.*gdal_translate -ot Byte -scale"
        for name, img, transform, why in (
            ("uint16", small.astype(np.uint16) * 257, None, eight),
            ("float32", small.astype(np.float32) / 255, None, eight),
            ("int32", small.astype(np.int32), None, eight),
            ("south", small, rasterio.Affine(0.02, 0, LEFT, 0, 0.02, TOP - 1.28), "square north-up"),
            ("oblong", small, rasterio.Affine(0.02, 0, LEFT, 0, -0.03, TOP), "square north-up"),
        ):
            geotiff(self.root / (name + ".tif"), img, transform=transform)
            with self.assertRaisesRegex(SystemExit, why):
                oq.measure(self.root / (name + ".tif"), self.photos)

    def test_nodata_255_or_0_next_to_a_flat_area_reads_the_same(self):
        # The raw value of a nodata cell must reach no blur: white holes would bleach the grass beside them.
        grass = self.ortho.clip(1, 254)  # no data cell equal to either nodata in every band
        grass[770:820, 665:715] = (80, 110, 50)  # 1 m^2 on the road
        hole = np.zeros(grass.shape[:2], bool)
        for c in range(660, 720, 12):
            hole[760:830, c : c + 2] = True
        labels = np.ones(grass.shape[:2], np.int32)
        labels[:, 700:] = 2
        path, got = self.root / "nodata-labels.tif", {}
        kw = dict(driver="GTiff", width=1500, height=1500, crs=CRS, transform=from_origin(LEFT, TOP, 0.02, 0.02))
        with rasterio.open(path, "w", count=1, dtype="int32", **kw) as f:
            f.write(labels[None])
        for v in (255, 0):
            tif = self.root / ("nodata%d.tif" % v)
            with rasterio.open(tif, "w", count=3, dtype="uint8", nodata=v, **kw) as f:
                f.write(np.where(hole[..., None], np.uint8(v), grass).transpose(2, 0, 1))
            got[v] = oq.measure(tif, self.photos, labels=path)["summary"]
        self.assertGreater(got[0]["patch_m2"], 0.5, got[0])
        self.assertGreater(got[0]["seams"], 0, got[0])
        self.assertEqual(got[255], got[0])

    def test_a_base_crop_name_that_is_not_a_plain_name_is_refused_before_measuring(self):
        # A base crop names its PNG in --crops, as --crop does: ../ would write outside the folder.
        path, crops = self.root / "names.tif", self.root / "names" / "crops"
        geotiff(path, self.ortho)
        at = {"x": LEFT + 13.8, "y": TOP - 15.9, "side_m": 4.0}
        win = [{"photo": "P0.JPG", "x": LEFT + 9, "y": TOP - 9, "side_m": 2.56}]
        for names, extra, why in (
            (["window-P0", "../../escaped"], [], "letters, digits, _ or -"),
            ([".."], [], "letters, digits, _ or -"),
            (["window-P0", "Road"], [("road", *at.values())], "differ only in case"),
        ):
            base = self.root / "names.json"
            base.write_text(json.dumps({"crs": CRS, "thresholds": json.loads(json.dumps(oq.limits())), "windows": win, "crops": [{"name": n, **at} for n in names]}))
            with patch.object(oq, "register", return_value=(None, "stub")) as reg, self.assertRaisesRegex(SystemExit, why):
                oq.measure(path, self.photos, like=base, crops=crops, extra=extra)
            self.assertFalse(reg.called, names)
        self.assertEqual(list(self.root.glob("**/escaped*")), [])
        # The base's own window crops keep their window- names.
        base.write_text(json.dumps({"crs": CRS, "thresholds": json.loads(json.dumps(oq.limits())), "windows": win, "crops": [{"name": "window-P0", **at}]}))
        with patch.object(oq, "register", return_value=(None, "stub")):
            got = oq.measure(path, self.photos, like=base, crops=crops, extra=[("road", *at.values())])
        self.assertEqual(sorted(p.name for p in crops.iterdir()), ["road.png", "window-P0.png"])
        self.assertEqual(len(got["crops"]), 2)

    def test_photo_names_with_space_dot_bracket_or_plus_round_trip_through_like(self):
        # Window crops are named from the photo stem: it must make a base the next --like run accepts, and
        # two stems that clean alike ("IMG 0001", "IMG_0001") must not share a PNG.
        folder, path = self.root / "named", self.root / "named.tif"
        folder.mkdir()
        for i, name in enumerate(("IMG 0001", "MAX_0045 (2)", "DJI_0001.v2", "IMG_0001", "P+4")):
            shutil.copy(self.photos / ("P%d.JPG" % i), folder / (name + ".JPG"))
        geotiff(path, self.ortho)
        names = ["window-DJI_0001_v2", "window-IMG_0001", "window-IMG_0001-2", "window-MAX_0045__2_", "window-P_4"]
        measured = lambda r: [(w["photo"], w["x"], w["y"], w["sharpness"]) for w in r["windows"] if "sharpness" in w]
        crops = lambda r: [(c["name"], c["x"], c["y"], c["side_m"]) for c in r["crops"]]
        for folders in (False, True):
            out = [self.root / ("named-%d-%d" % (folders, run)) if folders else None for run in (1, 2)]
            first = oq.measure(path, folder, crops=out[0])
            self.assertEqual(first["summary"]["photos"], 5, first["photos"])
            self.assertEqual(sorted(c["name"] for c in first["crops"]), names)
            # -2 goes to the second name in sorted order: "IMG 0001.JPG" sorts before "IMG_0001.JPG".
            start = {w["photo"]: (w["x"], w["y"]) for w in reversed(first["windows"])}
            at = {c["name"]: (c["x"], c["y"]) for c in first["crops"]}
            self.assertEqual((at["window-IMG_0001"], at["window-IMG_0001-2"]), (start["IMG 0001.JPG"], start["IMG_0001.JPG"]))
            (self.root / "named.json").write_text(json.dumps(first))
            again = oq.measure(path, folder, like=self.root / "named.json", crops=out[1])
            self.assertEqual(measured(again), measured(first))
            self.assertEqual(again["summary"]["missing"], [])
            self.assertEqual(crops(again), crops(first))
            for d in out if folders else ():
                self.assertEqual(sorted(p.name for p in d.iterdir()), sorted(n + ".png" for n in names))

    def test_photos_and_crops_under_a_non_ascii_folder(self):
        # cv2.imread and cv2.imwrite fail on such a path on Windows; on Linux this runs the bytes path.
        root = self.root / "Ảnh"
        shutil.copytree(self.photos, root / "ảnh gốc")
        geotiff(root / "bình đồ.tif", self.ortho)
        got = oq.measure(root / "bình đồ.tif", root / "ảnh gốc", crops=root / "cắt", extra=[("đường", LEFT + 13.8, TOP - 15.9, 4.0)])
        self.assertEqual(got["summary"]["photos"], 5)
        self.assertEqual(sum("png" in c for c in got["crops"]), len(got["crops"]))
        road = next(c for c in got["crops"] if c["name"] == "đường")
        self.assertEqual(cv2.imdecode(np.fromfile(road["png"], np.uint8), cv2.IMREAD_COLOR).shape, (200, 200, 3))

    def test_a_photo_with_latitude_200_is_a_reason_and_the_others_are_measured(self):
        folder, path = self.root / "gps", self.root / "gps.tif"
        shutil.copytree(self.photos, folder)
        with Image.open(self.photos / "P0.JPG") as im:
            exif = im.getexif()
            exif[0x8825] = {**exif.get_ifd(0x8825), 2: dms(200)}
            exif[0x8769] = dict(exif.get_ifd(0x8769))
            im.save(folder / "P5.JPG", exif=exif, xmp=im.info["xmp"], quality=97)
        geotiff(path, self.ortho)
        got = oq.measure(path, folder)
        self.assertIn({"name": "P5.JPG", "used": False, "reason": "bad GPS"}, got["photos"])
        self.assertEqual(got["summary"]["photos"], 5)
        # Where PROJ still raises or gives inf on placing a photo, that photo is the reason, not the run.
        for effect, reason in ((ValueError, "bad GPS: ValueError"), (lambda *_: (np.inf, np.inf), "bad GPS: not finite")):
            with patch.object(oq, "ground", side_effect=effect):
                got = oq.measure(path, folder)
            self.assertEqual({p["reason"] for p in got["photos"]}, {"bad GPS", reason})

    def test_an_unreadable_photo_or_a_tiny_height_is_skipped(self):
        with patch.object(cv2, "imdecode", return_value=None):
            got = self.run_on(self.ortho, "unreadable")
        self.assertEqual([p["reason"] for p in got["photos"]], ["photo unreadable"] * 5)
        self.assertEqual((got["summary"]["windows"], got["summary"]["photos_failed"]), (0, 5))
        # A photo 0.1 mm above the ground shrinks to no pixel at the first level.
        with rasterio.open(self.root / "unreadable.tif") as src:
            m = {**oq.meta(self.photos / "P0.JPG"), "height": 1e-4}
            self.assertIsNone(oq.register(src, np.zeros((1200, 1600, 3), np.uint8), m, 0.02, 2.56)[0])

    def test_seam_step_with_labels(self):
        labels = np.ones(self.ortho.shape[:2], np.int32)
        labels[:, 700:] = 2  # 14 m: inside the windows of the middle photo
        path = self.root / "labels.tif"
        with rasterio.open(path, "w", driver="GTiff", width=1500, height=1500, count=1, dtype="int32", crs=CRS, transform=from_origin(LEFT, TOP, 0.02, 0.02)) as f:
            f.write(labels[None])
        step = self.ortho.astype(np.int16)
        step[:, 700:] += 10
        got = self.run_on(step.clip(0, 255).astype(np.uint8), "step", labels=path)
        self.assertGreater(got["summary"]["seams"], 0)
        self.assertAlmostEqual(got["summary"]["seam_step_median"], 10, delta=2)
        flat = self.run_on(self.ortho, "nostep", labels=path)
        self.assertLess(flat["summary"]["seam_step_median"], 2)


if __name__ == "__main__":
    unittest.main()
