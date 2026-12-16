"""Run with PyQGIS in an offline dev container on the STYLE-06 synthetic files."""
from pathlib import Path
import sys

from qgis.core import QgsApplication, QgsVectorLayer, Qgis

POINTS = ["circle", "square", "diamond", "triangle", "star", "cross", "x"]
LINES = {
    "solid": "", "dot": "2;4", "dash": "8;6", "long-dash": "16;6",
    "dash-dot": "8;4;2;4", "dash-dot-dot": "8;4;2;4;2;4",
}
FILLS = {
    "none": ("no", None, 0), "solid": ("solid", None, 0),
    "horizontal": ("horizontal", "line", 90), "vertical": ("vertical", "line", 0),
    "diagonal-up": ("b_diagonal", "line", 45), "diagonal-down": ("f_diagonal", "line", 135),
    "cross": ("cross", "cross", 0), "diagonal-cross": ("diagonal_x", "cross2", 0),
}


def inspect_layer(folder, geom, key, ext):
    path = folder / f"{geom}-{key}.{ext}"
    assert path.is_file() and not path.is_symlink(), path
    layer = QgsVectorLayer(geom + "?crs=EPSG:4326", "test", "memory")
    qml = ext == "qml"
    result = layer.loadNamedStyle(str(path)) if qml else layer.loadSldStyle(str(path))
    assert result[-1] and layer.renderer().type() == "singleSymbol", (path, result)
    part = layer.renderer().symbol().symbolLayer(0)
    props = part.properties()
    if geom == "Point":
        expected = "cross2" if key == "x" else key
        rotate = not qml and key == "diamond"
        assert props["name"] == ("square" if rotate else expected), (path, props)
        assert float(props["angle"]) == (45 if rotate else 0), (path, props)
    elif geom == "LineString":
        if qml and key == "long-dash":
            assert props["use_custom_dash"] == "1", path
            lengths = [float(v) * 96 / 25.4 for v in props["customdash"].split(";")]
            assert len(lengths) == 2 and abs(lengths[0]-16) < .01 and abs(lengths[1]-6) < .01, path
        elif qml or key == "solid":
            assert props["line_style"] == key.replace("-", " "), (path, props)
        else:
            assert props["use_custom_dash"] == "1" and props["customdash"] == LINES[key], (path, props)
    else:
        brush, mark, angle = FILLS[key]
        if not qml and mark:
            assert part.layerType() == "PointPatternFill", path
            item = part.subSymbol().symbolLayer(0).properties()
            assert item["name"] == mark and float(item["angle"]) == angle, (path, item)
        elif not qml and key == "none":
            assert part.layerType() == "SimpleLine", path
        else:
            assert props["style"] == brush, (path, props)


def check(folder):
    if not __debug__:
        raise RuntimeError("Enable assertions to compare QGIS symbols")
    for geom, keys in [("Point", POINTS), ("LineString", LINES), ("Polygon", FILLS)]:
        for key in keys:
            for ext in ["qml", "sld"]:
                inspect_layer(folder, geom, key, ext)
        print(Qgis.QGIS_VERSION, geom, 2 * len(keys), "style checks passed")


if __name__ == "__main__":
    app = QgsApplication([], False)
    app.initQgis()
    try:
        check(Path(sys.argv[1]))
    finally:
        app.exitQgis()
