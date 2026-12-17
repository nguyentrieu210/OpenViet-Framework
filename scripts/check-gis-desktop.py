"""Run only in disposable QGIS Desktop 3.44 with a new profile, via --code.

Xvfb at 1600x1000x24. The test terminates the disposable process, without saving.
Without Xvfb, QT_QPA_PLATFORM=offscreen works but QGIS still refuses to start unless DISPLAY is set:
OVF_DISPOSABLE_QGIS=1 DISPLAY=:0 QT_QPA_PLATFORM=offscreen qgis --profiles-path "$(mktemp -d)" --nologo --noversioncheck --code scripts/check-gis-desktop.py
"""
import json
import os
import traceback
from qgis.core import QgsCoordinateReferenceSystem, QgsCoordinateTransform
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


def reference_controls(window, tree, nodes, layers):
    # QTest drives the tree. Use the native toolbar and canvas API for deterministic controls.
    indices = [tree.node2index(node) for node in nodes]
    for index, modifier in zip(indices, [Qt.NoModifier, Qt.ControlModifier]):
        tree.scrollTo(index)
        QTest.mouseClick(tree.viewport(), Qt.LeftButton, modifier, tree.visualRect(index).center())
        QTest.qWait(100)
    assert {layer.id() for layer in tree.selectedLayers()} == {layer.id() for layer in layers}
    print('DOCK-06 Ctrl distinct layers', len(tree.selectedLayers()), flush=True)

    toolbar = iface.mapNavToolToolBar()
    original = window.saveState()
    before = (window.toolBarArea(toolbar), toolbar.isVisible())
    assert toolbar.isMovable() and before[1]
    window.addToolBarBreak(Qt.TopToolBarArea)
    window.addToolBar(Qt.TopToolBarArea, toolbar)
    QTest.qWait(200)
    assert window.toolBarBreak(toolbar)
    moved = window.saveState()
    toolbar.toggleViewAction().trigger()
    assert not toolbar.isVisible()
    assert window.restoreState(moved)
    QTest.qWait(200)
    assert toolbar.isVisible() and window.toolBarBreak(toolbar)
    assert window.restoreState(original)
    QTest.qWait(200)
    assert (window.toolBarArea(toolbar), toolbar.isVisible()) == before
    print('SHELL-02 toolbar row restore', toolbar.objectName(), int(before[0]), flush=True)

    canvas = iface.mapCanvas()
    layer = layers[0]
    canvas.setDestinationCrs(QgsCoordinateReferenceSystem('EPSG:3857'))
    feature = next(layer.getFeatures())
    layer.selectByIds([feature.id()])
    point = QgsCoordinateTransform(layer.crs(), canvas.mapSettings().destinationCrs(),
                                   QgsProject.instance()).transform(feature.geometry().asPoint())
    canvas.setCenter(point)
    canvas.setScaleLocked(False)
    canvas.zoomScale(5000)
    canvas.setMagnificationFactor(2)
    QTest.qWait(150)
    scale = canvas.scale()
    print('SHELL-04 initial', scale, canvas.magnificationFactor(), flush=True)
    assert abs(scale-5000) < 1 and abs(canvas.magnificationFactor()-2) < 1e-6
    canvas.setScaleLocked(True)
    canvas.zoomByFactor(0.5)
    QTest.qWait(150)
    locked = (canvas.scale(), canvas.magnificationFactor())
    print('SHELL-04 locked', locked, flush=True)
    assert abs(locked[0]-scale) < 1 and abs(locked[1]-4) < 1e-6
    canvas.setScaleLocked(False)
    canvas.setMagnificationFactor(1)
    canvas.setRenderFlag(False)
    assert not canvas.renderFlag()
    canvas.setRotation(33)
    canvas.setRenderFlag(True)
    QTest.qWait(250)
    delta = canvas.center().distance(point)
    print('SHELL-04 Render', canvas.renderFlag(), 'rotation', canvas.rotation(),
          'center delta (m)', delta, 'selected', layer.selectedFeatureCount(), flush=True)
    assert canvas.renderFlag() and abs(canvas.rotation()-33) < 1e-6
    assert delta < 0.01 and layer.selectedFeatureIds() == [feature.id()]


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
    root = project.layerTreeRoot()
    root.setCustomLayerOrder(list(reversed(layers)))
    root.setHasCustomLayerOrder(True)
    assert [item.id() for item in root.layerOrder()] == [item.id() for item in reversed(layers)]
    assert [item.layerId() for item in group.children()] == [item.id() for item in layers]
    root.setHasCustomLayerOrder(False)
    assert [item.id() for item in root.layerOrder()] == [item.id() for item in layers]
    print('Custom order independent of duplicate-name tree', flush=True)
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
    assert min(left) > 0 and max(left)-min(left) <= 1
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
    reference_controls(window, tree, nodes, layers)
    from qgis.PyQt.QtWidgets import QToolBar, QToolButton
    iface.setActiveLayer(layers[0])
    capture = iface.actionAddFeature()
    owners = [bar.objectName() for bar in window.findChildren(QToolBar)
              if capture in bar.actions() or any(btn.defaultAction() == capture for btn in bar.findChildren(QToolButton))]
    assert not capture.isEnabled(), capture.text()
    assert layers[0].startEditing()
    QTest.qWait(160)
    print('EDIT-02 capture', capture.objectName(), capture.text(), owners, capture.isEnabled(), flush=True)
    assert any('digitiz' in name.lower() for name in owners), owners
    assert capture.isEnabled()
    assert layers[0].rollBack()
    QTest.qWait(160)
    assert not capture.isEnabled()
    original = window.saveState()
    browser = next(item for item in window.findChildren(QDockWidget)
                   if 'browser' in item.objectName().lower() and item is not dock)
    browser.show()
    window.tabifyDockWidget(dock, browser)
    browser.raise_()
    QTest.qWait(180)
    assert browser in window.tabifiedDockWidgets(dock)
    stacked = window.saveState()
    browser.setFloating(True)
    browser.setGeometry(340, 180, 350, 320)
    QTest.qWait(180)
    assert browser.isFloating() and browser.isVisible() and dock.isVisible()
    loose = window.saveState()
    assert window.restoreState(stacked)
    QTest.qWait(180)
    assert not browser.isFloating() and browser in window.tabifiedDockWidgets(dock)
    assert window.restoreState(loose)
    QTest.qWait(180)
    assert browser.isFloating() and browser.isVisible()
    print('DOCK-02 native stack, float, restore stack and float', browser.objectName(),
          browser.geometry().getRect(), flush=True)
    assert window.restoreState(original)
    QTest.qWait(150)
    assert not dock.isFloating() and dock.isVisible()
    print('Desktop reference complete', flush=True)


if os.environ.get('OVF_DISPOSABLE_QGIS') == '1':
    QTimer.singleShot(600, drive)
