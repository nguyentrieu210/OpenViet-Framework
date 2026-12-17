"""SPEC 116 unit checks for the Windows products and packaging."""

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
    def test_float32_offsets_and_old_cache(self):
        views = [
            {"i": i, "c": [500000.0 + 4 * i, 1200000.0, 80.0], "r": np.eye(3)}
            for i in range(3)
        ]
        rng = np.random.default_rng(1)
        pts = np.array(views[0]["c"]) + rng.normal(0, 60, (1000, 3))
        rgb = rng.integers(0, 255, (1000, 3), dtype=np.uint8)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("products.stereo", return_value=(pts, rgb)),
        ):
            work = Path(tmp)
            np.save(work / "sparse.npy", np.ones((3, 3)))
            paths = dense(views, work, lambda *_: None)
            self.assertEqual(len(paths), 3)
            with np.load(paths[0]) as block:
                self.assertEqual(block["xyz"].dtype, np.float32)
                self.assertLess(np.abs(depth(block) - pts).max(), 1e-4)
                self.assertTrue(np.array_equal(block["rgb"], rgb))
            self.assertLessEqual(paths[0].stat().st_size, 15 * len(pts) + 1024)
            old = work / "old.npz"
            np.savez(old, xyz=pts, rgb=rgb)
            with np.load(old) as block:
                self.assertTrue(np.array_equal(depth(block), pts))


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
