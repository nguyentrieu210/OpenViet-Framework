# Sổ đối chiếu GIS desktop

Từng dòng liên kết yêu cầu trong [SPEC 029](../specs/029-gis-parity/spec.md) với mã công việc, [bản gốc](https://github.com/nguyentrieu210/OpenVietGis/tree/0c49d37605ae85cf94e8fbc891e78a1c77313043) và điểm cần kiểm tra trong `packages/workbench/src/gis`. Cột tệp là điểm bắt đầu kiểm tra. Đối với chức năng thiếu, đó là vị trí tích hợp dự kiến. ID và bí danh có thể trùng ý nghĩa, không cộng lại thành số tính năng.

- B ghi nhận một luồng đã thử ở dev qua bộ tích hợp, chưa so cặp với QGIS.
- P ghi nhận có một phần thao tác hoặc có ở bề mặt khác. Phần còn lại chưa đạt.
- U cần khảo sát tiếp, chưa thấy đủ hành vi ở GIS online.
- Chưa gán dòng nào là tương đương hoàn toàn. Xem [bảng nghiệm thu](qa/gis/acceptance.md) và [các khoảng thiếu cụ thể](gis-legacy-inventory.md). Phiên bản đối chiếu là 3.44.

| Tiêu chí | FR | Mức | ID nguồn | Bí danh nguồn | Điểm rà | Tệp tham chiếu cũ |
|---|---|---|---|---|---|---|
| SHELL-01 | FR-001 | P | workspace.gis view.map_tools | WORKSPACE | Desktop.tsx | apps/frontend/src/CoreCommandBar.tsx |
| SHELL-02 | FR-002 | B | — | — | ToolRows.tsx | apps/frontend/src/QgisWorkspace.tsx |
| SHELL-03 | FR-003 | P | search.open command.palette | — | Desktop.tsx | apps/frontend/command-search.test.mjs |
| SHELL-04 | FR-004 | P | map.north | — | MapReadout.tsx | apps/frontend/src/QgisWorkspace.tsx |
| SHELL-05 | FR-005 | P | — | — | GisPreferences.tsx | apps/frontend/src/hotkeys.ts |
| SHELL-06 | FR-006 | B | — | — | DockTool.tsx | apps/frontend/src/LiveApp.tsx |
| SHELL-07 | FR-007 | P | project.new project.open project.close map.save_configuration map.saved_view | OPEN SAVE VIEW | useMapDocument.ts | apps/frontend/src/LiveApp.tsx |
| SHELL-08 | FR-008 | P | help.diagnostics | OPS | OnlineGis.tsx | apps/frontend/src/LiveApp.tsx |
| DOCK-01 | FR-009 | P | window.move_display window.detach_overview window.close_detached | — | DisplayTools.tsx | apps/frontend/src/desktop/DesktopDisplayControl.tsx |
| DOCK-02 | FR-010 | B | — | — | layoutProfiles.ts | packages/ui-react/src/workbench/chrome-preferences.ts |
| DOCK-03 | FR-011 | P | view.browser layer.refresh | RELOAD | LayerDock.tsx | apps/frontend/src/CatalogManager.tsx |
| DOCK-04 | FR-012 | P | layer.manage | ADD LA LAYER NEWLAYER | ProjectTools.tsx | apps/frontend/src/DsmPanes.tsx |
| DOCK-05 | FR-013 | B | view.layers | LAYERS UP DOWN | ProjectLayers.tsx | apps/frontend/src/layer-tree.ts |
| DOCK-06 | FR-014 | B | — | — | LayerActions.tsx | apps/frontend/src/QgisWorkspace.tsx |
| DOCK-07 | FR-015 | P | — | STYLE | LayerDock.tsx | apps/frontend/src/LayerProperties.tsx |
| DOCK-08 | FR-016 | P | — | HIDE SHOW | LayerProfiles.tsx | apps/frontend/src/QgisWorkspace.tsx |
| DOCK-09 | FR-017 | P | map.compare | MAPVIEW | ReviewPanels.tsx | apps/frontend/src/CoreMapTools.tsx |
| DOCK-10 | FR-018 | P | — | — | LayerActions.tsx | apps/frontend/src/QgisWorkspace.tsx |
| STYLE-01 | FR-019 | B | — | — | LayerProperties.tsx | apps/frontend/src/LayerProperties.tsx |
| STYLE-02 | FR-020 | P | — | — | LayerProperties.tsx | apps/frontend/src/symbology/graduated.ts |
| STYLE-03 | FR-021 | P | — | — | RuleEditor.tsx | apps/frontend/src/LayerProperties.tsx |
| STYLE-04 | FR-022 | P | — | LABEL | mapLabels.ts | apps/frontend/src/symbology/label-expr.ts |
| STYLE-05 | FR-023 | P | — | — | expressions.ts | apps/frontend/src/symbology/label-expr.ts |
| STYLE-06 | FR-024 | P | — | — | StyleExchange.tsx | apps/frontend/src/symbology/style-io.ts |
| STYLE-07 | FR-025 | P | — | JOIN | LayerProperties.tsx | apps/frontend/src/attributes/ExcelJoin.ts |
| STYLE-08 | FR-026 | P | — | — | LayerProperties.tsx | apps/frontend/src/LayerProperties.tsx |
| STYLE-09 | FR-027 | P | — | — | LayerProperties.tsx | apps/frontend/src/LayerProperties.tsx |
| TABLE-01 | FR-028 | P | view.attributes | ATTR | AttributeTable.tsx | apps/frontend/src/LiveApp.tsx |
| TABLE-02 | FR-029 | P | — | QUERY | api.ts | apps/frontend/src/QgisWorkspace.tsx |
| TABLE-03 | FR-030 | P | map.select map.clear_selection | MAPSELECT CLR SELRECT SELPOLY DESELECT | mapSelection.ts | apps/frontend/src/ProfessionalTools.tsx |
| TABLE-04 | FR-031 | P | — | ATTR_FORM SCHEMA | Panels.tsx | apps/frontend/src/QgisWorkspace.tsx |
| TABLE-05 | FR-032 | P | — | ATTR_EDIT BULK | FieldCalculator.tsx | apps/frontend/src/editing/AdvancedEditor.tsx |
| TABLE-06 | FR-033 | P | — | CALC | FieldCalculator.tsx | apps/frontend/src/ProfessionalTools.tsx |
| TABLE-07 | FR-034 | P | — | — | Panels.tsx | apps/frontend/src/attributes/table-columns.ts |
| TABLE-08 | FR-035 | P | map.identify | IDENTIFYALL STATS | Panels.tsx | apps/frontend/src/FeatureInfo.tsx |
| EDIT-01 | FR-036 | P | map.navigation map.zoom_in map.zoom_out | PAN MAPPAN ZE ZL ZS ZI ZO ZOOM | GisMap.tsx | apps/frontend/src/LiveApp.tsx |
| EDIT-02 | FR-037 | P | edit.add_point edit.add_line edit.add_polygon edit.vertex edit.move | POINT LINE POLYGON VERTEX MOVE ERASE | GisMap.tsx | packages/spatial-workspace/src/digitizing.ts |
| EDIT-03 | FR-038 | P | edit.feature_editor | EDIT ESC END | projectModel.ts | apps/frontend/src/editing/AdvancedEditor.tsx |
| EDIT-04 | FR-039 | P | edit.snap | SNAP OSNAP | mapSnap.ts | apps/frontend/src/LayerProperties.tsx |
| EDIT-05 | FR-040 | P | edit.topology | TOPOLOGY TOPOCHECK | sketchConstraints.ts | packages/spatial-workspace/src/digitizing.ts |
| EDIT-06 | FR-041 | P | edit.split edit.merge | SPLIT MERGE DELSEL | geometryPlan.ts | apps/frontend/src/editing/AdvancedEditor.tsx |
| EDIT-07 | FR-042 | P | — | ORTHO COGO | DigitizingPanel.tsx | apps/frontend/src/CoreMapTools.tsx |
| EDIT-08 | FR-043 | B | edit.undo edit.redo edit.history | UNDO REDO EDITHISTORY HISTORY | EditHistory.tsx | apps/frontend/src/editing/AdvancedEditor.tsx |
| EDIT-09 | FR-044 | P | map.measure_distance map.measure_area | DIST AREA | mapMeasure.ts | packages/spatial-workspace/src/digitizing.ts |
| PROC-01 | FR-045 | P | workspace.processing | TOOLBOX | ProjectProcessing.tsx | apps/frontend/src/processing/ProcessingToolbox.tsx |
| PROC-02 | FR-046 | P | — | — | ProjectProcessing.tsx | apps/frontend/src/workbenches/features/platform/processing-request.ts |
| PROC-03 | FR-047 | P | — | BUFFER CLIP DISSOLVE INTERSECTION UNION CENTROID CENTROIDS DIFFERENCE SYMDIFF FEATURE_DIFFERENCE FEATURE_INTERSECTION FEATURE_UNION MERGELAYERS SPLITLAYER HULL CONVEXHULL SIMPLIFY SIMPLIFYLAYER SMOOTH DENSIFY LINEINTERSECT POINTSALONG LOCATEALONG SPJOIN SPATIALJOIN COUNTPOINTS NEAREST NEARESTJOIN DISTMATRIX DBSCAN KMEANS VORONOI DELAUNAY HOTSPOT HEATMAP IDW KRIGING | processing.ts | apps/api-rust/src/processing.rs |
| PROC-04 | FR-048 | P | — | JOBS | ProjectProcessing.tsx | apps/frontend/src/workbenches/features/platform/ProcessingWorkbenchPage.tsx |
| PROC-05 | FR-049 | P | — | — | processingQueue.ts | apps/frontend/src/workbenches/features/platform/processing-batch.ts |
| PROC-06 | FR-050 | P | workspace.modeler | MODELER | ProcessingModeler.tsx | apps/frontend/src/processing/ProcessingModeler.tsx |
| PROC-07 | FR-051 | P | workspace.raster | RASTER RGB | RasterSurface.tsx | apps/frontend/src/raster/ProjectRaster.tsx |
| PROC-08 | FR-052 | P | — | RASTERCALC RASTERCLIP MOSAIC RESAMPLE RASTERWARP RECLASS POLYGONIZE RASTERIZE ZONAL NDVI NDWI NDBI CHANGE SENTINEL TERRAIN HILLSHADE SLOPE ASPECT CURVATURE VIEWSHED FLOWDIR FLOWACC WATERSHED CUTFILL DEMPOINTS PROFILE STREAMS CONTOUR | RasterStudio.tsx | apps/frontend/src/raster/RasterWorkbench.tsx |
| PROC-09 | FR-053 | P | — | GEOREF | RasterStudio.tsx | apps/frontend/src/cad/CadGeorefPanel.tsx |
| PROC-10 | FR-054 | P | map.temporal | TEMPORAL | timeSeries.ts | apps/frontend/src/SpatialWorkspace.tsx |
| OUTPUT-01 | FR-055 | P | workspace.layout | LAYOUT | PrintStudio.tsx | apps/frontend/src/cartography/LayoutDesigner.tsx |
| OUTPUT-02 | FR-056 | P | — | — | printPlan.ts | apps/frontend/src/cartography/LayoutDesigner.tsx |
| OUTPUT-03 | FR-057 | P | — | — | printRender.ts | apps/frontend/src/cartography/LayoutDesigner.tsx |
| OUTPUT-04 | FR-058 | P | — | — | PrintStudio.tsx | apps/frontend/src/cartography/LayoutDesigner.tsx |
| OUTPUT-05 | FR-059 | P | — | PLOT PRINTCLASSIC | printDownload.ts | apps/frontend/src/cartography/LayoutDesigner.tsx |
| OUTPUT-06 | FR-060 | P | — | CRS REPROJECT | displayCrs.ts | apps/frontend/src/crs-display.ts |
| OUTPUT-07 | FR-061 | P | layer.import_geojson layer.export_geojson layer.transfer | IMPORT EXPORT | ProjectTools.tsx | apps/frontend/src/transfer/TransferTool.tsx |
| OUTPUT-08 | FR-062 | P | — | — | qgisProject.ts | apps/frontend/src/QgisBindingManager.tsx |
| COLLAB-01 | FR-063 | P | workspace.3d | — | TerrainScene.tsx | apps/frontend/src/SpatialWorkspace.tsx |
| COLLAB-02 | FR-064 | P | workspace.cad edit.rotate edit.offset | CADREF DXF MOVESET COPY OFFSET ROTATE SCALE STRETCH EXTEND TRIM FILLET | CadReference.tsx | apps/frontend/src/cad/CadEditorPanel.tsx |
| COLLAB-03 | FR-065 | P | — | — | projectPanels.ts | apps/frontend/src/LiveApp.tsx |
| COLLAB-04 | FR-066 | P | workspace.ai | — | assistant.ts | apps/frontend/src/AiCopilotPanel.tsx |
| COLLAB-05 | FR-067 | P | — | REVIEW | FeatureTeam.tsx | apps/frontend/src/collaboration/MapChat.tsx |
| COLLAB-06 | FR-068 | P | workspace.plugins | PLUGIN | PluginManager.tsx | apps/frontend/src/AppMarket.tsx |
| COLLAB-07 | FR-069 | P | — | — | Desktop.tsx | apps/frontend/qgis-parity-keyboard-smoke.mjs |
| COLLAB-08 | FR-070 | P | — | — | GisMap.tsx | apps/frontend/src/SpatialPerformance.ts |
| COLLAB-09 | FR-071 | P | cloud.connect | — | useProject.ts | apps/frontend/src/SpatialCache.ts |
| EXT-01 | FR-072 | P | project.save project.restore project.restore_gpkg project.backup | — | ProjectArchive.tsx | Xem luồng ngoài bí danh |
| EXT-02 | FR-073 | P | workspace.survey survey.gps | SURVEY FIELD | FieldNavigator.tsx | Xem luồng ngoài bí danh |
| EXT-03 | FR-074 | P | view.photo workspace.photo view.photogrammetry_tools | — | FlightImport.tsx | Xem luồng ngoài bí danh |
| EXT-04 | FR-075 | P | — | WMS TILES BASE | SourceManager.tsx | Xem luồng ngoài bí danh |
| EXT-05 | FR-076 | P | — | — | frameworkGis.ts | Xem luồng ngoài bí danh |
| EXT-06 | FR-077 | P | — | — | ProjectArchive.tsx | Xem luồng ngoài bí danh |
| EXT-07 | FR-078 | P | — | — | fieldRoute.ts | Xem luồng ngoài bí danh |
| EXT-08 | FR-079 | P | — | — | CloudScene.tsx | Xem luồng ngoài bí danh |
| EXT-09 | FR-080 | P | — | — | PluginManager.tsx | Xem luồng ngoài bí danh |
| EXT-10 | FR-081 | P | — | — | PluginManager.tsx | Xem luồng ngoài bí danh |
| EXT-11 | FR-082 | P | — | — | useWindowLayers.ts | Xem luồng ngoài bí danh |
| EXT-12 | FR-083 | P | — | — | Desktop.tsx | Xem luồng ngoài bí danh |
