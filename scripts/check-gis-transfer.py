"""Independent DEV fixture and round-trip checks. Run under QGIS Python, offline."""
import json
import sys
from pathlib import Path

from osgeo import ogr, osr
from qgis.core import QgsApplication, QgsGeometry, QgsVariantUtils, QgsVectorLayer, QgsWkbTypes


def generate(path):
    ogr.UseExceptions()
    osr.UseExceptions()
    if path.exists():
        raise FileExistsError(path)
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(path))
    for name, kind, crs, wkt in [
        ("moc", ogr.wkbPoint, 4326, "POINT (106 10)"),
        ("duong", ogr.wkbLineString, 3857, "LINESTRING (1 1, 2 2)"),
        ("cao", ogr.wkbPoint25D, 4326, "POINT Z (106 10 11)"),
        ("ly_trinh", ogr.wkbPointM, 4326, "POINT M (106 10 12)"),
    ]:
        ref = osr.SpatialReference()
        ref.ImportFromEPSG(crs)
        layer = ds.CreateLayer(name, ref, kind, options=["SPATIAL_INDEX=NO"])
        for key, t in (("ovg_feature_id", ogr.OFTString), ("Mã điểm", ogr.OFTString),
                       ("ghi_chu", ogr.OFTString), ("so_thua", ogr.OFTInteger)):
            layer.CreateField(ogr.FieldDefn(key, t))
        feature = ogr.Feature(layer.GetLayerDefn())
        feature.SetField("ovg_feature_id", "OV-75")
        feature.SetField("Mã điểm", "Thửa Đất")
        feature.SetField("so_thua", 17)
        feature.SetFieldNull(feature.GetFieldIndex("ghi_chu"))
        feature.SetGeometry(ogr.CreateGeometryFromWkt(wkt))
        assert layer.CreateFeature(feature) == 0
        feature = layer = None
    ds = None
    for name, dims in (("moc", (False, False)), ("duong", (False, False)),
                       ("cao", (True, False)), ("ly_trinh", (False, True))):
        layer = QgsVectorLayer(f"{path}|layername={name}", name, "ogr")
        assert layer.isValid() and layer.featureCount() == 1
        t = layer.wkbType()
        assert (QgsWkbTypes.hasZ(t), QgsWkbTypes.hasM(t)) == dims
        print(name, QgsWkbTypes.displayString(t), layer.crs().authid())


def compare(base):
    # Provider FIDs are not stable across formats. Use the portable ID column.
    expected = json.loads(base.with_suffix(".geojson").read_text())["features"][0]
    reference = None
    for ext, key in (("geojson", "id"), ("gpkg", "ovg_feature_id"), ("zip", "OVG_FID")):
        uri = str(base.with_suffix("." + ext))
        layer = QgsVectorLayer(("/vsizip/" if ext == "zip" else "") + uri, ext, "ogr")
        assert layer.isValid() and layer.featureCount() == 1
        assert layer.crs().authid() == "EPSG:4326"
        f = next(layer.getFeatures())
        assert f[key] == expected["id"], (ext, f.fields().names())
        assert f["NAME" if ext == "zip" else "name"] == expected["properties"]["name"]
        assert not QgsWkbTypes.hasZ(f.geometry().wkbType())
        assert not QgsWkbTypes.hasM(f.geometry().wkbType())
        if reference is None:
            reference = f.geometry()
        assert reference.isGeosEqual(f.geometry())
        print(ext, "name, stable ID, geometry, XY and CRS match")


def text(folder):
    """Read the browser CSV, KML, GPX and DXF exports written by OUTPUT-07 through QGIS providers."""
    shape = lambda g: QgsGeometry.fromWkt(ogr.CreateGeometryFromJson(json.dumps(g)).ExportToIsoWkt())
    for kind, rows in json.loads((folder / "export.json").read_text()).items():
        want = {r["id"]: r for r in rows}
        for ext in ("csv", "kml", "gpx", "dxf"):
            path = folder / f"export-{kind}.{ext}"
            if not path.exists():
                assert ext == "gpx" and kind == "Polygon"
                continue
            if ext == "csv":
                # CSV carries no CRS. The reader is told EPSG:4326, as the export dialog states.
                layer = QgsVectorLayer(f"file://{path}?type=csv&wktField=_wkt&detectTypes=yes&crs=EPSG:4326", ext, "delimitedtext")
            else:
                part = {"Point": "waypoints", "LineString": "tracks"}.get(kind) if ext == "gpx" else None
                layer = QgsVectorLayer(str(path) + (f"|layername={part}" if part else ""), ext, "ogr")
            assert layer.isValid(), path
            assert not QgsWkbTypes.hasM(layer.wkbType())
            features = list(layer.getFeatures())
            if ext == "dxf":
                # DXF has no attributes or CRS. Polygon rings arrive as closed lines.
                assert not layer.crs().isValid() and not QgsWkbTypes.hasZ(layer.wkbType()), path
                got = QgsGeometry.unaryUnion([f.geometry() for f in features])
                expected = [shape(r["geometry"]) for r in rows]
                if kind == "Polygon":
                    expected = [QgsGeometry(g.constGet().boundary()) for g in expected]
                assert got.isGeosEqual(QgsGeometry.unaryUnion(expected)), path
                print(kind, ext, len(features), "entities, XY, geometry matches")
                continue
            assert len(features) == len(rows) and layer.crs().authid() == "EPSG:4326", path
            for f in features:
                key = {"csv": "_id", "kml": "_id"}.get(ext)
                r = want[f[key]] if key else next(r for r in rows if r["properties"]["name"] == f["name"])
                name = r["properties"]["name"]
                if ext == "csv" and name[:1] in "=+-@":
                    name = "'" + name  # Spreadsheet formula guard.
                assert f["Name" if ext == "kml" else "name"] == name, (path, f.attributes())
                assert f.geometry().isGeosEqual(shape(r["geometry"])), path
                note = r["properties"]["ghi_chu"]
                if ext == "csv":
                    assert layer.fields().field("so").isNumeric() and f["so"] == r["properties"]["so"]
                    assert QgsVariantUtils.isNull(f["ghi_chu"]) if note is None else f["ghi_chu"] == note
                if ext == "kml":
                    # KML ExtendedData is untyped text. Null is written as an empty value.
                    assert f["so"] == str(r["properties"]["so"]) and f["ghi_chu"] == (note or "")
            print(kind, ext, len(features), "features,", "name" if ext == "gpx" else "ID, name",
                  "and geometry match in", layer.crs().authid())


if __name__ == "__main__":
    app = QgsApplication([], False)
    app.initQgis()
    try:
        if sys.argv[1] == "--text":
            text(Path(sys.argv[2]))
        else:
            compare(Path(sys.argv[1]))
            generate(Path(sys.argv[2]))
    finally:
        app.exitQgis()
