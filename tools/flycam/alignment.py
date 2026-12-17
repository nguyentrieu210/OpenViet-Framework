"""Local COLMAP provider, coordinate conversion and the OpenVietGIS kernel boundary."""

import json, os, subprocess, math
from concurrent.futures import ThreadPoolExecutor
from itertools import combinations
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
import cv2
import pycolmap as pc
from accelerator import cuda_run, match_opencl, AccelerationError
from rasterio.warp import transform
from scipy.optimize import least_squares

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
    return read_photo(file)[0]


def read_photo(file, side=0):
    """camera_image plus the upright full size and the EXIF FocalLengthIn35mmFilm (0 when
    absent). With side, JPEG DCT scaling decodes only what a side-px thumbnail needs."""
    with file.open("rb") as stream:
        if stream.read(2) != bytes((255, 216)):
            raise ValueError("Tệp không có đầu JPEG.")
    try:
        with Image.open(file) as im:
            if im.format in ("JPEG", "MPO"):
                im.seek(0)
                exif = im.getexif()
                full = im.size[::-1] if exif.get(0x0112) in (5, 6, 7, 8) else im.size
                f35 = exif.get_ifd(0x8769).get(0xA405) or 0
                k = side / max(im.size)
                # The 1/2, 1/4, 1/8 scales keep the pixel grid exact only when they divide the size.
                if 0 < k < 1 and im.size[0] % 8 == 0 == im.size[1] % 8:
                    im.draft("RGB", (math.ceil(im.size[0] * k), math.ceil(im.size[1] * k)))
                return ImageOps.exif_transpose(im).convert("RGB"), full, float(f35)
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
    img = Image.fromarray(cv2.cvtColor(mat, cv2.COLOR_BGR2RGB))
    return img, img.size, 0.0


def align(project, source, work, profile, progress, sources=None):
    pc.logging.minloglevel = pc.logging.WARNING
    images = work / "input"
    images.mkdir()
    unique = set()
    size = None
    broken = duplicates = 0
    seen = set()
    todo = []
    for i, photo in enumerate(project["photos"]):
        if photo["sha256"] in seen:
            duplicates += 1
            continue
        seen.add(photo["sha256"])
        todo.append(i)

    def load(i):
        file = Path(sources[i]) if sources is not None else source / "images" / f"{i}.jpg"
        try:
            img, full, f35 = read_photo(file, profile["side"])
        except (OSError, ValueError):
            return None
        img.thumbnail((profile["side"], profile["side"]), Image.Resampling.LANCZOS)
        img.save(images / f"{i:09d}.jpg", quality=97)
        return img.size, full, f35

    focal35 = []
    progress(f"Đọc ảnh 0/{len(project['photos'])}", 3)
    # Pillow decodes, resizes and encodes outside the GIL; map keeps the photo order.
    with ThreadPoolExecutor(profile["threads"]) as pool:
        for i, done in zip(todo, pool.map(load, todo)):
            progress(
                f"Đọc ảnh {i + 1}/{len(project['photos'])}",
                3 + int(8 * i / len(project["photos"])),
            )
            if done is None:
                broken += 1
                continue
            (w, h), full, f35 = done
            if size and size != full:
                raise ValueError("Tách các ảnh khác kích thước thành nhóm cùng camera.")
            size = full
            if f35 > 0:
                focal35.append(f35)
            unique.add(project["photos"][i]["sha256"])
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
    source_of_focal = "user" if focal else "estimated"
    if focal:
        if not (0.1 * size[0] < focal < 20 * size[0]):
            raise ValueError("Tiêu cự pixel không phù hợp.")
        reader.camera_params = ",".join(
            map(str, [focal * scale[0], focal * scale[1], w / 2, h / 2])
        )
    elif focal35:
        # The re-encoded copies carry no EXIF, so pass the 35 mm prior as the SIMPLE_RADIAL start.
        reader.camera_params = f"{exif_focal(np.median(focal35), w, h)},{w / 2},{h / 2},0"
        source_of_focal = "exif"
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
                ["--ImageReader.camera_params", reader.camera_params]
                if reader.camera_params
                else []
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
        pairing = profile["pairs"]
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
            if pairing == "sequence" and gps_priors(project, db):
                pairing = "gps"
                # k = 10 nearest on the ground, then the 2 next photos (pairs already matched are skipped).
                near = pc.SpatialPairingOptions(
                    max_num_neighbors=10, min_num_neighbors=10, ignore_z=True
                )
                near.num_threads = threads
                pc.match_spatial(
                    db, matching_options=matching, pairing_options=near, device=pc.Device.cpu
                )
                pairs = pc.SequentialPairingOptions(overlap=2, quadratic_overlap=False)
                pairs.num_threads = threads
                pc.match_sequential(
                    db,
                    matching_options=matching,
                    pairing_options=pairs,
                    device=pc.Device.cpu,
                )
            elif pairing == "sequence":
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
    with pc.Database.open(db) as conn:
        matched = conn.num_matched_image_pairs()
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
        focalSource=source_of_focal,
        pairing=pairing,
        pairs=matched,
    )


def exif_focal(f35, w, h):
    """FocalLengthIn35mmFilm to pixels by the diagonal (43.27 mm for a 36 x 24 mm frame)."""
    return f35 * math.hypot(w, h) / 43.27


def gps_priors(project, db):
    """Store UTM photo positions as pose priors when at least 80% of photos have GPS."""
    def lonlat(photo):
        try:
            x, y = float(photo["position"]["longitude"]), float(photo["position"]["latitude"])
        except (TypeError, KeyError, ValueError):
            return None
        return (x, y) if abs(x) <= 180 and -80 <= y <= 84 else None

    fixes = {i: q for i, p in enumerate(project["photos"]) if (q := lonlat(p))}
    # Distinct fixes, so a receiver stuck on one position keeps the sequence pairs.
    if len(set(fixes.values())) < 0.8 * len(project["photos"]):
        return False
    lon, lat = next(iter(fixes.values()))
    epsg = (32600 if lat >= 0 else 32700) + min(60, int((lon + 180) // 6) + 1)
    e, n = transform(4326, epsg, [q[0] for q in fixes.values()], [q[1] for q in fixes.values()])
    where = {i: (e[k], n[k]) for k, i in enumerate(fixes)}
    with pc.Database.open(db) as conn:
        for image in conn.read_all_images():
            i = int(Path(image.name).stem)
            if i in where:
                prior = pc.PosePrior(np.array([*where[i], 0.0]), pc.PosePriorCoordinateSystem.CARTESIAN)
                conn.write_pose_prior(image.image_id, prior)
    return True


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
        delta = convert([views[j]["c"] for j, _ in gps], fit) - [p for _, p in gps]
        cameras = [
            dict(index=views[j]["i"], **dict(zip(("dx", "dy", "dz"), d.round(4).tolist())))
            for (j, _), d in zip(gps, delta)
        ]
        return dict(
            mode=mode, epsg=epsg, height="EXIF · chưa xác minh hệ cao", cameras=cameras, **fit
        )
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
    markers = []
    for m in marks:
        point, rays = triangulate(m["observations"], views)
        d = convert(point, fit) - m["xyz"]
        markers.append(
            dict(
                id=m["id"],
                role=m["role"],
                **dict(zip(("dx", "dy", "dz"), d.round(4).tolist())),
                rays=rays,
            )
        )
    return dict(
        mode=mode, epsg=epsg, height=ref["height"], sampled=sampled, markers=markers, **fit
    )


def triangulate(obs, views, limit=3.0, hypotheses=2016):
    """ovg-processing gcp::triangulate with the policy in src/main.rs (2 views, 1 degree, 3 px,
    2016 pairs): the ray pair with most inliers, then refit and refine on pixels until the inliers
    settle. fit.markers must show the point and ray count the kernel used, without a bad click."""
    r, c, k = (np.array([views[j][n] for j, _, _ in obs], float) for n in "rck")
    px = np.array([[u, v] for _, u, v in obs], float)
    d = np.einsum("nji,nj->ni", r, np.c_[(px - k[:, 2:]) / k[:, :2], np.ones(len(obs))])
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    cos = math.cos(math.radians(1))

    def error(x, ids):
        q = np.einsum("nij,nj->ni", r[ids], x - c[ids])
        return k[ids, :2] * q[:, :2] / q[:, 2:] + k[ids, 2:] - px[ids], q[:, 2]

    def score(x):
        e, z = error(x, slice(None))
        e = np.linalg.norm(e, axis=1)
        ok = (z > 1e-9) & (e <= limit)
        return np.flatnonzero(ok).tolist(), float(((e[ok] / limit) ** 2).sum())

    def intersect(ids):
        p = np.eye(3) - np.einsum("ni,nj->nij", d[ids], d[ids])
        return np.linalg.solve(p.sum(0), np.einsum("nij,nj->i", p, c[ids]))

    def spread(ids):
        return len(ids) >= 2 and bool((np.abs(d[ids] @ d[ids].T) <= cos).any())

    best = None
    pairs = sorted((abs(d[i] @ d[j]), i, j) for i, j in combinations(range(len(obs)), 2))
    for angle, i, j in pairs[:hypotheses]:
        if angle > cos:
            break
        ids, cost = score(intersect([i, j]))
        if spread(ids) and (best is None or (len(ids), -cost) > (len(best[0]), -best[1])):
            best = ids, cost
    ids = best and best[0]
    for _ in range(8):
        if not ids:
            break
        x = least_squares(lambda x: error(x, ids)[0].ravel(), intersect(ids), method="lm").x
        ids, old = score(x)[0], ids
        if ids == old:
            return x, len(ids)
        ids = ids if spread(ids) else None
    raise ValueError("Tia của mốc không hội tụ.")


def convert(points, fit):
    return (
        np.asarray(points) @ np.array(fit["rotation"]).T * fit["scale"] + fit["offset"]
    )
