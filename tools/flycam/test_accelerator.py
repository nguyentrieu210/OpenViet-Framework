import os
import unittest
from unittest.mock import patch

import numpy as np

from accelerator import Matcher, candidates, cuda_run, select, CUDA


class Modes(unittest.TestCase):
    @patch("accelerator.probe")
    def test_selection(self, probe):
        self.assertEqual(select("cpu")["backend"], "cpu")
        with self.assertRaises(ValueError):
            select("../unknown.exe")
        probe.assert_not_called()
        probe.return_value = {"cuda": "GeForce", "opencl": "Intel"}
        self.assertEqual(select("auto")["extraction"], "CUDA")
        self.assertEqual(select("cuda")["device"], "GeForce")
        self.assertEqual(select("hybrid")["extraction"], "CPU")
        self.assertEqual(select("hybrid")["matching"], "CUDA")
        self.assertEqual(select("opencl")["device"], "Intel")
        probe.return_value = {"opencl": "AMD"}
        self.assertEqual(select("auto")["matching"], "OpenCL")
        self.assertEqual(select("hybrid")["matching"], "OpenCL")
        self.assertEqual(select("cuda")["backend"], "cpu")
        probe.return_value = {}
        for request in ("auto", "cuda", "opencl", "hybrid"):
            self.assertEqual(select(request)["backend"], "cpu")
            self.assertTrue(select(request)["reason"])

    @patch("accelerator.subprocess.run")
    def test_cuda_is_fixed(self, execute):
        for cmd in ("feature_extractor", "sequential_matcher", "exhaustive_matcher"):
            cuda_run(cmd, "D:/ảnh của tôi/matches.db", 2)
            args = execute.call_args.args[0]
            self.assertEqual(
                args[:4],
                [str(CUDA), cmd, "--database_path", "D:/ảnh của tôi/matches.db"],
            )
            group = (
                "FeatureExtraction" if cmd == "feature_extractor" else "FeatureMatching"
            )
            self.assertEqual(args[args.index("--" + group + ".use_gpu") + 1], "1")
            self.assertTrue(execute.call_args.kwargs["check"])

    def test_pairing(self):
        self.assertEqual(len(list(candidates(23, "all"))), 253)
        pairs = list(candidates(23, "sequence"))
        self.assertEqual(len(set(pairs)), len(pairs))
        self.assertIn((0, 16), pairs)
        self.assertNotIn((0, 15), pairs)
        self.assertTrue(all(i < j < 23 for i, j in pairs))

    @unittest.skipUnless(
        os.getenv("FLYCAM_TEST_OPENCL") == "1", "requires an OpenCL test device"
    )
    def test_opencl_against_reference(self):
        import pyopencl as cl

        m = Matcher(cl.get_platforms()[0].get_devices()[0])
        rng = np.random.default_rng(17)
        a = rng.integers(0, 80, (133, 128), dtype=np.uint8)
        b = a[rng.permutation(len(a))] + rng.integers(0, 10, a.shape, dtype=np.uint8)
        b[0] = b[1]
        b[2] = 255
        d = ((a[:, None, :].astype(np.int32) - b) ** 2).sum(axis=2)

        def nearest(matrix):
            i, j = matrix.argsort(axis=1)[:, :2].T
            best, second = matrix[
                np.arange(len(matrix))[:, None], np.column_stack((i, j))
            ].T
            return np.where((best < 0.64 * second) & (best <= (0.7 * 512) ** 2), i, -1)

        f, r = nearest(d), nearest(d.T)
        expected = [(i, j) for i, j in enumerate(f) if j >= 0 and r[j] == i]
        self.assertGreater(len(expected), 100)
        np.testing.assert_array_equal(m.pairs(a, b), expected)
        self.assertEqual(m.pairs(a, b[:1]).shape, (0, 2))
        self.assertEqual(m.pairs(a[:0], b).shape, (0, 2))
        self.assertEqual(len(m.pairs(a, np.repeat(b[:1], 66, axis=0))), 0)
