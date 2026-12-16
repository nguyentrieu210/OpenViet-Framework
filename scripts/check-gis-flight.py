"""Check only output from fixture-gis-flight.py in an offline PyQGIS container."""
import hashlib
import json
import math
import statistics
import sys
import uuid
from pathlib import Path

from qgis.core import QgsApplication, Qgis, QgsPointXY, QgsRasterLayer


def read(folder):
    return json.loads((folder / "report.json").read_text(encoding="utf8"))


def height(layer, x, y):
    # Use the median in a small neighbourhood on the same known horizontal plane.
    step = layer.rasterUnitsPerPixelX()
    values = []
    for dx in range(-2, 3):
        for dy in range(-2, 3):
            point = QgsPointXY(x + dx * step, y + dy * step)
            value, ok = layer.dataProvider().sample(point, 1)
            if ok and math.isfinite(value):
                values.append(value)
    assert len(values) >= 5, (layer.name(), x, y, values)
    return statistics.median(values)


def compare(base):
    root = base / "survey.ovfly"
    marks = json.loads((root / "project.json").read_text())["marks"]
    assert [m["role"] for m in marks] == ["control"] * 5 + ["check"] * 2
    runs = json.loads((base / "runs.json").read_text())
    assert len(runs) == 2
    for name in runs:
        assert name == str(uuid.UUID(name.removesuffix(".ovresult"))) + ".ovresult"
    good, bad = [root / name for name in runs]
    report, rejected = read(good), read(bad)
    fit, shifted = report["fit"], rejected["fit"]
    assert report["status"] == "complete" and fit["passed"] and fit["mode"] == "gcp"
    assert report["registered"] == report["total"] == 8 and report["ties"] > 100
    assert report["error"] < 2 and report["coverage"] > .5
    assert fit["epsg"] == 32648 and fit["height"] == "Mốc thử 50 m"
    assert max(fit["xy"], fit["z"]) < .5
    assert rejected["status"] == "rejected" and not shifted["passed"] and rejected["resumed"]
    assert not rejected["files"] and set(bad.iterdir()) == {bad / "report.json"}
    for k in ("scale", "offset", "rotation"):
        assert fit[k] == shifted[k]
    assert [r["id"] for r in fit["residuals"]] == [r["id"] for r in shifted["residuals"]] == ["M5", "M6"]
    for a, b in zip(fit["residuals"], shifted["residuals"]):
        expected = [-5, 0, 0] if a["id"] == "M6" else [0, 0, 0]
        assert math.dist([v-u for u, v in zip(a["delta_m"], b["delta_m"])], expected) < 1e-6
    assert shifted["xy"] > 3
    print("QGIS", Qgis.QGIS_VERSION, "ties", report["ties"], "RMSE (m)", fit["xy"], fit["z"], "shifted", shifted["xy"])
    grid = report["grid"]
    layers = {}
    for filename in ("ortho.tif", "dsm.tif", "dtm.tif", "model.obj", "texture.png", "cloud.ply"):
        with (good / filename).open("rb") as data:
            assert hashlib.file_digest(data, "sha256").hexdigest() == report["files"][filename]
        if not filename.endswith(".tif"):
            continue
        layer = QgsRasterLayer(str(good / filename), filename, "gdal")
        assert layer.isValid() and layer.crs().authid() == "EPSG:32648"
        assert layer.bandCount() == (4 if filename == "ortho.tif" else 1)
        assert [layer.width(), layer.height()] == [grid["width"], grid["height"]]
        extent = layer.extent()
        assert abs(extent.xMinimum()-grid["left"]) < 1e-6 and abs(extent.yMaximum()-grid["top"]) < 1e-6
        assert max(abs(size-grid["gsd"]) for size in (layer.rasterUnitsPerPixelX(), layer.rasterUnitsPerPixelY())) < 1e-8
        layers[filename] = layer
    print("EPSG:32648", grid)
    vertices, faces = [], 0
    with (good / "model.obj").open() as mesh:
        for line in mesh:
            if line.startswith("v "):
                x,y,z = map(float,line.split()[1:])
                assert math.isfinite(z) and extent.contains(QgsPointXY(x,y))
                vertices.append((x,y,z))
            elif line.startswith("f "):
                ids = [int(pair.split("/")[0]) for pair in line.split()[1:]]
                assert len(set(ids)) == len(ids) == 3 and min(ids) >= 1 and max(ids) <= len(vertices)
                faces += 1
    assert faces == report["faces"] > 0
    print("OBJ vertices and triangles", len(vertices), faces)
    for mark in marks:
        x,y,z = mark["xyz"]
        alpha, ok = layers["ortho.tif"].dataProvider().sample(QgsPointXY(x,y), 4)
        assert ok and alpha > 0
        surface = height(layers["dsm.tif"], x, y)
        terrain = height(layers["dtm.tif"], x, y)
        distance, vertex = min((math.hypot(u-x,v-y),w) for u,v,w in vertices)
        print(mark["id"], "expected",z,"DSM",surface,"DTM",terrain,"mesh",distance,vertex)
        assert abs(surface-z) < .5 and distance < .5 and abs(vertex-z) < .5
        if mark["role"] == "check":
            assert abs(terrain-z) < .5
    print("Flight control complete")


app = QgsApplication([], False)
app.initQgis()
compare(Path(sys.argv[1]))
app.exitQgis()
