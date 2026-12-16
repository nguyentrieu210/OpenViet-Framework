"""Compare the GIS development fixture with native QGIS in an offline container."""
import json
import math
import sys
from pathlib import Path

from osgeo import osr
from qgis.core import (Qgis, QgsApplication, QgsCoordinateReferenceSystem, QgsCoordinateTransformContext,
                       QgsDistanceArea, QgsPointXY)


def ref(code):
 s=osr.SpatialReference()
 s.ImportFromEPSG(code)
 s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
 return s
def project(code,point):
 s=ref(4326)
 t=ref(code)
 if code not in [4326,3857,32648,32649]:
  opt=osr.CoordinateTransformationOptions()
  operation="+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad +step +proj=cart +ellps=WGS84 +step +inv +proj=helmert +x=-191.90441429 +y=-39.30318279 +z=-111.45032835 +rx=-0.00928836 +ry=0.01975479 +rz=-0.00427372 +s=0.252906278 +convention=coordinate_frame +step +inv +proj=cart +ellps=WGS84 +step "+t.ExportToProj4().split("+towgs84")[0].split("+type=")[0]
  opt.SetOperation(operation)
  x,y,z=osr.CreateCoordinateTransformation(None,None,opt).TransformPoint(*point)
 else:
  x,y,z=osr.CoordinateTransformation(s,t).TransformPoint(*point)
 return x,y


def compare(row):
    mode = row["id"]
    plane = mode not in ("sphere", "wgs84")
    crs = int(mode) if plane else 4326
    area = QgsDistanceArea()
    area.setSourceCrs(QgsCoordinateReferenceSystem.fromEpsgId(crs), QgsCoordinateTransformContext())
    if mode == "sphere":
        assert area.setEllipsoid(6371008.8, 6371008.8)
    elif mode == "wgs84":
        assert area.setEllipsoid("WGS84")
    assert area.willUseEllipsoid() == (not plane)
    points = [QgsPointXY(*(project(crs, p) if plane else p)) for p in row["vertices"]]
    bearing = math.degrees(area.bearing(points[-2], points[-1]))
    values = [area.measureLine(points), area.measureLine(points + [points[0]]), area.measurePolygon(points)]
    errors = [abs(value - row[k]) for value, k in zip(values, ("open", "metres", "squareMetres"))]
    errors.append(abs(math.remainder(bearing - row["azimuth"], 360)))
    assert all(value <= limit for value, limit in zip(errors, (0.002, 0.002, 0.1, 0.000001))), (mode, errors)
    return errors


app = QgsApplication([], False)
app.initQgis()
samples = json.loads((Path(sys.argv[1]) / "measurements.json").read_text())
assert len(samples) == 21 and {s["id"] for s in samples} == {"sphere", "wgs84", "32648", "9210", "3857"}
for mode in sorted({s["id"] for s in samples}):
    errors = [compare(s) for s in samples if s["id"] == mode]
    print(Qgis.QGIS_VERSION, mode, len(errors), "max deltas m, m, m², degrees", list(map(max, zip(*errors))))
app.exitQgis()
