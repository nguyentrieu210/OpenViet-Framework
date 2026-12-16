"""Static S3 map publication. Credentials enter only via the local stdin pipe."""

import base64, hashlib, io, json, math, re, sys
from pathlib import Path
from urllib.parse import urlsplit
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
import rasterio as rio
from rasterio.warp import transform_bounds, reproject, Resampling
from rasterio.transform import from_origin
import numpy as np
from PIL import Image

HALF = math.pi * 6378137


def sha(data):
    return hashlib.sha256(data).hexdigest()


def event(**data):
    print(json.dumps(data), flush=True)


def secure(url):
    p = urlsplit(url)
    if (
        p.scheme != "https"
        or not p.hostname
        or p.username
        or p.password
        or p.query
        or p.fragment
    ):
        raise ValueError("Cần địa chỉ HTTPS không có khóa hoặc tham số.")
    return url.rstrip("/")


def client(settings):
    endpoint = secure(settings["endpoint"]) if settings.get("endpoint") else None
    if not settings.get("access") or not settings.get("secret"):
        raise ValueError("Thiếu khóa S3.")
    return boto3.client(
        "s3",
        region_name=settings["region"],
        endpoint_url=endpoint,
        aws_access_key_id=settings["access"],
        aws_secret_access_key=settings["secret"],
        aws_session_token=settings.get("token") or None,
        config=Config(
            signature_version="s3v4",
            request_checksum_calculation="when_required",
            connect_timeout=10,
            read_timeout=45,
            retries={"max_attempts": 3},
            s3={"addressing_style": "path" if settings.get("pathStyle") else "virtual"},
        ),
    )


def head(store, bucket, key):
    try:
        return store.head_object(Bucket=bucket, Key=key)
    except ClientError as e:
        if e.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
            return None
        raise


def put(store, bucket, key, data, mime, live=False, previous=None):
    digest = sha(data)
    old = previous if live else head(store, bucket, key)
    if (
        old
        and old["Metadata"].get("sha256") == digest
        and old["ContentLength"] == len(data)
    ):
        return False
    if old and not live:
        raise ValueError("Nội dung bản đồ đã thay đổi trên kho. Chọn tiền tố khác.")
    cond = {"IfMatch": old["ETag"]} if old else {"IfNoneMatch": "*"}
    store.put_object(
        Bucket=bucket,
        Key=key,
        Body=data,
        ContentType=mime,
        ContentMD5=base64.b64encode(
            hashlib.md5(data, usedforsecurity=False).digest()
        ).decode(),
        CacheControl="no-cache" if live else "public,max-age=31536000,immutable",
        Metadata={"sha256": digest, "publisher": "openviet-flycam"},
        **cond,
    )
    info = head(store, bucket, key)
    if (
        not info
        or info["ContentLength"] != len(data)
        or info["Metadata"].get("sha256") != digest
    ):
        raise ValueError("Không kiểm tra được tệp đã tải.")
    return True


def publish(root, settings, store=None, notify=event):
    report = json.loads((root / "report.json").read_text(encoding="utf8"))
    file = root / "ortho.tif"
    if (
        report["status"] != "complete"
        or not report["fit"].get("epsg")
        or report["fit"].get("passed") is False
    ):
        raise ValueError(
            "Chỉ xuất bản ảnh trực giao đã định vị và không trượt điểm kiểm."
        )
    with file.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    if report["files"].get(file.name) != digest:
        raise ValueError("Bình đồ đã thay đổi.")
    bucket = settings["bucket"]
    prefix = settings["prefix"].strip("/")
    base = secure(settings["web"])
    if not re.fullmatch("[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket) or not all(
        re.fullmatch("[A-Za-z0-9_-]+", part) for part in prefix.split("/")
    ):
        raise ValueError("Kiểm tra bucket và tiền tố thư mục riêng của bản đồ.")
    zmin, zmax, quality = [int(settings[k]) for k in ("minZoom", "maxZoom", "quality")]
    if not 0 <= zmin <= zmax <= 24 or not 1 <= quality <= 100:
        raise ValueError("Kiểm tra mức zoom 0–24 và chất lượng 1–100.")
    version = sha(f"2:{digest}:{zmin}:{zmax}:{quality}".encode())
    sub = "maps/" + version + "/"
    store = store or client(settings)
    current = prefix + "/index.html"
    previous = head(store, bucket, current)
    if previous and previous["Metadata"].get("publisher") != "openviet-flycam":
        raise ValueError("Đã có trang web khác tại đích. Hãy chọn tiền tố riêng.")
    template = Path(__file__).with_name("viewer.html").read_text(encoding="utf8")
    uploaded = reused = 0
    with rio.open(file) as src:
        if not src.crs or src.crs.to_epsg() != report["fit"]["epsg"] or src.count != 4:
            raise ValueError("Kiểm tra hệ tọa độ và kênh trong suốt.")
        l, b, r, t = transform_bounds(src.crs, 3857, *src.bounds)
        bounds = transform_bounds(src.crs, 4326, *src.bounds)
        if not (-HALF <= l < r <= HALF and -HALF <= b < t <= HALF):
            raise ValueError("Ngoài miền Web Mercator.")
        plans = []
        for z in range(zmin, zmax + 1):
            span = 2 * HALF / (2**z)
            xs = range(math.floor((l + HALF) / span), math.ceil((r + HALF) / span))
            ys = range(math.floor((HALF - t) / span), math.ceil((HALF - b) / span))
            plans.append((z, span, xs, ys))
        total = sum(len(xs) * len(ys) for z, span, xs, ys in plans)
        for z, span, xs, ys in plans:
            for x in xs:
                for y in ys:
                    tile = np.zeros((4, 256, 256), dtype="uint8")
                    reproject(
                        rio.band(src, [1, 2, 3, 4]),
                        tile,
                        dst_crs="EPSG:3857",
                        dst_transform=from_origin(
                            x * span - HALF, HALF - y * span, span / 256, span / 256
                        ),
                        resampling=Resampling.bilinear,
                        src_alpha=4,
                        dst_alpha=4,
                    )
                    buf = io.BytesIO()
                    Image.fromarray(tile.transpose(1, 2, 0)).save(
                        buf, format="WEBP", quality=quality
                    )
                    key = f"{prefix}/{sub}{z}/{x}/{y}.webp"
                    if put(store, bucket, key, buf.getvalue(), "image/webp"):
                        uploaded += 1
                    else:
                        reused += 1
                    done = uploaded + reused
                    notify(
                        label=f"WebP lên S3 · {done}/{total}",
                        percent=int(98 * done / total),
                    )
    metadata = dict(
        ranges={
            str(z): [xs.start, ys.start, xs.stop, ys.stop] for z, span, xs, ys in plans
        },
        bounds=bounds,
        minzoom=zmin,
        maxzoom=zmax,
        format="webp",
        scheme="xyz",
        center=[((l + r) / 2 + HALF) / (2 * HALF), (HALF - (b + t) / 2) / (2 * HALF)],
        tiles=["{z}/{x}/{y}.webp"],
    )
    body = json.dumps(metadata, separators=(",", ":")).encode()
    put(store, bucket, prefix + "/" + sub + "map.json", body, "application/json")
    metadata["tiles"] = [sub + "{z}/{x}/{y}.webp"]
    page = template.replace("/*CONFIG*/", json.dumps(metadata)).encode()
    put(store, bucket, current, page, "text/html; charset=utf-8", True, previous)
    result = dict(
        url=base + "/" + current, uploaded=uploaded, reused=reused, version=version
    )
    notify(label="Đã ghi S3 · chưa xác minh truy cập web", percent=100, **result)
    return result


if __name__ == "__main__":
    try:
        publish(Path(sys.argv[1]), json.load(sys.stdin))
    except ClientError as e:
        event(
            error="S3 từ chối yêu cầu. Kiểm tra quyền, cấu hình hoặc thay đổi đồng thời. HTTP "
            + str(e.response["ResponseMetadata"]["HTTPStatusCode"])
        )
        sys.exit(1)
    except ValueError as e:
        event(error=str(e) if type(e) is ValueError else "Dữ liệu không hợp lệ.")
        sys.exit(1)
    except Exception:
        event(error="Không thể hoàn tất. Kiểm tra mạng, đích S3, tệp nguồn và thử lại.")
        sys.exit(1)
