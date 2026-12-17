"""SPEC 116 unit checks for the Windows products and packaging."""

import tempfile
import unittest
from pathlib import Path
from package_windows import package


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


if __name__ == "__main__":
    unittest.main()
