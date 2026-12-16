import io
import json
import tempfile
from pathlib import Path
from unittest import TestCase
import numpy as np
import rasterio
from PIL import Image
from botocore.exceptions import ClientError
from publish import publish, sha


def error(status):
    return ClientError(
        {
            "Error": {"Code": str(status)},
            "ResponseMetadata": {"HTTPStatusCode": status},
        },
        "PutObject",
    )


class Store:
    def __init__(self):
        self.files = {}
        self.fail = None
        self.conflict = False

    def head_object(self, Bucket, Key):
        if Key not in self.files:
            raise error(404)
        item = self.files[Key]
        return dict(
            ETag=sha(item["Body"]),
            ContentLength=len(item["Body"]),
            Metadata=item["Metadata"],
        )

    def put_object(self, Bucket, Key, **payload):
        if self.fail and self.fail in Key:
            raise error(403)
        if self.conflict and Key.endswith("index.html"):
            raise error(412)
        if (
            "IfMatch" in payload
            and self.head_object(Bucket, Key)["ETag"] != payload["IfMatch"]
        ):
            raise error(412)
        if "IfNoneMatch" in payload and Key in self.files:
            raise error(412)
        self.files[Key] = payload


class Web(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = Store()
        self.settings = dict(
            bucket="mock-upload",
            prefix="v1/field",
            web="https://field.invalid",
            minZoom=17,
            maxZoom=19,
            quality=91,
        )
        data = np.zeros((4, 200, 300), dtype="uint8")
        data[:, 25:175, 50:250] = np.array([21, 139, 62, 255])[:, None, None]
        path = self.root / "ortho.tif"
        with rasterio.open(
            path,
            "w",
            driver="GTiff",
            width=300,
            height=200,
            count=4,
            dtype="uint8",
            crs="EPSG:32648",
            transform=rasterio.transform.from_origin(500000, 1200000, 0.3, 0.3),
        ) as out:
            out.write(data)
        self.report = dict(
            status="complete",
            fit=dict(epsg=32648, passed=True),
            files={"ortho.tif": sha(path.read_bytes())},
        )
        self.write()

    def write(self):
        (self.root / "report.json").write_text(json.dumps(self.report))

    def send(self):
        return publish(self.root, self.settings, self.store, lambda **kw: None)

    def test_tiles(self):
        first = self.send()
        self.assertEqual(first["url"], "https://field.invalid/v1/field/index.html")
        levels = set()
        transparency = green = 0
        for name, item in self.store.files.items():
            self.assertTrue(name.endswith((".webp", "map.json", "index.html")))
            if name.endswith(".webp"):
                levels.add(int(name.split("/")[-3]))
                im = Image.open(io.BytesIO(item["Body"]))
                self.assertEqual(im.format, "WEBP")
                self.assertEqual(im.size, (256, 256))
                a = np.asarray(im.convert("RGBA"))
                transparency += int((a[:, :, 3] == 0).sum())
                green += int(
                    (
                        (a[:, :, 3] == 255) & (np.abs(a[:, :, 1].astype(int) - 139) < 6)
                    ).sum()
                )
            if name.endswith("map.json"):
                meta = json.loads(item["Body"])
                self.assertAlmostEqual(meta["bounds"][0], 105.0, places=5)
        self.assertEqual(levels, {17, 18, 19})
        self.assertGreater(transparency, 10)
        self.assertGreater(green, 100)
        second = self.send()
        self.assertEqual(second["uploaded"], 0)
        self.assertEqual(second["reused"], first["uploaded"])

    def test_failure_and_retry(self):
        self.send()
        old = self.store.files["v1/field/index.html"]
        self.settings["quality"] = 75
        self.store.fail = "/18/"
        with self.assertRaises(ClientError):
            self.send()
        self.assertIs(self.store.files["v1/field/index.html"], old)
        self.store.fail = None
        self.store.conflict = True
        with self.assertRaises(ClientError):
            self.send()
        self.assertIs(self.store.files["v1/field/index.html"], old)
        self.store.conflict = False
        self.assertGreater(self.send()["reused"], 0)

    def test_preserve_unrelated_page(self):
        key = "v1/field/index.html"
        self.store.files[key] = dict(Body=b"original", Metadata={})
        with self.assertRaises(ValueError):
            self.send()
        self.assertEqual(self.store.files[key]["Body"], b"original")

    def test_refuse(self):
        for key, value in [
            ("prefix", "../private"),
            ("web", "http://bad.invalid"),
            ("quality", 0),
        ]:
            saved = self.settings[key]
            self.settings[key] = value
            with self.assertRaises(ValueError):
                self.send()
            self.settings[key] = saved
        self.report["fit"]["passed"] = False
        self.write()
        with self.assertRaises(ValueError):
            self.send()
        self.assertEqual(self.store.files, {})
