"""Independent DEV fixture and round-trip checks. Run under QGIS Python, offline."""
import json
import sys
from pathlib import Path

from osgeo import ogr, osr
from qgis.core import QgsApplication, QgsVectorLayer, QgsWkbTypes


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


if __name__ == "__main__":
    app = QgsApplication([], False)
    app.initQgis()
    try:
        compare(Path(sys.argv[1]))
        generate(Path(sys.argv[2]))
    finally:
        app.exitQgis()
