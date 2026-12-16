"""Local COLMAP provider, coordinate conversion and the OpenVietGIS kernel boundary."""

import json, os, subprocess, math
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
import cv2
import pycolmap as pc
from accelerator import cuda_run, match_opencl, AccelerationError
from rasterio.warp import transform

KERNEL = Path(
    os.environ.get(
        "FLYCAM_KERNEL", str(Path(__file__).with_name("ov-flycam-kernel.exe"))
    )
).resolve()


def kernel(payload, cwd):
    call = subprocess.run(
        [str(KERNEL)],
        cwd=cwd,
        input=json.dumps(payload, allow_nan=False),
        capture_output=True,
        text=True,
        encoding="utf8",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if call.returncode:
        raise ValueError("Kiểm tra mốc và hình học ảnh. " + call.stderr[-350:])
    return json.loads(call.stdout)


def camera_image(file):
    """Read the primary JPEG frame even in an MPF container."""
    with file.open("rb") as stream:
        if stream.read(2) != bytes((255, 216)):
            raise ValueError("Tệp không có đầu JPEG.")
    try:
        with Image.open(file) as im:
            if im.format in ("JPEG", "MPO"):
                im.seek(0)
                return ImageOps.exif_transpose(im).convert("RGB")
    except (OSError, SyntaxError, ValueError, TypeError, KeyError, IndexError):
        pass
    # Some camera metadata cannot be parsed by the first decoder. Read bytes
    # via pathlib to handle Unicode Windows paths, and leave the original intact.
    try:
        mat = cv2.imdecode(np.frombuffer(file.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    except cv2.error as error:
        raise ValueError("Lỗi giải mã JPEG.") from error
    if mat is None:
        raise ValueError("Lỗi giải mã JPEG.")
    return Image.fromarray(cv2.cvtColor(mat, cv2.COLOR_BGR2RGB))


def align(project, source, work, profile, progress, sources=None):
    pc.logging.minloglevel = pc.logging.WARNING
    images = work / "input"
    images.mkdir()
    unique = set()
    size = None
    broken = duplicates = 0
    seen = set()
    for i, photo in enumerate(project["photos"]):
        if photo["sha256"] in seen:
            duplicates += 1
            continue
        seen.add(photo["sha256"])
        try:
            file = (
                Path(sources[i])
                if sources is not None
                else source / "images" / f"{i}.jpg"
            )
            progress(
                f"Đọc ảnh {i + 1}/{len(project['photos'])}",
                3 + int(8 * i / len(project["photos"])),
            )
            img = camera_image(file)
        except (OSError, ValueError):
            broken += 1
            continue
        if size and size != img.size:
            raise ValueError("Tách các ảnh khác kích thước thành nhóm cùng camera.")
        size = img.size
        img.thumbnail((profile["side"], profile["side"]), Image.Resampling.LANCZOS)
        w, h = img.size
        img.save(images / f"{i:09d}.jpg", quality=97)
        unique.add(photo["sha256"])
    if not unique and broken:
        raise ValueError(
            f"Không giải mã được {broken} ảnh. Kiểm tra tệp JPEG gốc và quyền đọc thư mục ảnh."
        )
    if len(unique) < 3:
        raise ValueError(
            f"Dùng được {len(unique)}/{len(project['photos'])} ảnh, "
            f"{duplicates} trùng, {broken} không đọc được. "
            f"Cần thêm {3 - len(unique)} ảnh JPEG khác nhau chụp cùng khu vực."
        )
    scale = [w / size[0], h / size[1]]
    threads = profile["threads"]
    db = str(work / "matches.db")
    focal = project["ref"]["focal"]
    reader = pc.ImageReaderOptions()
    if focal:
        if not (0.1 * size[0] < focal < 20 * size[0]):
            raise ValueError("Tiêu cự pixel không phù hợp.")
        reader.camera_params = ",".join(
            map(str, [focal * scale[0], focal * scale[1], w / 2, h / 2])
        )
    options = pc.FeatureExtractionOptions()
    options.num_threads = threads
    options.max_image_size = profile["side"]
    options.use_gpu = False
    options.sift.max_num_features = 8192 if profile["mode"] != "low" else 4096
    hardware = profile.get("acceleration", {})
    backend = hardware.get("backend", "cpu")
    try:
        progress("Tìm đặc trưng · " + hardware.get("extraction", "CPU"), 12)
        if backend == "cuda":
            params = (
                ["--ImageReader.camera_params", reader.camera_params] if focal else []
            )
            cuda_run(
                "feature_extractor",
                db,
                threads,
                "--image_path",
                str(images),
                "--ImageReader.single_camera",
                "1",
                "--ImageReader.camera_model",
                "PINHOLE" if focal else "SIMPLE_RADIAL",
                "--SiftExtraction.max_image_size",
                str(profile["side"]),
                "--SiftExtraction.max_num_features",
                str(options.sift.max_num_features),
                *params,
            )
        else:
            pc.extract_features(
                db,
                str(images),
                camera_mode=pc.CameraMode.SINGLE,
                camera_model="PINHOLE" if focal else "SIMPLE_RADIAL",
                reader_options=reader,
                extraction_options=options,
                device=pc.Device.cpu,
            )
        progress("Ghép cặp ảnh · " + hardware.get("matching", "CPU"), 23)
        if backend in ("cuda", "hybrid"):
            cuda_run(
                "sequential_matcher"
                if profile["pairs"] == "sequence"
                else "exhaustive_matcher",
                db,
                threads,
            )
        elif backend == "opencl":
            match_opencl(db, profile["pairs"])
        else:
            matching = pc.FeatureMatchingOptions()
            matching.num_threads = threads
            matching.use_gpu = False
            if profile["pairs"] == "sequence":
                pairs = pc.SequentialPairingOptions()
                pairs.num_threads = threads
                pc.match_sequential(
                    db,
                    matching_options=matching,
                    pairing_options=pairs,
                    device=pc.Device.cpu,
                )
            else:
                pc.match_exhaustive(db, matching_options=matching, device=pc.Device.cpu)
    except (OSError, subprocess.SubprocessError, RuntimeError) as exc:
        if backend == "cpu":
            raise
        raise AccelerationError() from exc
    progress("Căn ảnh và bình sai", 35)
    opts = pc.IncrementalPipelineOptions()
    opts.random_seed = 42
    opts.num_threads = threads
    opts.ba_refine_focal_length = not focal
    opts.ba_refine_extra_params = not focal
    opts.min_model_size = 3
    opts.mapper.init_min_tri_angle = 4.0
    opts.mapper.init_min_num_inliers = 35
    opts.mapper.abs_pose_min_num_inliers = 20
    out = work / "models"
    out.mkdir()
    models = pc.incremental_mapping(db, str(images), str(out), options=opts)
    if not models and backend != "cpu":
        raise AccelerationError()
    if not models:
        raise ValueError(
            "Không ghép được ảnh. Chọn các ảnh liên tiếp có cùng chi tiết mặt đất hoặc thử ghép tất cả cặp trong Nâng cao."
        )
    model = max(models.values(), key=lambda m: m.num_reg_images())
    if model.num_reg_images() < 3 or model.num_points3D() < 10:
        if backend != "cpu":
            raise AccelerationError()
        raise ValueError("Chưa đủ camera hoặc điểm liên kết. Bổ sung ảnh chồng phủ.")
    views = []
    for image in sorted(model.images.values(), key=lambda im: im.name):
        i = int(Path(image.name).stem)
        cam = model.cameras[image.camera_id]
        k = cam.calibration_matrix()
        d = [0.0, 0.0, 0.0, 0.0]
        if not focal:
            d[0] = float(cam.params[-1])
        # COLMAP pixel centres start at 0.5, OpenCV at 0.
        k[0, 2] -= 0.5
        k[1, 2] -= 0.5
        pose = image.cam_from_world()
        rgb = cv2.imread(str(images / image.name))
        fixed = cv2.undistort(rgb, k, np.array(d))
        cv2.imwrite(str(work / f"{i}.png"), fixed)
        views.append(
            dict(
                i=i,
                r=pose.rotation.matrix().tolist(),
                c=image.projection_center().tolist(),
                k=[k[0, 0], k[1, 1], k[0, 2], k[1, 2]],
                w=w,
                h=h,
                d=d,
                scale=scale,
            )
        )
    xyz = np.array([list(p.xyz) + list(p.color) for p in model.points3D.values()])
    np.save(work / "sparse.npy", xyz)
    return dict(
        views=views,
        ties=len(xyz),
        error=model.compute_mean_reprojection_error(),
        colmap=pc.__version__,
    )


def matrix(v):
    fx, fy, x, y = v["k"]
    return np.array([[fx, 0, x], [0, fy, y], [0, 0, 1]], float)


def locate(project, views, work):
    ref = project["ref"]
    mode = ref["mode"]
    if mode == "relative":
        return dict(
            mode=mode,
            scale=1.0,
            rotation=np.eye(3).tolist(),
            offset=[0, 0, 0],
            epsg=None,
        )
    if mode == "gps":
        fixes = []
        for j, v in enumerate(views):
            pos = project["photos"][v["i"]].get("position")
            if pos and "altitude" in pos:
                x, y, z = (pos[k] for k in ("longitude", "latitude", "altitude"))
                if not (-180 <= x <= 180 and -80 <= y <= 84 and math.isfinite(z)):
                    raise ValueError("GPS ngoài miền UTM.")
                fixes.append((j, x, y, z))
        if len(fixes) < 3:
            raise ValueError("Cần 3 tâm ảnh GPS có độ cao hoặc chọn hệ tương đối.")
        _, lon, lat, _ = fixes[0]
        epsg = (32600 if lat >= 0 else 32700) + min(60, int((lon + 180) // 6) + 1)
        e, n = transform(4326, epsg, [q[1] for q in fixes], [q[2] for q in fixes])
        gps = [[q[0], [e[k], n[k], q[3]]] for k, q in enumerate(fixes)]
        fit = kernel(dict(views=views, gps=gps), work)
        return dict(mode=mode, epsg=epsg, height="EXIF · chưa xác minh hệ cao", **fit)
    epsg = ref["epsg"]
    if (
        mode != "gcp"
        or epsg // 100 not in (326, 327)
        or not 1 <= epsg % 100 <= 60
        or not ref["height"].strip()
    ):
        raise ValueError("Chọn WGS84/UTM và khai báo hệ cao.")
    ids = {v["i"]: j for j, v in enumerate(views)}
    marks = []
    sampled = []
    for mark in project["marks"]:
        obs = []
        for i, x, y in mark["observations"]:
            if i not in ids:
                continue
            v = views[ids[i]]
            k = matrix(v)
            pixel = (np.array([x, y], float) * v["scale"] - 0.5).reshape(1, 1, 2)
            u, vv = cv2.undistortPoints(pixel, k, np.array(v["d"]), P=k).ravel()
            obs.append([ids[i], float(u), float(vv)])
        if len(obs) < 2:
            raise ValueError(f"Mốc {mark['id']} cần được đo trên hai ảnh đã căn.")
        # The bounded Rust triangulator uses at most 64 rays per mark. Sample
        # across the sequence and disclose the selection without dropping files.
        if len(obs) > 64:
            sampled.append(mark["id"])
            obs = [obs[k] for k in np.linspace(0, len(obs) - 1, 64, dtype=int)]
        marks.append(dict(mark, observations=obs))
    if not marks:
        raise ValueError("Cần mốc khống chế và điểm kiểm.")
    fit = kernel(dict(views=views, marks=marks), work)
    return dict(mode=mode, epsg=epsg, height=ref["height"], sampled=sampled, **fit)


def convert(points, fit):
    return (
        np.asarray(points) @ np.array(fit["rotation"]).T * fit["scale"] + fit["offset"]
    )
