"""QGIS Desktop 3.44.16 under Xvfb, disposable profile with no plugins.

Run with OVF_DISPOSABLE_QGIS=1. The exercise uses an unsaved memory layer.
"""
from qgis.utils import iface
from qgis.core import QgsProject, QgsVectorLayer, QgsCoordinateReferenceSystem, QgsRectangle, Qgis
from qgis.PyQt.QtTest import QTest
from qgis.PyQt.QtCore import Qt, QTimer, QPoint
from qgis.PyQt.QtWidgets import QAbstractButton, QLineEdit, QDockWidget, QAction, QApplication
import os
import traceback


def capture():
    window = iface.mainWindow()
    window.showNormal()
    window.resize(1440, 900)
    layer = QgsVectorLayer('LineString?crs=EPSG:3857', 'Precision', 'memory')
    project = QgsProject.instance()
    project.setCrs(QgsCoordinateReferenceSystem('EPSG:3857'))
    project.addMapLayer(layer)
    iface.setActiveLayer(layer)
    canvas = iface.mapCanvas()
    canvas.setExtent(QgsRectangle(-1000, -1000, 1000, 1000))
    canvas.refresh()
    QTest.qWait(500)
    dock = window.findChild(QDockWidget, 'AdvancedDigitizingTools')
    assert not iface.actionAddFeature().isEnabled()
    dock.show()
    dock.raise_()
    assert layer.startEditing()
    iface.actionAddFeature().trigger()
    QTest.qWait(300)
    action = dock.findChild(QAction, 'mEnableAction')
    if not action.isChecked():
        action.trigger()
    QTest.qWait(100)
    QApplication.setActiveWindow(window)
    canvas.setFocus()

    def field(name):
        return dock.findChild(QLineEdit, 'm' + name + 'LineEdit')

    def key(letter, name, value=None):
        QTest.keyClick(canvas, letter)
        QTest.qWait(130)
        edit = field(name)
        assert edit.hasFocus()
        if value is not None:
            edit.selectAll()
            QTest.keyClicks(edit, value)
            QTest.keyClick(edit, Qt.Key_Return)

    def mouse(x, y, click=False):
        point = QPoint(x, y)
        QTest.mouseMove(canvas.viewport(), point)
        QTest.qWait(105)
        if click:
            QTest.mouseClick(canvas.viewport(), Qt.LeftButton, Qt.NoModifier, point)
            QTest.qWait(105)

    def read(name):
        return float(field(name).text().split()[0])

    mouse(218, 224, True)
    mouse(442, 162)
    key(Qt.Key_D, 'Distance', '100')
    mouse(408, 180)
    assert read('Distance') == 100
    key(Qt.Key_A, 'Angle', '-45')
    mouse(470, 325)
    assert read('Distance') == 100 and read('Angle') == -45
    print(Qgis.QGIS_VERSION, 'D A', [read(k) for k in ['X', 'Y', 'Distance', 'Angle']], flush=True)
    mouse(470, 325, True)
    mouse(492, 291)
    assert read('Distance') != 100 and read('Angle') != -45
    # Compare the control state with the value after moving the pointer.
    for modifier, letter, name, button in [
        (Qt.ControlModifier, Qt.Key_X, 'X', 'mLockXButton'),
        (Qt.ControlModifier, Qt.Key_Y, 'Y', 'mLockYButton'),
        (Qt.ControlModifier, Qt.Key_D, 'Distance', 'mLockDistanceButton'),
        (Qt.ControlModifier, Qt.Key_A, 'Angle', 'mLockAngleButton'),
        (Qt.ShiftModifier, Qt.Key_X, 'X', 'mRelativeXButton'),
        (Qt.ShiftModifier, Qt.Key_Y, 'Y', 'mRelativeYButton'),
        (Qt.ShiftModifier, Qt.Key_A, 'Angle', 'mRelativeAngleButton'),
    ]:
        canvas.setFocus()
        mouse(492, 291)
        btn = dock.findChild(QAbstractButton, button)
        initial, before = btn.isChecked(), read(name)
        QTest.keyClick(canvas, letter, modifier)
        QTest.qWait(130)
        assert btn.isChecked() != initial, button
        if modifier == Qt.ControlModifier:
            mouse(535, 245)
            assert abs(read(name) - before) < .00001, (button, before, read(name))
        else:
            mouse(535, 245)
            mouse(492, 291)
            assert abs(read(name) - before) > 1, (button, before, read(name))
        print('PASS', button, initial, before, read(name), flush=True)
        QTest.keyClick(canvas, letter, modifier)
        QTest.qWait(130)
        assert btn.isChecked() == initial, button
    canvas.setFocus()
    key(Qt.Key_X, 'X')
    assert layer.featureCount() == 0 and layer.rollBack()
    print('PASS X, one-shot locks, zero published features', flush=True)


def drive():
    try:
        capture()
    except BaseException:
        traceback.print_exc()
        os._exit(1)
    os._exit(0)


if os.environ.get('OVF_DISPOSABLE_QGIS') == '1':
    QTimer.singleShot(800, drive)
