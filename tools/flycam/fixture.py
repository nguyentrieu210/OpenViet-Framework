"""Generate calibrated pinhole views of a textured stepped landscape in metres."""

import json
import hashlib
import uuid
import sys
from pathlib import Path
import numpy as np
import cv2


def make(root, blank=False, route=None):
    root = Path(root)
    (root / "images").mkdir(parents=True)
    rng = np.random.default_rng(230)
    w, h, f = 800, 600, 720
    # Texture sampled at a fixed world position on each horizontal plane.
    tex = rng.integers(0, 256, (1800, 2400, 3), np.uint8)
    tex = cv2.GaussianBlur(tex, (5, 5), 1.1)
    for _ in range(9500):
        cv2.circle(
            tex,
            tuple(rng.integers([0, 0], [2400, 1800])),
            int(rng.integers(2, 10)),
            tuple(map(int, rng.integers(0, 256, 3))),
            -1,
        )
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    xx = (xx + 0.5 - w / 2) / f
    yy = (h / 2 - yy - 0.5) / f
    planes = [
        (-100, -100, 100, 100, 0),
        (-18, -10, -5, 4, 3),
        (3, 1, 15, 13, 5),
        (-4, -14, 13, -6, 2),
    ]
    marks = [
        dict(
            id=f"M{i}",
            role="control" if i < 5 else "check",
            xyz=[500000 + x, 1200000 + y, 50 + z],
            observations=[],
        )
        for i, (x, y, z) in enumerate(
            [
                (-13, -6, 3),
                (9, 6, 5),
                (-9, 8, 0),
                (7, -10, 2),
                (-1, 1, 0),
                (0, 8, 0),
                (7, -2, 0),
            ]
        )
    ]
    photos = []
    for i, (cx, cy) in enumerate(
        route or [(-8, -5), (0, -5), (8, -5), (8, 4), (0, 4), (-8, 4), (-5, 0), (5, 0)]
    ):
        cz = 40 + (i % 3) * 1.3
        img = np.zeros((h, w, 3), np.uint8)
        for x0, y0, x1, y1, z in planes:
            x = cx + xx * (cz - z)
            y = cy + yy * (cz - z)
            mask = (x >= x0) & (x <= x1) & (y >= y0) & (y <= y1)
            sample = cv2.remap(tex, 1200 + x * 18, 900 - y * 18, cv2.INTER_LINEAR)
            img[mask] = sample[mask]
        if blank:
            img[:] = i * 10
        b = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 96])[1].tobytes()
        (root / "images" / f"{i}.jpg").write_bytes(b)
        photos.append(
            dict(name=f"DJI_{i:04}.jpg", sha256=hashlib.sha256(b).hexdigest())
        )
        for mark in marks:
            x, y, z = mark["xyz"]
            u = (x - 500000 - cx) * f / (cz + 50 - z) + w / 2
            v = (cy - (y - 1200000)) * f / (cz + 50 - z) + h / 2
            if 3 < u < w - 3 and 3 < v < h - 3:
                mark["observations"].append([i, u, v])
    project = dict(
        version=1,
        id=str(uuid.uuid4()),
        name="Đồi mẫu",
        profile=dict(
            mode="low",
            pairs="all",
            stage="full",
            outputs=["cloud", "ortho", "dsm", "dtm", "mesh"],
        ),
        ref=dict(mode="gcp", epsg=32648, height="Mốc thử 50 m", focal=f),
        marks=marks,
        photos=photos,
    )
    (root / "project.json").write_text(json.dumps(project), encoding="utf8")
    return project


if __name__ == "__main__":
    make(sys.argv[1])


def large(root, count=72):
    """72 high-resolution views of the known scene with individual sensor noise."""
    cv2.setNumThreads(1)
    route = [
        ((i % 9 if (i // 9) % 2 == 0 else 8 - i % 9) * 4 - 16, (i // 9) * 4 - 14)
        for i in range(count)
    ]
    p = make(root, route=route)
    p.update(marks=[], photos=[])
    p["ref"].update(mode="relative", focal=3600)
    p["profile"].update(stage="align", pairs="sequence")
    rng = np.random.default_rng(300)
    total = 0
    for i in range(count):
        x = cv2.resize(
            cv2.imread(str(root / "images" / f"{i}.jpg")),
            (4000, 3000),
            interpolation=cv2.INTER_CUBIC,
        )
        noise = rng.integers(-11, 12, x.shape, dtype=np.int16)
        img = np.clip(x + noise, 0, 255).astype("u1")
        data = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 98])[1].tobytes()
        total += len(data)
        (root / "images" / f"{i}.jpg").write_bytes(data)
        p["photos"].append(
            dict(name=f"View{i}.jpg", sha256=hashlib.sha256(data).hexdigest())
        )
    (root / "project.json").write_text(json.dumps(p), encoding="utf8")
    print(len(p["photos"]), total, flush=True)
