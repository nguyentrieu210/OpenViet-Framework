"""Run an immutable project snapshot. No HTTP listener or user-supplied commands."""

from contextlib import contextmanager
import errno
import hashlib
import json
import sys
import os
import uuid
from pathlib import Path
import tempfile
import shutil
import time
import math
import numpy as np
import cv2
from profiles import settings, space
from accelerator import select, AccelerationError


def progress(label, percent):
    print(json.dumps(dict(label=label, percent=percent)), flush=True)


# Progress label prefixes that open a report stage (report.json "stages", SPEC 116).
STAGES = (
    ("Xác minh", "inspect"),
    ("Đọc ảnh", "decode"),
    ("Tìm đặc trưng", "features"),
    ("Ghép cặp", "matching"),
    ("Căn ảnh", "align"),
    ("Tiếp tục", "resume"),
    ("Định vị", "georef"),
    ("Chiều sâu", "dense"),
    ("Lập chỉ mục", "binning"),
    ("Bề mặt", "surface"),
    ("Kiểm tra toàn vẹn", "finalize"),
)


class Stages(list):
    """Progress callback that times stages by label; the first starts with the run and the
    last stays open until close()."""

    def __init__(self, start):
        super().__init__()
        self.opened = start

    def __call__(self, label, percent):
        name = next((n for p, n in STAGES if label.startswith(p)), None)
        if name and (not self or self[-1]["name"] != name):
            self.close(time.monotonic())
            self.append(dict(name=name, seconds=0.0))
        progress(label, percent)

    def close(self, now):
        if self:
            self[-1]["seconds"] = round(now - self.opened, 2)
            self.opened = now


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def write(path, value):
    temp = path.with_suffix(".writing")
    temp.write_text(
        json.dumps(value, allow_nan=False, ensure_ascii=False), encoding="utf8"
    )
    temp.replace(path)


def inspect(root, sources=None):
    path = root / "project.json"
    if path.is_symlink() or (root / "images").is_symlink():
        raise ValueError("Không mở liên kết tệp.")
    data = path.read_bytes()
    project = json.loads(data)
    if (
        project["version"] != (1 if sources is None else 2)
        or str(uuid.UUID(project["id"])) != project["id"]
    ):
        raise ValueError("Sai phiên bản hoặc định danh dự án.")
    if sources is not None and (
        not isinstance(sources, list)
        or len(sources) != len(project["photos"])
        or any(not isinstance(s, str) or not Path(s).is_absolute() for s in sources)
    ):
        raise ValueError("Liên kết ảnh không hợp lệ. Mở lại dự án.")
    total = 0
    for i, photo in enumerate(project["photos"]):
        f = Path(sources[i]) if sources is not None else root / "images" / f"{i}.jpg"
        if f.is_symlink() or not f.is_file() or digest(f) != photo["sha256"]:
            raise ValueError(f"Ảnh số {i + 1} thay đổi hoặc không còn tồn tại.")
        total += f.stat().st_size
    return project, total, hashlib.sha256(data).hexdigest()


def cached_model(receipt, directory):
    if not receipt.is_file():
        return None
    try:
        entry = json.loads(receipt.read_text(encoding="utf8"))
        model = entry["model"]
        files = ["sparse.npy"] + [str(v["i"]) + ".png" for v in model["views"]]
        if all(entry["checksums"][f] == digest(directory / f) for f in files):
            return model
    except (KeyError, ValueError, TypeError, OSError):
        pass
    return None


@contextmanager
def cache_lock(work):
    """Closing the handle, even on process death, releases the OS lock."""
    busy = "Bộ ảnh đang được xử lý. Hãy chờ hoàn tất."
    # Keep this file in place so concurrent workers always lock the same inode.
    with (work / "worker.lock").open("a+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt

                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            if error.errno in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                raise ValueError(busy) from error
            raise

        # A file at the legacy directory path also blocks older workers from
        # creating running/pid, including writers delayed right after mkdir.
        marker = work / "running"
        if marker.is_symlink():
            raise ValueError("Không mở liên kết tệp.")
        if marker.is_dir():
            import psutil

            owner = marker / "pid"
            if owner.is_file() and not owner.is_symlink():
                with owner.open("rb") as stream:
                    raw = stream.read(11)
                if raw.isdigit() and len(raw) <= 10:
                    pid = int(raw)
                    if 0 < pid <= 0x7FFFFFFF and psutil.pid_exists(pid):
                        raise ValueError(busy)
                # An empty file might still be open in a legacy writer.
                if not raw and time.time() - owner.stat().st_mtime < 1:
                    raise ValueError(busy)
                owner.unlink()
            marker.rmdir()
        try:
            marker.touch(exist_ok=False)
        except FileExistsError:
            # An abrupt exit leaves only our empty file. Never remove a
            # directory just claimed by an older build or an unknown file.
            if not marker.is_file() or marker.stat().st_size:
                raise ValueError(busy)
        try:
            yield
        finally:
            marker.unlink()


def run(root, job=None, cache_dir=None, sources=None, phase="auto"):
    start = time.monotonic()
    step = Stages(start)
    try:
        return _run(root, job, cache_dir, sources, phase, start, False, step)
    except AccelerationError:
        progress("GPU gặp lỗi, thử lại bằng CPU", 1)
        return _run(root, job, cache_dir, sources, phase, start, True, step)


def _run(root, job, cache_dir, sources, phase, start, retry, step):
    step("Xác minh ảnh nguồn", 2)
    p, total, source_hash = inspect(root, sources)
    job = job or str(uuid.uuid4())
    if str(uuid.UUID(job)) != job:
        raise ValueError("Mã chạy không hợp lệ.")
    options = dict(p["profile"])
    if phase == "align":
        options.update(stage="align", outputs=[])
    elif phase in ("dem", "ortho"):
        if p["ref"]["mode"] == "relative":
            raise ValueError("Chọn GPS hoặc mốc đo trước khi tạo bản đồ.")
        outputs = ["cloud", "dsm", "dtm"]
        if phase == "ortho":
            outputs.append("ortho")
            if "mesh" in options["outputs"]:
                outputs.append("mesh")
        options.update(stage="full", outputs=outputs)
    elif phase != "auto":
        raise ValueError("Bước xử lý không hợp lệ.")
    cfg = settings(options)
    cfg["phase"] = phase
    # OpenMP reads OMP_NUM_THREADS once, when pycolmap loads just below (first run of the process).
    os.environ["OMP_NUM_THREADS"] = str(cfg["threads"])
    from alignment import align, locate, convert
    from products import process

    hw = cfg["acceleration"] = select(options.get("accelerator", "auto"), retry)
    if hw["reason"]:
        step(hw["reason"], 4)
    cv2.setNumThreads(cfg["threads"])
    # Threads follow free RAM, so they stay out of the key; 6 and 7 mark EXIF focal and GPS pairing.
    key = hashlib.sha256(
        json.dumps(
            [
                6 if hw["backend"] == "cpu" else [7, hw["backend"]],
                [f["sha256"] for f in p["photos"]],
                p["ref"]["focal"],
                cfg["side"],
                cfg["pairs"],
                cfg["mode"],
            ]
        ).encode()
    ).hexdigest()
    cache_dir = cache_dir or Path.home() / ".openviet-flycam" / "work"
    work = cache_dir / key
    work.mkdir(parents=True, exist_ok=True)
    with cache_lock(work):
        reserve = 128 * 2**20
        align_only = cfg["stage"] == "align"
        space(root, reserve if align_only else max(reserve, total))
        receipt = work / "model.json"
        model_dir = work / "aligned"
        model = cached_model(receipt, model_dir)
        resumed = model is not None
        space(work, reserve if resumed and align_only else max(reserve, total * 2))
        if resumed:
            hw["device"] = model.get("device", "CPU")
            step("Tiếp tục từ mô hình đã xác minh", 38)

        else:
            with tempfile.TemporaryDirectory(dir=work) as temp:
                stage = Path(temp) / "stage"
                stage.mkdir()
                model = align(p, root, stage, cfg, step, sources)
                model["device"] = hw["device"]
                if model_dir.exists():
                    shutil.rmtree(model_dir)
                stage.replace(model_dir)
                files = ["sparse.npy"] + [str(v["i"]) + ".png" for v in model["views"]]
                write(
                    receipt,
                    dict(
                        model=model,
                        checksums={name: digest(model_dir / name) for name in files},
                    ),
                )
        if not math.isfinite(model["error"]) or model["error"] < 0:
            raise ValueError("Không xác định được sai số chiếu lại. Kiểm tra độ phủ.")
        cfg.update(focalSource=model.get("focalSource"), pairing=model.get("pairing"))
        views = model["views"]
        step("Định vị và kiểm tra độc lập", 43)
        fit = locate(p, views, model_dir)
        failed = fit.get("passed") is False
        if failed:
            frame = dict(scale=1.0, rotation=np.eye(3).tolist(), offset=[0.0, 0.0, 0.0])
        else:
            frame = fit
        used = {v["i"] for v in views}
        sparse = np.load(model_dir / "sparse.npy", mmap_mode="r")
        sample = sparse[:: max(1, len(sparse) // 7000)]
        report = dict(
            version=1,
            id=job,
            project=p["id"],
            source=source_hash,
            name=p["name"],
            status="rejected" if failed else "complete",
            config=cfg,
            fit=fit,
            colmap=model["colmap"],
            registered=len(views),
            total=len(p["photos"]),
            unregistered=[i for i in range(len(p["photos"])) if i not in used],
            ties=model["ties"],
            pairs=model.get("pairs"),
            error=model["error"],
            resumed=resumed,
            cameras=[
                dict(index=v["i"], center=convert(v["c"], frame).tolist())
                for v in views
            ],
            points=np.column_stack((convert(sample[:, :3], frame), sample[:, 3:]))
            .round(6)
            .tolist(),
            warnings=[],
        )
        if fit.get("sampled"):
            report["warnings"].append(
                "Đã chọn 64 tia trải đều trên các ảnh cho mốc có nhiều dấu đo hơn. "
                + ", ".join(fit["sampled"])
            )
        if model["error"] > 2:
            report["warnings"].append(
                "Sai số chiếu lại trên 2 px. Kiểm tra hiệu chuẩn camera và vùng ảnh chồng phủ."
            )
        if failed:
            report["warnings"].append(
                "Điểm kiểm vượt ngưỡng. Chỉ hiển thị mô hình tương đối. Hãy đo lại mốc."
            )
        if fit["mode"] == "gps":
            report["warnings"].append(
                "GPS sơ bộ, chưa kiểm tra độc lập hoặc xác minh hệ cao."
            )
        if fit["mode"] == "relative":
            report["warnings"].append(
                "Hệ tương đối, không có đơn vị mét. Cần định vị để xuất bản đồ."
            )
        if report["unregistered"]:
            report["warnings"].append(
                "Có ảnh trùng, lỗi hoặc không căn được. Xem chỉ số ảnh trong báo cáo."
            )
        final = root / (job + ".ovresult")
        if final.exists():
            raise ValueError("Lần chạy đã có kết quả.")
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            dest = Path(tmp) / "results"
            dest.mkdir()
            if cfg["stage"] == "full" and not failed:
                # A separate staging directory keeps partial raster work out of the reusable alignment.
                with tempfile.TemporaryDirectory(dir=work) as scratch:
                    process(
                        views,
                        fit,
                        model_dir,
                        dest,
                        cfg,
                        step,
                        report,
                        Path(scratch),
                    )
                if (dest / "dtm.tif").exists():
                    report["warnings"].append(
                        "DTM ước tính từ bề mặt nhìn thấy, không đo được đất dưới tán kín."
                    )
            step("Kiểm tra toàn vẹn và đóng kết quả", 97)
            if inspect(root, sources)[2] != source_hash:
                raise ValueError("Dự án đã thay đổi khi xử lý.")
            report["files"] = {f.name: digest(f) for f in dest.iterdir()}
            now = time.monotonic()
            step.close(now)
            report["stages"] = list(step)
            report["seconds"] = round(now - start, 2)
            write(dest / "report.json", report)
            dest.rename(final)
        progress("Điểm kiểm không đạt" if failed else "Đã hoàn tất", 100)
        return final


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read() if "--linked" in sys.argv[3:] else None
        run(
            Path(sys.argv[1]).resolve(),
            sys.argv[2] if len(sys.argv) > 2 else None,
            sources=json.loads(raw) if raw else None,
            phase=next(
                (x[8:] for x in sys.argv[3:] if x.startswith("--phase=")), "auto"
            ),
        )
    except Exception as error:
        print(json.dumps(dict(error=str(error)[:600])), flush=True)
        sys.exit(1)
