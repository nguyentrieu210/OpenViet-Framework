"""CPU stereo in bounded pairs. Store intermediate points on disk, rasterize by tile."""

import math, os, shutil
import hashlib
from concurrent.futures import ThreadPoolExecutor
import cv2
import numpy as np
import rasterio as rio
import rasterio.shutil
from rasterio.fill import fillnodata
from rasterio.transform import from_origin
from scipy import ndimage
from scipy.spatial import cKDTree
from scipy.ndimage import median_filter
from PIL import Image
from alignment import convert, kernel, matrix
from profiles import space

NODATA = -9999.0


def fill_holes(z, reach=8):
    """Interpolate NoData holes enclosed by data when every cell is within `reach` cells
    of data. Larger holes and NoData connected to the raster edge stay NoData."""
    empty = z == NODATA
    labels, count = ndimage.label(empty)
    if not count:
        return z
    far = ndimage.maximum(
        ndimage.distance_transform_edt(empty), labels, np.arange(1, count + 1)
    )
    keep = np.r_[True, far > reach]
    keep[np.r_[labels[0], labels[-1], labels[:, 0], labels[:, -1]]] = True
    holes = ~keep[labels]
    if not holes.any():
        return z
    # The conic search must reach the far side of an elongated hole; 3x3 smoothing
    # passes relax the inverse-distance fill toward a plane (5x5 hole: 14 to 0.1 mm).
    # fillnodata writes into its input, so it gets a copy.
    filled = fillnodata(
        z.copy(),
        mask=(~empty).astype("u1"),
        max_search_distance=4 * reach,
        smoothing_iterations=20,
    )
    return np.where(holes, filled, z)


def fits_stereo_window(extent, start, count):
    # SGBM reserves max(start+count,0) on one side, max(-start,0)
    # on the other. The reverse pass starts at 1-start-count.
    reserved = max(count, start + count, 1 - start)
    return 0 < count < extent * 0.7 and extent - reserved > 5


def stereo(a, b, work, sparse):
    ra, rb = np.array(a["r"]), np.array(b["r"])
    r = rb @ ra.T
    t = rb @ (np.array(a["c"]) - b["c"])
    k1, k2 = matrix(a), matrix(b)
    size = a["w"], a["h"]
    r1, r2, p1, p2, q, _, _ = cv2.stereoRectify(
        k1, None, k2, None, size, r, t, alpha=-1
    )
    if not np.isfinite(q).all() or p1[0, 0] <= 0:
        return
    vertical = abs(p2[1, 3]) > abs(p2[0, 3])
    axis = int(vertical)
    z = ((sparse - a["c"]) @ (r1 @ ra).T)[:, 2]
    z = z[z > 0]
    if len(z) < 10:
        return
    estimated = -p2[axis, 3] / z
    low, high = np.percentile(estimated, [1, 99])
    pixel_extent = size[axis]
    if abs(low) > pixel_extent * 0.85:
        return
    d0 = math.floor(low - max(6, abs(low) * 0.12))
    count = math.ceil((high + max(6, abs(high) * 0.12) - d0) / 16) * 16
    if not fits_stereo_window(pixel_extent, d0, count):
        return

    def rect(v, k, rv, p):
        maps = cv2.initUndistortRectifyMap(k, None, rv, p, size, cv2.CV_32FC1)
        im = cv2.imread(str(work / f"{v['i']}.png"))
        fixed = cv2.remap(im, *maps, cv2.INTER_LINEAR)
        return np.ascontiguousarray(fixed.transpose(1, 0, 2)) if vertical else fixed

    left, right = rect(a, k1, r1, p1), rect(b, k2, r2, p2)
    g1, g2 = [cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) for img in (left, right)]

    def disparity(x, y, start):
        matcher = cv2.StereoSGBM_create(
            start,
            count,
            5,
            P1=200,
            P2=800,
            uniquenessRatio=10,
            speckleWindowSize=75,
            speckleRange=2,
            disp12MaxDiff=1,
            mode=cv2.STEREO_SGBM_MODE_SGBM_3WAY,
        )
        return matcher.compute(x, y).astype("f") / 16

    d = disparity(g1, g2, d0)
    reverse = disparity(g2, g1, -d0 - count + 1)
    y, x = np.indices(d.shape, dtype=np.int32)
    xp = np.rint(x - d).astype(np.int32)
    valid = (d > d0 - 1) & (xp >= 0) & (xp < d.shape[1]) & (g1 > 0)
    valid &= np.abs(d + reverse[y, xp.clip(0, d.shape[1] - 1)]) <= 1
    if vertical:
        d, valid, left = d.T, valid.T, left.transpose(1, 0, 2)
    xyz = cv2.reprojectImageTo3D(d, q)
    near, far = np.percentile(z, [0.5, 99.5])
    valid &= (
        (xyz[:, :, 2] > near * 0.85)
        & (xyz[:, :, 2] < far * 1.15)
        & np.isfinite(xyz).all(axis=2)
    )
    if valid.sum() < 100:
        return
    # The float32 points of reprojectImageTo3D and their float64 rotation into the model:
    # depth() rebuilds the old float64 points bit for bit, so DSM cells cannot move.
    return xyz[valid], left[valid, ::-1], r1 @ ra


def dense(views, work, progress):
    sparse = np.load(work / "sparse.npy")[:, :3]
    centers = np.array([v["c"] for v in views])
    tree = cKDTree(centers)
    pairs = set()
    for i, c in enumerate(centers):
        neighbors = tree.query(c, k=min(10, len(views)))[1][1:]

        def rank(j):
            dx, dy, dz = np.abs(np.array(views[i]["r"]) @ (centers[j] - c))
            return np.linalg.norm(centers[j] - c) + min(dx, dy) + 4 * dz

        for j in sorted(neighbors, key=rank)[:2]:
            pair = tuple(sorted((i, int(j))))
            if pair not in pairs:
                pairs.add(pair)
    cache = work / "depth"
    cache.mkdir(exist_ok=True)

    def build(pair):
        a, b = pair
        # Older builds read {a}-{b}.npz as absolute points and {a}-{b}.f32.npz as offsets
        # from the camera centre: rectified blocks never take those names.
        path = cache / f"{a}-{b}.r32.npz"
        signature = path.with_suffix(".sha256")
        if path.is_file() and signature.is_file():
            # A partial or non-ASCII receipt invalidates just this pair.
            with signature.open("rb") as receipt:
                expected = receipt.read(65)
            if len(expected) == 64:
                with path.open("rb") as f:
                    actual = hashlib.file_digest(f, "sha256").hexdigest()
                if actual.encode("ascii") == expected:
                    return
        path.unlink(missing_ok=True)
        result = stereo(views[a], views[b], work, sparse)
        if result is None:
            return
        # 15 instead of 27 bytes a point.
        xyz, rgb, rotation = result
        temp = cache / f"{a}-{b}.r32.next.npz"
        np.savez(
            temp,
            xyz=xyz,
            rgb=rgb,
            rotation=rotation,
            origin=np.asarray(views[a]["c"], float),
        )
        temp.replace(path)
        with path.open("rb") as f:
            digest = hashlib.file_digest(f, "sha256").hexdigest()
        receipt = cache / f"{a}-{b}.r32.next"
        receipt.write_text(digest)
        receipt.replace(signature)

    # SGBM and numpy release the GIL, so pairs overlap in threads.
    todo = sorted(pairs)
    progress(f"Chiều sâu · cặp 0/{len(todo)}", 45)
    with ThreadPoolExecutor(max(1, min(4, (os.cpu_count() or 1) // 2))) as pool:
        for seq, _ in enumerate(pool.map(build, todo)):
            progress(
                f"Chiều sâu · cặp {seq + 1}/{len(todo)}",
                45 + int(25 * (seq + 1) / len(todo)),
            )
    paths = [
        cache / f"{a}-{b}.r32.npz"
        for a, b in sorted(pairs)
        if (cache / f"{a}-{b}.r32.npz").is_file()
    ]
    if not paths:
        raise ValueError(
            "Không tạo được chiều sâu. Kiểm tra đường bay và độ chồng phủ."
        )
    return paths


def depth(block):
    """Absolute float64 points of a cached pair, by the same expression as before the cache."""
    return block["xyz"].astype(float) @ block["rotation"] + block["origin"]


def process(views, fit, work, dest, profile, progress, report, scratch):
    paths = dense(views, work, progress)
    outputs = profile["outputs"]
    sample = []
    count = 0
    for path in paths:
        with np.load(path) as block:
            xyz = depth(block)
            count += len(xyz)
            step = max(1, len(xyz) // max(10, 30000 // len(paths)))
            sample.append(
                np.column_stack((convert(xyz[::step], fit), block["rgb"][::step]))
            )
    report["dense"] = count
    preview = np.concatenate(sample)
    report["points"] = (
        preview[:: max(1, math.ceil(len(preview) / 12000))].round(6).tolist()
    )
    if "cloud" in outputs:
        space(dest, count * 27)
        with (dest / "cloud.ply").open("wb") as f:
            f.write(
                f"""ply
format binary_little_endian 1.0
element vertex {count}
property double x
property double y
property double z
property uchar red
property uchar green
property uchar blue
end_header
""".encode()
            )
            for path in paths:
                with np.load(path) as part:
                    xyz = convert(depth(part), fit)
                    packed = np.empty(
                        len(xyz), dtype=[("xyz", "<f8", 3), ("rgb", "u1", 3)]
                    )
                    packed["xyz"] = xyz
                    packed["rgb"] = part["rgb"]
                    packed.tofile(f)
    if not fit["epsg"] or not set(outputs) - {"cloud"}:
        return
    rot = np.array(fit["rotation"])
    cameras = [
        dict(v, c=convert(v["c"], fit).tolist(), r=(np.array(v["r"]) @ rot.T).tolist())
        for v in views
    ]
    xy = preview[:, :2]
    bottom, top = np.percentile(xy, [0.05, 99.95], axis=0)
    z = np.median(preview[:, 2])
    scale = np.median([abs(v["c"][2] - z) / v["k"][0] for v in cameras])
    gsd = (
        scale
        * {"low": 3.0, "balanced": 2.0, "high": 1.25, "custom": 1.5}[profile["mode"]]
    )
    if not np.isfinite(gsd) or gsd <= 0:
        raise ValueError("Không suy được kích thước ô. Kiểm tra hệ cao.")
    w, h = map(int, np.ceil((top - bottom) / gsd) + 1)
    if min(w, h) < 2:
        raise ValueError("Vùng phủ quá nhỏ.")
    area = w * h
    space(dest, area * 180 + count * 16)
    space(scratch, area * 12 + len(views) * views[0]["w"] * views[0]["h"] * 3)
    x0, y0 = bottom[0], top[1]
    tile = profile["tile"]
    report["grid"] = dict(left=x0, top=y0, gsd=gsd, width=w, height=h)
    bins = scratch / "bins"
    bins.mkdir()
    step = tile - 1
    cols, rows = math.ceil(w / step), math.ceil(h / step)
    progress("Lập chỉ mục bề mặt", 71)
    for path in paths:
        with np.load(path) as block:
            pts = convert(depth(block), fit)
        x = np.floor((pts[:, 0] - x0) / gsd).astype("i8")
        y = np.floor((y0 - pts[:, 1]) / gsd).astype("i8")
        ok = (x >= 0) & (x < w) & (y >= 0) & (y < h)
        x, y, zs = x[ok], y[ok], pts[ok, 2]
        ids = (y // step) * cols + x // step
        order = np.argsort(ids)
        for group in np.split(order, np.flatnonzero(np.diff(ids[order])) + 1):
            if len(group):
                with (bins / f"{ids[group[0]]}.bin").open("ab") as f:
                    np.column_stack((x[group], y[group], zs[group])).astype(
                        "<f8"
                    ).tofile(f)
    from contextlib import ExitStack

    with ExitStack() as stack:
        layers = {}
        for name in ("dsm", "dtm", "ortho"):
            if name not in outputs and not (name == "ortho" and "mesh" in outputs):
                continue
            color = name == "ortho"
            # Tiles land in scratch; results get a Cloud Optimized copy at the end.
            layers[name] = stack.enter_context(
                rio.open(
                    scratch / f"{name}.tif",
                    "w",
                    driver="GTiff",
                    width=w,
                    height=h,
                    count=4 if color else 1,
                    dtype="uint8" if color else "float32",
                    nodata=None if color else NODATA,
                    tiled=True,
                    BIGTIFF="IF_SAFER",
                    crs=f"EPSG:{fit['epsg']}",
                    transform=from_origin(x0, y0, gsd, gsd),
                )
            )
            layers[name].update_tags(
                VERTICAL_REFERENCE=fit["height"], SOURCE=fit["mode"]
            )
            if color:
                layers[name].colorinterp = tuple(
                    getattr(rio.enums.ColorInterp, c)
                    for c in ["red", "green", "blue", "alpha"]
                )
        obj = None
        if "mesh" in outputs:
            obj = stack.enter_context((dest / "model.obj").open("w", encoding="ascii"))
            obj.write("mtllib model.mtl\nusemtl surface\n")
            (dest / "model.mtl").write_text(
                "newmtl surface\nKd 1 1 1\nmap_Kd texture.png\n"
            )
        vertices = faces = covered = 0
        tree = cKDTree([v["c"][:2] for v in cameras])
        for row in range(rows):
            for col in range(cols):
                index = row * cols + col
                progress(
                    f"Bề mặt · ô {index + 1}/{rows * cols}",
                    73 + int(21 * index / (rows * cols)),
                )
                ox, oy = col * step, row * step
                tw, th = min(tile, w - ox), min(tile, h - oy)
                if tw < 2 or th < 2:
                    continue
                upper = np.full((th, tw), -np.inf, "f")
                lower = np.full_like(upper, np.inf)
                for r in range(row, min(rows, row + 2)):
                    for c in range(col, min(cols, col + 2)):
                        path = bins / f"{r * cols + c}.bin"
                        if not path.exists():
                            continue
                        with path.open("rb") as f:
                            while True:
                                p = np.fromfile(f, "<f8", count=3 * 100000).reshape(
                                    -1, 3
                                )
                                if len(p) == 0:
                                    break
                                x, y = (
                                    p[:, 0].astype(int) - ox,
                                    p[:, 1].astype(int) - oy,
                                )
                                valid = (x >= 0) & (x < tw) & (y >= 0) & (y < th)
                                idx = y[valid], x[valid]
                                np.maximum.at(upper, idx, p[valid, 2])
                                np.minimum.at(lower, idx, p[valid, 2])
                upper[~np.isfinite(upper)] = np.nan
                lower[~np.isfinite(lower)] = np.nan
                missing = np.isnan(upper)
                upper = median_filter(upper, 3)
                upper[missing] = np.nan
                lower = median_filter(lower, 3)
                lower[missing] = np.nan
                upper.astype("<f4").tofile(scratch / "surface.bin")
                lower.astype("<f4").tofile(scratch / "lower.bin")
                x1, y1 = x0 + ox * gsd, y0 - oy * gsd
                slots = max(
                    1,
                    int(
                        profile["memoryMiB"]
                        * 2**20
                        * 0.28
                        / (views[0]["w"] * views[0]["h"] * 3)
                    ),
                )
                selected = [
                    cameras[j]
                    for j in np.atleast_1d(
                        tree.query(
                            [x1 + tw * gsd / 2, y1 - th * gsd / 2],
                            k=min(len(cameras), slots, 16),
                        )[1]
                    )
                ]
                # Raw RGB per camera, staged once per job and shared by later tiles.
                for v in selected:
                    raw = scratch / f"{v['i']}.rgb"
                    if not raw.exists():
                        image = cv2.imread(str(work / f"{v['i']}.png"))
                        image[:, :, ::-1].copy().tofile(raw)
                stats = kernel(
                    dict(
                        views=selected,
                        grid=[x1, y1, gsd, tw, th],
                        threads=profile["threads"],
                        # The kernel writes the OBJ text of the tile (same text as np.savetxt).
                        obj=[x0, y0, w * gsd, h * gsd, vertices + 1] if obj else None,
                    ),
                    scratch,
                )
                rgba = np.fromfile(scratch / "ortho.rgba", "u1").reshape(th, tw, 4)
                covered += np.count_nonzero(
                    rgba[
                        : th if oy + th == h else step,
                        : tw if ox + tw == w else step,
                        3,
                    ]
                )
                ground = np.fromfile(scratch / "ground.bin", "<f4").reshape(th, tw)
                for name, data in [
                    ("dsm", np.where(np.isfinite(upper), upper, NODATA)[None]),
                    ("dtm", np.where(np.isfinite(ground), ground, NODATA)[None]),
                    ("ortho", rgba.transpose(2, 0, 1)),
                ]:
                    if name in layers:
                        layers[name].write(
                            data, window=rio.windows.Window(ox, oy, tw, th)
                        )
                if obj:
                    # Text mode on both sides keeps the CRLF line ends of Windows.
                    with (scratch / "mesh.obj").open(encoding="ascii") as part:
                        shutil.copyfileobj(part, obj, 1 << 20)
                    vertices += stats["vertices"]
                    faces += stats["faces"]
        report.update(faces=faces, coverage=covered / area)
        if "ortho" in layers and not covered:
            raise ValueError("Không có vùng ảnh phủ bề mặt.")
        if obj and not faces:
            raise ValueError("Không đủ điểm để tạo mặt.")
    shutil.rmtree(bins)
    for name, layer in layers.items():
        if name != "ortho":
            # shortcut: whole-band fill in RAM; window it once grids outgrow the budget.
            if area * 32 > profile["memoryMiB"] * 2**20:
                report["warnings"].append(f"Lưới quá lớn, chưa lấp lỗ {name.upper()}.")
            else:
                with rio.open(layer.name, "r+") as ds:
                    z = ds.read(1)
                    before = np.count_nonzero(z != NODATA) / area
                    z = fill_holes(z)
                    ds.write(z, 1)
                after = np.count_nonzero(z != NODATA) / area
                report[name + "Coverage"] = [before, after]
        if name in outputs:
            rasterio.shutil.copy(
                layer.name,
                dest / f"{name}.tif",
                driver="COG",
                compress="deflate",
                blocksize=256,
                bigtiff="IF_SAFER",
            )
        with rio.open(layer.name) as ds:
            factor = min(1.0, 1600 / max(w, h))
            data = ds.read(
                out_shape=(
                    ds.count,
                    max(1, round(h * factor)),
                    max(1, round(w * factor)),
                )
            )
            if name == "ortho":
                img = Image.fromarray(data.transpose(1, 2, 0))
                if obj:
                    img.save(dest / "texture.png")
                if name in outputs:
                    img.save(dest / "ortho.png")
            else:
                z = data[0]
                valid = z != NODATA
                if not valid.any():
                    raise ValueError(f"Không có cao độ hợp lệ cho {name}.")
                lo, hi = np.percentile(z[valid], [1, 99])
                norm = ((z - lo) / max(0.001, hi - lo)).clip(0, 1)
                rgb = cv2.applyColorMap(
                    (norm * 255).astype("u1"), cv2.COLORMAP_VIRIDIS
                )[:, :, ::-1]
                Image.fromarray(np.dstack((rgb, valid.astype("u1") * 255))).save(
                    dest / f"{name}.png"
                )
                report[name + "Range"] = [float(lo), float(hi)]
