"""SPEC 118 FR-1186: the ortho quality metrics move the right way on synthetic images."""

import json
import tempfile
import unittest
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


def geotiff(path, rgb):
    alpha = np.full(rgb.shape[:2], 255, np.uint8)
    with rasterio.open(
        path, "w", driver="GTiff", width=rgb.shape[1], height=rgb.shape[0], count=4, dtype="uint8",
        crs=CRS, transform=from_origin(LEFT, TOP, 0.02, 0.02), photometric="RGB", alpha="YES",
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

    def test_blur_lowers_sharpness(self):
        rng = np.random.default_rng(2)
        p = cv2.GaussianBlur(rng.uniform(40, 220, (256, 256, 3)).astype(np.float32), (0, 0), 0.7)
        s = [oq.energy(cv2.GaussianBlur(p, (0, 0), b) if b else p, self.valid) / oq.energy(p, self.valid) for b in (0, 1, 2)]
        self.assertAlmostEqual(s[0], 1, delta=1e-6)
        self.assertGreater(s[0], s[1])
        self.assertGreater(s[1], s[2])
        self.assertLess(s[2], 0.2)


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

    def run_on(self, rgb, name, **kw):
        path = self.root / (name + ".tif")
        geotiff(path, rgb)
        return oq.measure(path, self.photos, **kw)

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
        found = self.run_on(grass, "grass", like=self.root / "base.json", crops=self.root / "crops", extra=[("road", LEFT + 13.8, TOP - 15.9, 4.0)])
        self.assertEqual([(w["x"], w["y"], w["flat"]) for w in found["windows"]], [(w["x"], w["y"], w["flat"]) for w in clean["windows"]])
        self.assertAlmostEqual(found["summary"]["patch_m2"], 1.0, delta=0.12)
        road = next(c for c in found["crops"] if c["name"] == "road")
        self.assertEqual(road["px"], [200, 200])
        self.assertTrue(Path(road["png"]).is_file())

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
