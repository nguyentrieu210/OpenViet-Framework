"""Run only in disposable QGIS Desktop 3.44 with a new profile, via --code.

Xvfb at 1600x1000x24. The test terminates the disposable process, without saving.
"""
import json
import os
import traceback
from qgis.core import Qgis, QgsProject, QgsVectorLayer, QgsFeature, QgsGeometry
from qgis.PyQt.QtCore import Qt, QTimer
from qgis.PyQt.QtTest import QTest
from qgis.PyQt.QtWidgets import QApplication, QDockWidget, QPushButton, QAction
from qgis.utils import iface


def finish(code):
    import sys
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(code)


def drive():
    try:
        run_desktop()
    except BaseException:
        traceback.print_exc()
        finish(1)
    finish(0)


def run_desktop():
    assert Qgis.QGIS_VERSION.startswith('3.44.')
    window = iface.mainWindow()
    window.showNormal()
    window.activateWindow()
    window.setGeometry(0, 0, 1440, 900)
    project = QgsProject.instance()
    assert not project.mapLayers() and not project.fileName()
    tree = iface.layerTreeView()
    dock = tree
    while not isinstance(dock, QDockWidget):
        dock = dock.parentWidget()
    group = project.layerTreeRoot()
    for name in ['Khảo sát', 'Cao nguyên', 'Hiện trường']:
        group = group.addGroup(name)
    layers = []
    for x, y in [(108.438, 11.942), (108.445, 11.939)]:
        layer = QgsVectorLayer('Point?crs=EPSG:4326', 'Điểm khảo sát', 'memory')
        feature = QgsFeature()
        feature.setGeometry(QgsGeometry.fromWkt(f'POINT ({x} {y})'))
        assert layer.dataProvider().addFeatures([feature])[0]
        project.addMapLayer(layer, False)
        group.addLayer(layer)
        layers.append(layer)
    nodes = group.children()
    nodes[1].setItemVisibilityChecked(False)
    assert [node.layerId() for node in nodes] == [layer.id() for layer in layers]
    assert not group.isItemVisibilityCheckedRecursive()
    assert not group.isItemVisibilityUncheckedRecursive()
    assert [node.layer().featureCount() for node in nodes] == [1, 1]
    dock.show()
    dock.raise_()
    tree.expandAll()
    QTest.qWait(350)
    print('Tree', Qgis.QGIS_VERSION, window.size(), dock.objectName(), dock.width(), flush=True)
    style = next(d for d in window.findChildren(QDockWidget)
                 if 'styling' in d.windowTitle().lower() or 'styling' in d.objectName().lower())
    iface.setActiveLayer(layers[0])
    style.hide()
    QTest.qWait(300)
    left = [dock.width()]
    for i in range(10):
        for visible in [True, False]:
            style.setVisible(visible)
            if visible:
                style.raise_()
            QTest.qWait(240)
            assert style.isVisible() == visible
            left.append(dock.width())
    print('Style dock', style.objectName(), 'area', int(window.dockWidgetArea(style)),
          'left', left, 'max shift', max(abs(x-left[0]) for x in left), flush=True)
    assert min(left) > 0
    print('Layer properties shortcuts', [(a.objectName(), a.shortcut().toString())
          for a in window.findChildren(QAction) if 'layerproperties' in a.objectName().lower()])
    result = {}
    for i, mode in enumerate(['double', 'alt-enter']):
        idx = tree.node2index(nodes[i])
        tree.scrollTo(idx)
        tree.setFocus()
        point = tree.visualRect(idx).center()
        assert tree.indexAt(point) == idx
        QTest.mouseClick(tree.viewport(), Qt.LeftButton, Qt.NoModifier, point)
        QTest.qWait(100)
        assert iface.activeLayer().id() == layers[i].id()
        assert not QApplication.activeModalWidget()

        def inspect_window():
            try:
                dlg = QApplication.activeModalWidget()
                if dlg is None:
                    result[mode] = None
                    return
                # Nested property pages also own button boxes. Restrict the
                # lookup to visible controls of the actual modal window.
                buttons = {b.text().replace('&', '').strip().lower(): b
                           for b in dlg.findChildren(QPushButton)
                           if b.window() == dlg and b.isVisible()}
                result[mode] = [dlg.metaObject().className(), dlg.windowTitle(),
                                sorted(buttons)]
                if 'cancel' in buttons:
                    buttons['cancel'].click()
                else:
                    dlg.reject()
            except BaseException:
                traceback.print_exc()
                finish(2)

        QTimer.singleShot(600, inspect_window)
        if mode == 'double':
            QTest.mouseDClick(tree.viewport(), Qt.LeftButton, Qt.NoModifier, point)
        else:
            QTest.keyClick(tree, Qt.Key_Return, Qt.AltModifier)
        QTest.qWait(720)
        print(json.dumps(result, ensure_ascii=False), flush=True)
        assert iface.activeLayer().id() == layers[i].id()
    assert result['double'][0] == 'QgsVectorLayerProperties'
    assert {'apply', 'cancel', 'ok'} <= set(result['double'][2])
    assert len(left) == 21 and max(abs(x-left[0]) for x in left) <= 1
    print('Desktop reference complete', flush=True)


if os.environ.get('OVF_DISPOSABLE_QGIS') == '1':
    QTimer.singleShot(600, drive)
