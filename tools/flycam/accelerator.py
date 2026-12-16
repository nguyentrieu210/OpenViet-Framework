"""Local hardware discovery and isolated feature matching for Flycam."""

import ctypes
import json
import os
from pathlib import Path
import subprocess
import sys

CUDA = Path(__file__).resolve().parent / "cuda" / "bin" / "colmap.exe"
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class AccelerationError(RuntimeError):
    """Discard the GPU workspace and retry from the CPU cache."""


def opencl_device():
    import pyopencl as cl

    devices = []
    for platform in cl.get_platforms():
        try:
            devices.extend(
                dev
                for dev in platform.get_devices(device_type=cl.device_type.GPU)
                if dev.available and dev.compiler_available
            )
        except cl.Error:
            continue
    return max(devices, key=lambda d: d.max_compute_units, default=None)


def devices():
    cuda = opencl = None
    if os.name == "nt" and CUDA.is_file():
        try:
            driver = ctypes.WinDLL("nvcuda.dll", winmode=0x800)
            count = ctypes.c_int()
            name = ctypes.create_string_buffer(256)
            if (
                not driver.cuInit(0)
                and not driver.cuDeviceGetCount(ctypes.byref(count))
                and count.value
                and not driver.cuDeviceGetName(name, len(name), 0)
            ):
                cuda = name.value.decode(errors="replace").strip()
        except (OSError, AttributeError):
            pass
    try:
        gpu = opencl_device()
        if gpu:
            opencl = gpu.name.strip()
    except Exception:
        # Missing ICD, broken driver or unavailable compiler.
        pass
    return dict(cuda=cuda, opencl=opencl)


def probe():
    # Driver discovery must not crash or hang the main worker.
    try:
        return json.loads(
            subprocess.check_output(
                [sys.executable, str(Path(__file__).resolve())],
                timeout=12,
                creationflags=FLAGS,
            )
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}


def select(request, retry=False):
    if request not in ("auto", "cpu", "cuda", "opencl", "hybrid"):
        raise ValueError("Chọn lại bộ xử lý ở bước Căn ảnh.")
    hw = {} if request == "cpu" or retry else probe()
    preferred = "cuda" if hw.get("cuda") else "opencl"
    api = preferred if request in ("auto", "hybrid") else request
    gpu = hw.get(api)
    backend = (
        ("hybrid" if request == "hybrid" and api == "cuda" else api) if gpu else "cpu"
    )
    reason = ""
    if retry:
        reason = "Căn ảnh trên GPU thất bại. Đã chuyển sang CPU."
    elif not gpu and request != "cpu":
        reason = "Không tìm thấy GPU tương thích với chế độ đã chọn. Dùng CPU."
    return dict(
        requested=request,
        backend=backend,
        device=gpu or "CPU",
        reason=reason,
        extraction="CUDA" if backend == "cuda" else "CPU",
        matching="OpenCL" if backend == "opencl" else "CUDA" if gpu else "CPU",
    )


def cuda_run(command, db, threads, *args):
    group = "FeatureExtraction" if command == "feature_extractor" else "FeatureMatching"
    subprocess.run(
        [
            str(CUDA),
            command,
            "--database_path",
            str(db),
            f"--{group}.num_threads",
            str(threads),
            f"--{group}.use_gpu",
            "1",
            f"--{group}.gpu_index",
            "0",
            *args,
        ],
        cwd=CUDA.parent,
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        creationflags=FLAGS,
    )


def match_opencl(db, pairs):
    subprocess.run(
        [sys.executable, str(Path(__file__).resolve()), str(db), pairs],
        check=True,
        stdin=subprocess.DEVNULL,
        creationflags=FLAGS,
    )


# Each work item reduces a block of candidates to the closest two distances.
# No N x M matrix is allocated. 128 * 255^2 fits in a signed int.
SOURCE = """
__kernel void nearest(__global const uchar16 *q, __global const uchar16 *c,
                      int count, __global uint4 *out) {
    int row=get_global_id(0), block=get_global_id(1);
    uint first=0xffffffffu, second=0xffffffffu, index=0;
    for (int i=block*64; i<min(count, (block+1)*64); ++i) {
        int16 acc=(int16)(0);
        for (int k=0; k<8; ++k) {
            int16 delta=convert_int16(q[8*row+k])-convert_int16(c[8*i+k]);
            acc+=delta*delta;
        }
        int8 a=acc.lo+acc.hi;
        int4 b=a.lo+a.hi;
        uint d=b.x+b.y+b.z+b.w;
        if (d<first) {second=first; first=d; index=i;}
        else if (d<second) second=d;
    }
    out[row*get_global_size(1)+block]=(uint4)(first,second,index,0);
}
"""


class Matcher:
    def __init__(self, device):
        import pyopencl as cl

        if device is None:
            raise AccelerationError()
        self.context = cl.Context([device])
        self.queue = cl.CommandQueue(self.context)
        self.kernel = cl.Program(self.context, SOURCE).build(cache_dir=False).nearest

    def nearest(self, query, candidates, rows, count):
        import numpy as np
        import pyopencl as cl

        blocks = (count + 63) // 64
        data = np.empty((rows, blocks, 4), np.uint32)
        output = cl.Buffer(self.context, cl.mem_flags.WRITE_ONLY, data.nbytes)
        self.kernel(
            self.queue, (rows, blocks), None, query, candidates, np.int32(count), output
        )
        cl.enqueue_copy(self.queue, data, output, is_blocking=True)
        ids = np.arange(rows)
        best_block = data[:, :, 0].argmin(axis=1)
        best, second, index = data[ids, best_block, :3].T
        data[ids, best_block, 0] = second
        runner = data[:, :, 0].min(axis=1)
        keep = (best < 0.8**2 * runner) & (best <= (0.7 * 512) ** 2)
        return np.where(keep, index.astype(np.int64), -1)

    def pairs(self, a, b):
        import numpy as np
        import pyopencl as cl

        if min(len(a), len(b)) < 2:
            return np.empty((0, 2), np.uint32)
        if any(x.dtype != np.uint8 or x.ndim != 2 or x.shape[1] != 128 for x in (a, b)):
            raise ValueError("Cần đặc trưng SIFT 128 chiều.")
        flags = cl.mem_flags.READ_ONLY | cl.mem_flags.COPY_HOST_PTR
        x, y = (
            cl.Buffer(self.context, flags, hostbuf=np.ascontiguousarray(d))
            for d in (a, b)
        )
        f = self.nearest(x, y, len(a), len(b))
        r = self.nearest(y, x, len(b), len(a))
        i = np.flatnonzero((f >= 0) & (r[f] == np.arange(len(a))))
        return np.column_stack((i, f[i])).astype(np.uint32)


def candidates(count, mode):
    for i in range(count):
        if mode == "all":
            for j in range(i + 1, count):
                yield i, j
        else:
            for step in (*range(1, 11), 16, 32, 64, 128, 256, 512):
                if i + step >= count:
                    break
                yield i, i + step


def verify_opencl(db, mode, matcher):
    import pycolmap as pc

    pairs_file = Path(db).with_name("pairs.txt")
    with (
        pc.Database.open(str(db)) as conn,
        pairs_file.open("w", encoding="ascii") as stream,
    ):
        photos = sorted(conn.read_all_images(), key=lambda x: x.name)
        for i, j in candidates(len(photos), mode):
            a, b = photos[i], photos[j]
            matches = matcher.pairs(
                conn.read_descriptors(a.image_id), conn.read_descriptors(b.image_id)
            )
            if len(matches) >= 15:
                conn.write_matches(a.image_id, b.image_id, matches)
                stream.write(f"{a.name} {b.name}\n")
    if not pairs_file.stat().st_size:
        raise AccelerationError()
    pc.verify_matches(str(db), str(pairs_file))


if __name__ == "__main__":
    if len(sys.argv) == 1:
        print(json.dumps(devices()))
    else:
        verify_opencl(sys.argv[1], sys.argv[2], Matcher(opencl_device()))
