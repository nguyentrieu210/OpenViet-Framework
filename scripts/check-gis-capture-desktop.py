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

def run():
    try: drive()
    except BaseException:
        traceback.print_exc()
        os._exit(1)
    os._exit(0)

if os.environ.get('OVF_DISPOSABLE_QGIS')=='1':
    QTimer.singleShot(800,run)
