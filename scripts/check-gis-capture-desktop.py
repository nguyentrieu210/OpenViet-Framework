"""Disposable QGIS Desktop profile only. Uses unsaved memory layers and synthetic XY coordinates."""
from qgis.utils import iface
from qgis.core import QgsProject, QgsVectorLayer, QgsCoordinateReferenceSystem, QgsRectangle, Qgis, QgsGeometry
from qgis.PyQt.QtTest import QTest
from qgis.PyQt.QtCore import Qt, QTimer, QPoint
from qgis.PyQt.QtWidgets import QApplication, QDialog, QToolBar, QLineEdit, QDialogButtonBox
import os,traceback

def vertex_edits():
    from qgis.core import QgsFeature
    cases = [
        ('Point', 'Point(108.438 11.942)', 0),
        ('LineString', 'LineString(108.438 11.942,108.448 11.942,108.448 11.952)', 0),
        ('Polygon', 'Polygon((108.438 11.942,108.448 11.942,108.448 11.952,108.438 11.952,108.438 11.942))', 0),
        ('MultiPolygon', 'MultiPolygon(((0 0,5 0,5 5,0 5,0 0),(1 1,1 2,2 2,2 1,1 1)),((7 7,8 7,8 8,7 8,7 7)))', 5),
    ]
    for kind,wkt,index in cases:
        layer=QgsVectorLayer(kind+'?crs=EPSG:4326&field=name:string(80)','XY '+kind,'memory')
        original=QgsGeometry.fromWkt(wkt)
        assert original.isGeosValid()
        item=QgsFeature(layer.fields())
        item.setGeometry(original)
        item.setAttribute('name','XY')
        assert layer.dataProvider().addFeatures([item])[0]
        before=next(layer.getFeatures())
        fid=before.id()
        geom=before.geometry()
        if kind=='LineString':
            assert geom.insertVertex(108.442,11.943,1)
            assert geom.deleteVertex(1)
            assert geom.isGeosEqual(original)
        if kind=='Polygon':
            # Last edge connects the last distinct vertex and the ring origin.
            assert geom.insertVertex(108.438,11.947,4)
            assert geom.moveVertex(108.437,11.947,4)
            coords=list(geom.vertices())
            assert len(coords)==6 and coords[0]==coords[-1]
            assert coords[4].distance(108.437,11.947)<1e-7
            assert geom.deleteVertex(4) and geom.isGeosEqual(original)
            print('PASS closing-edge insert, move, delete',flush=True)
        x,y=(1.25,1.125) if kind=='MultiPolygon' else (108.439,11.941)
        assert geom.moveVertex(x,y,index)
        assert geom.isGeosValid() and not geom.isGeosEqual(original)
        assert layer.startEditing() and layer.changeGeometry(fid,geom) and layer.commitChanges()
        after=layer.getFeature(fid)
        assert after['name']=='XY' and after.geometry().isGeosEqual(geom)
        coords=list(after.geometry().vertices())
        for vertex in ([index,index+4] if kind.endswith('Polygon') else [index]):
            assert coords[vertex].distance(x,y)<1e-7
        assert original.asWkt(8)==before.geometry().asWkt(8)
        print("PASS XY",kind,after.geometry().asWkt(8),flush=True)


def vertex_tool():
    """Mouse check of the QGIS Vertex Tool on the EDIT-02 ring: Esc, closing edge, midpoint, one undo step each."""
    from qgis.core import QgsFeature, QgsPointXY, QgsCoordinateTransform
    assert iface.actionAddFeature().shortcut().toString()=='Ctrl+.'
    canvas=iface.mapCanvas()
    project=QgsProject.instance()
    project.setCrs(QgsCoordinateReferenceSystem('EPSG:3857'))
    snapping=project.snappingConfig()
    snapping.setEnabled(False)
    project.setSnappingConfig(snapping)
    ring=[QgsPointXY(x,y) for x,y in [(108.438,11.942),(108.448,11.942),(108.448,11.952),(108.438,11.952),(108.438,11.942)]]
    layer=QgsVectorLayer('Polygon?crs=EPSG:4326&field=name:string(80)','Vertex tool','memory')
    item=QgsFeature(layer.fields())
    item.setGeometry(QgsGeometry.fromPolygonXY([ring]))
    item.setAttribute('name','XY')
    assert layer.dataProvider().addFeatures([item])[0]
    project.addMapLayer(layer)
    iface.setActiveLayer(layer)
    to_map=QgsCoordinateTransform(layer.crs(),project.crs(),project)
    canvas.setExtent(to_map.transformBoundingBox(QgsRectangle(108.430,11.935,108.456,11.959)))
    canvas.refresh()
    QTest.qWait(400)
    def pixel(x,y):
        p=canvas.getCoordinateTransform().transform(to_map.transform(QgsPointXY(x,y)))
        return QPoint(round(p.x()),round(p.y()))
    def lonlat(p):
        return to_map.transform(canvas.getCoordinateTransform().toMapCoordinates(p.x(),p.y()),Qgis.TransformDirection.Reverse)
    def coords():
        return [(v.x(),v.y()) for v in next(layer.getFeatures()).geometry().vertices()]
    view=canvas.viewport()
    def move(p):
        QTest.mouseMove(view,p)
        QTest.qWait(80)
    def click(p):
        move(p)
        QTest.mouseClick(view,Qt.LeftButton,Qt.NoModifier,p)
        QTest.qWait(150)
    assert layer.startEditing()
    iface.actionVertexTool().trigger()
    QTest.qWait(200)
    canvas.setFocus()
    stack=layer.undoStack()
    before=coords()
    degree=0.01/abs(pixel(108.448,11.942).x()-pixel(108.438,11.942).x())
    target=pixel(108.437,11.947)
    # QGIS is click-click: the first click picks the edge centre, Esc drops the unfinished vertex.
    click(pixel(108.438,11.947))
    move(target)
    QTest.keyClick(view,Qt.Key_Escape)
    QTest.qWait(150)
    assert coords()==before and stack.count()==0
    print('PASS vertex tool Esc keeps',len(before),'coordinates and no undo step',flush=True)
    click(pixel(108.438,11.947))
    move(target)
    click(target)
    after=coords()
    assert stack.count()==1 and len(after)==6 and after[:4]==before[:4] and after[5]==after[0]
    placed=lonlat(target)
    assert abs(after[4][0]-placed.x())<1e-7 and abs(after[4][1]-placed.y())<1e-7
    assert abs(after[4][0]-108.437)<=degree and abs(after[4][1]-11.947)<=degree
    stack.undo()
    assert coords()==before
    stack.redo()
    assert coords()==after
    print('PASS vertex tool closing edge',QgsGeometry.fromPolygonXY([[QgsPointXY(*p) for p in after]]).asWkt(7),'degree/px',round(degree,9),flush=True)
    stack.undo()
    centre=pixel(108.443,11.942)
    click(centre)
    click(centre)
    mid=coords()
    assert stack.count()==1 and len(mid)==6 and mid[0]==before[0] and mid[2:]==before[1:]
    assert abs(mid[1][0]-108.443)<=degree and abs(mid[1][1]-11.942)<=degree
    assert layer.rollBack()
    assert coords()==before
    print('PASS vertex tool edge centre',mid[1],'rollback',len(before),flush=True)
    iface.actionPan().trigger()

def drive():
    vertex_edits()
    main=iface.mainWindow()
    main.showNormal()
    main.resize(1440,900)
    canvas=iface.mapCanvas()
    project=QgsProject.instance()
    project.setCrs(QgsCoordinateReferenceSystem('EPSG:3857'))
    print(Qgis.QGIS_VERSION,flush=True)
    for kind,count in [('Point',1),('LineString',3),('Polygon',4)]:
        layer=QgsVectorLayer(kind+'?crs=EPSG:3857&field=name:string(80)','Survey '+kind,'memory')
        project.addMapLayer(layer)
        iface.setActiveLayer(layer)
        canvas.setExtent(QgsRectangle(-1000,-1000,1000,1000))
        canvas.refresh()
        QTest.qWait(320)
        action=iface.actionAddFeature()
        assert not action.isEnabled()
        assert layer.startEditing()
        QTest.qWait(120)
        assert action.isEnabled()
        assert any(w.objectName()=='mDigitizeToolBar' and action in w.actions() for w in main.findChildren(QToolBar))
        action.trigger()
        QTest.qWait(150)
        canvas.setFocus()
        print(kind,action.objectName(),action.text(),flush=True)
        points=[QPoint(x,y) for x,y in [(140,130),(430,130),(430,370),(140,370)][:count]]
        def click(p,button=Qt.LeftButton):
            QTest.mouseMove(canvas.viewport(),p)
            QTest.qWait(55)
            QTest.mouseClick(canvas.viewport(),button,Qt.NoModifier,p)
            QTest.qWait(110)
        for save in (False,True):
            observed=[]
            def form():
                dialog=QApplication.activeModalWidget()
                if not dialog:
                    dialog=next((w for w in QApplication.topLevelWidgets() if w.isVisible() and 'AttributeDialog' in w.metaObject().className()),None)
                if not dialog:
                    return
                observed.append(dialog.metaObject().className())
                print(kind,'form',observed[-1],'save',save,'before',layer.featureCount(),flush=True)
                if save:
                    field=dialog.findChild(QLineEdit,'name')
                    if field: field.setText('test')
                    dialog.accept()
                else:
                    dialog.reject()
            QTimer.singleShot(950,form)
            for pos in points:
                click(pos)
            if count>1:
                assert layer.featureCount()==0
                click(QPoint(200,260),Qt.RightButton)
            QTest.qWait(1050)
            assert observed==['QgsAttributeDialog'],observed
            assert layer.featureCount()==int(save)
        assert layer.commitChanges()
        row=next(layer.getFeatures())
        coords=list(row.geometry().vertices())
        assert len(coords)==count+int(kind=='Polygon')
        for vertex,p in zip(coords,points):
            expected=canvas.getCoordinateTransform().toMapCoordinates(p.x(),p.y())
            assert vertex.distance(expected.x(),expected.y())<0.000001
        print('PASS',kind,len(coords),row.geometry().asWkt(3),flush=True)
        iface.actionPan().trigger()
    vertex_tool()

def run():
    try: drive()
    except BaseException:
        traceback.print_exc()
        os._exit(1)
    os._exit(0)

if os.environ.get('OVF_DISPOSABLE_QGIS')=='1':
    QTimer.singleShot(800,run)
