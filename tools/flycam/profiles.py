"""Compute effective settings from the selected profile and available resources."""

import os
import shutil
import psutil

MODES = {
    "low": (960, 2, 2, 480),
    "balanced": (1800, 4, 4, 768),
    "high": (3200, 8, 8, 1024),
}
PRODUCTS = {"cloud", "ortho", "dsm", "dtm", "mesh"}


def preset_threads(side, free, cores):
    """SIFT holds about 0.69 GB per thread at 1800 px, growing with the image area
    (research.md section 3); keep 35% of free RAM and 0.2 GB for everything else."""
    gb = 2**30
    return max(1, min(cores, int((free * 0.65 - 0.2 * gb) / (0.69 * gb * (side / 1800) ** 2))))


def settings(options):
    mode = options["mode"]
    if mode == "custom":
        side, threads, ram, tile = (
            options[k] for k in ("side", "threads", "ram", "tile")
        )
        if not all(type(x) is int for x in (side, threads, ram, tile)) or not (
            320 <= side <= 12000 and threads > 0 and ram > 0 and 128 <= tile <= 1600
        ):
            raise ValueError("Kiểm tra cạnh ảnh (320–12000), ô (128–1600), CPU và RAM.")
    else:
        side, threads, ram, tile = MODES[mode]
    if options["pairs"] not in ("all", "sequence") or options["stage"] not in (
        "align",
        "full",
    ):
        raise ValueError("Chế độ chạy không hợp lệ.")
    outputs = sorted(set(options["outputs"]))
    if not set(outputs) <= PRODUCTS or (not outputs and options["stage"] == "full"):
        raise ValueError("Hãy chọn sản phẩm đầu ra.")
    free = psutil.virtual_memory().available
    memory = min(ram * 1024, int(free * 0.65 / 2**20))
    if memory < 512:
        raise ValueError("Không đủ RAM trống. Đóng ứng dụng khác rồi tiếp tục.")
    side = min(side, int((memory * 2**20 / 160) ** 0.5))
    cores = os.cpu_count() or 1
    if mode == "custom":
        threads = min(cores, threads, max(1, memory // 384))
    else:
        threads = preset_threads(side, free, cores)
    return dict(
        mode=mode,
        side=side,
        threads=threads,
        memoryMiB=memory,
        freeMiB=free // 2**20,
        tile=tile,
        pairs=options["pairs"],
        stage=options["stage"],
        outputs=outputs,
    )


def space(root, expected):
    free = shutil.disk_usage(root).free
    if free < expected:
        raise ValueError(
            f"Thiếu dung lượng đĩa. Cần khoảng {expected / 2**30:.2f} GiB, còn {free / 2**30:.2f} GiB."
        )
