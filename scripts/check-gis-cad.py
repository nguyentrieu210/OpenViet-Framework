"""PyQGIS 3.44 projected CAD reference for EDIT-07. Disposable offscreen profile."""
from qgis.core import QgsApplication, QgsPoint, QgsPointXY, QgsGeometryUtils
from qgis.core import QgsGeometry, QgsSnappingUtils, QgsMapSettings, QgsRectangle
from qgis.core import QgsCoordinateReferenceSystem, Qgis
from qgis.core import QgsCadUtils
from qgis.PyQt.QtCore import QSize
import math

app = QgsApplication([], True)
app.initQgis()
print(Qgis.QGIS_VERSION)
utils = QgsSnappingUtils()
settings = QgsMapSettings()
settings.setDestinationCrs(QgsCoordinateReferenceSystem("EPSG:3857"))
settings.setExtent(QgsRectangle(-1000, -1000, 1000, 1000))
settings.setOutputSize(QSize(1000, 1000))
utils.setMapSettings(settings)
counts = dict(constraints=0, cogo=0)


def check(expected, constraints, prior=(99, 200)):
    ctx = QgsCadUtils.AlignMapPointContext()
    ctx.mapUnitsPerPixel = 0.25
    ctx.snappingUtils = utils
    ctx.setCadPoints([QgsPoint(107, 210), QgsPoint(100, 200), QgsPoint(*prior)])
    for key, value, relative in constraints:
        lock = QgsCadUtils.AlignMapPointConstraint()
        lock.locked, lock.relative, lock.value = True, relative, value
        setattr(ctx, key + "Constraint", lock)
    result = QgsCadUtils.alignMapPoint(QgsPointXY(107, 210), ctx)
    point = result.finalMapPoint
    print(constraints, prior, point, flush=True)
    assert result.valid and math.dist(expected, [point.x(), point.y()]) < 1e-7
    counts['constraints'] += 1


check([102, 196], [("x", 2, True), ("y", -4, True)])
check([102, 210], [("x", 2, True)])
check([107, 196], [("y", -4, True)])
check([102, 190], [("x", 2, True), ("y", 190, False)])
check([108, 196], [("x", 108, False), ("y", -4, True)])
check([107, 200], [("angle", 0, False)])
check([108.5, 208.5], [("angle", 45, False)])
check([100, 210], [("angle", 90, False)])
check([110, 200], [("angle", 180, False), ("distance", 10, False)])
check([100, 210], [("angle", 270, False), ("distance", 10, False)])
check([105.73462344363328, 208.1923192051904], [("distance", 10, False)])
check([100, 210], [("angle", 0, True)], (100, 199))
check([107, 200], [("angle", 90, True)], (100, 199))
assert QgsPointXY(100.5, 200).project(3, 90) == QgsPointXY(103.5, 200)
counts['cogo'] += 1
for x in (1, 4):
    within, pt, hit = QgsGeometryUtils.segmentIntersection(
        QgsPoint(0, 0), QgsPoint(3, 0), QgsPoint(x, -1), QgsPoint(x, 1))
    assert hit and within == (x == 1) and pt.x() == x and pt.y() == 0
    counts['cogo'] += 1
for d in (2, -2):
    # QGIS positive is left. The GIS CAD endpoint uses positive right.
    g = QgsGeometry.fromWkt("LINESTRING(0 0,3 0)").offsetCurve(-d, 8, Qgis.JoinStyle.Round, 2)
    assert sorted((v.x(), v.y()) for v in g.asPolyline()) == [(0, -d), (3, -d)]
    counts['cogo'] += 1
assert counts == dict(constraints=13, cogo=5), counts
print("PASS {constraints} constraints and {cogo} COGO comparisons".format(**counts))
