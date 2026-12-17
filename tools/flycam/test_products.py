"""SPEC 116 unit checks for the Windows products and packaging."""

import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from package_windows import package
from products import NODATA, dense, depth, fill_holes


class Packaging(unittest.TestCase):
    def test_rejects_debug_sized_kernel(self):
        with tempfile.TemporaryDirectory() as tmp:
            kernel, out = Path(tmp) / "kernel.exe", Path(tmp) / "out"
            with kernel.open("wb") as f:
                f.truncate(20 * 2**20 + 1)
            with self.assertRaisesRegex(ValueError, "20 MB"):
                package(Path(tmp), kernel, out, None)
            self.assertFalse(out.exists())
            # At the limit the guard passes and the missing Electron archive stops it.
            with kernel.open("r+b") as f:
                f.truncate(20 * 2**20)
            with self.assertRaises(FileNotFoundError):
                package(Path(tmp), kernel, out, None)


class DepthBlocks(unittest.TestCase):
    def test_exact_points_and_old_caches(self):
        views = [
            {"i": i, "c": [500000.0 + 4 * i, 1200000.0, 80.0], "r": np.eye(3)}
            for i in range(3)
        ]
        rng = np.random.default_rng(1)
        n = 20000
        # Rectified-camera points as reprojectImageTo3D gives them, and a rotation into the model.
        cam = rng.normal(0, 60, (n, 3)).astype("f4")
        rotation = np.linalg.qr(rng.normal(size=(3, 3)))[0]
        rgb = rng.integers(0, 255, (n, 3), dtype=np.uint8)
        points = cam.astype(float) @ rotation + views[0]["c"]
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("products.stereo", return_value=(cam, rgb, rotation)) as stereo,
        ):
            work = Path(tmp)
            np.save(work / "sparse.npy", np.ones((3, 3)))
            # Verified blocks of older builds: absolute float64, then float32 camera offsets.
            cache = work / "depth"
            cache.mkdir()
            legacy = {}
            offsets = (points[:5] - views[0]["c"]).astype("f4")
            for name, xyz in (("0-1", points[:5]), ("0-1.f32", offsets)):
                np.savez(cache / f"{name}.npz", xyz=xyz, rgb=rgb[:5], origin=views[0]["c"])
                legacy[name] = (cache / f"{name}.npz").read_bytes()
                (cache / f"{name}.sha256").write_text(hashlib.sha256(legacy[name]).hexdigest())
            paths = dense(views, work, lambda *_: None)
            self.assertEqual(stereo.call_count, 3)
            self.assertEqual(
                [p.name for p in paths], ["0-1.r32.npz", "0-2.r32.npz", "1-2.r32.npz"]
            )
            # Older builds still find only their own blocks and receipts.
            for name, data in legacy.items():
                self.assertEqual((cache / f"{name}.npz").read_bytes(), data)
            for name in ("0-2", "1-2", "0-2.f32", "1-2.f32"):
                self.assertFalse((cache / f"{name}.npz").exists())
            with np.load(paths[0]) as block:
                self.assertEqual(block["xyz"].dtype, np.float32)
                got = depth(block)
                self.assertTrue(np.array_equal(block["rgb"], rgb))
            self.assertLessEqual(paths[0].stat().st_size, 15 * n + 2048)
            # Bit-equal to the float64 points, so a point 1 um inside a DSM cell stays in it.
            self.assertTrue(np.array_equal(got, points))
            edge = points[:, :2] - 1e-6
            self.assertTrue((np.floor((got[:, :2] - edge) / 0.05) == 0).all())
            # The float32 offsets of the previous cache moved some of these points a cell over.
            offsets = (points - views[0]["c"]).astype("f4") + np.array(views[0]["c"])
            self.assertTrue((np.floor((offsets[:, :2] - edge) / 0.05) != 0).any())


class HoleFill(unittest.TestCase):
    def test_fills_small_enclosed_holes_only(self):
        y, x = np.mgrid[:90, :90]
        plane = (50 + 0.01 * x - 0.005 * y).astype("f4")
        z = plane.copy()
        z[10:15, 20:25] = NODATA
        z[40:70, 40:70] = NODATA
        z[:, :3] = NODATA
        out = fill_holes(z)
        self.assertLessEqual(np.abs(out[10:15, 20:25] - plane[10:15, 20:25]).max(), 0.01)
        self.assertTrue((out[40:70, 40:70] == NODATA).all())
        self.assertTrue((out[:, :3] == NODATA).all())
        kept = z != NODATA
        self.assertTrue(np.array_equal(out[kept], z[kept]))
        self.assertTrue(np.isfinite(out).all())


if __name__ == "__main__":
    unittest.main()
