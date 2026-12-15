# Tác vụ SPEC 028

## Khởi tạo
- [x] T001 FR-001 Ghi đặc tả và kế hoạch vào `specs/028-gis-workbench/spec.md` `specs/028-gis-workbench/plan.md` `specs/028-gis-workbench/tasks.md` và đăng ký tại `specs/README.md`. | check: prerequisites

## Nền tảng
- [x] T002 FR-001 Cấu hình `.specify/memory/constitution.md` và `.specify/.gitignore`. Cài và xác nhận Spec Kit, hướng dẫn tại `AGENTS.md` và `docs/spec-gate.md`. | check: specify check

## US1 — Chặn sai phạm vi, thử cả từ chối và cho phép
- [x] T003 [US1] FR-002 SC-001 Kiểm tra hook độc lập tại `scripts/spec-gate.test.mjs` `scripts/verify-gis.mjs`. | check: node --test scripts/spec-gate.test.mjs
- [x] T004 [US1] FR-001 FR-002 Kiểm tra task, tệp, bằng chứng tại `scripts/spec-gate.mjs` `.codex/hooks.json` `.githooks/pre-commit`. | check: node --test scripts/spec-gate.test.mjs

## US2 — Tái hiện trên nền giả, kiểm tra biên và đổi mức
- [x] T005 [US2] FR-003 kiểm tra `e2e/maplibre.local.mjs` và SC-002 Kiểm tra mặt phẳng và hoãn ô ảnh trong `e2e/spatial-tools.local.mjs` `packages/workbench/tests/gis-map.test.mjs`. | check: spatial-tools.local
- [x] T006 [US2] FR-003 Sửa phủ ảnh và giữ mức đã tải tại `apps/web/src/gis/GoogleTiles.tsx` `packages/workbench/src/gis/GisMap.tsx` `packages/workbench/src/gis/mapGeometry.ts`. | check: spatial-tools.local

## US3 — Mở và lưu lại khi chuyển lớp và bố cục
- [x] T007 [US3] FR-004 SC-003 Kiểm tra quy tắc và cửa sổ tại `packages/workbench/tests/gis-map-labels.test.mjs` `e2e/gis-workbench.mjs` `e2e/spatial-tools.local.mjs`. | check: gis-workbench and spatial-tools.local
- [x] T008 [US3] FR-004 Tách cửa sổ, kiểu và nhãn tại `packages/workbench/src/gis/LayerActions.tsx` `packages/workbench/src/gis/LayerDock.tsx` `packages/workbench/src/gis/LayerProperties.tsx` `packages/workbench/src/gis/LabelEditor.tsx` `packages/workbench/src/gis/ProjectLayers.tsx` `packages/workbench/src/gis/layerProperties.css` `packages/workbench/src/gis/projectLayers.css` `packages/workbench/src/gis/projectModel.ts` `packages/workbench/src/gis/useProject.ts` `packages/workbench/src/gis/mapLabels.ts` `packages/workbench/src/gis/GisWorkbench.tsx` `packages/workbench/src/gis/OnlineGis.tsx` `packages/workbench/src/gis/Panels.tsx`. | check: gis-workbench and spatial-tools.local
- [x] T009 [US3] FR-005 SC-003 Chuẩn hóa bố cục và phím tại `packages/workbench/src/gis/Desktop.tsx` `packages/workbench/src/gis/DockTool.tsx` `packages/workbench/src/gis/GisMap.tsx` `packages/workbench/src/gis/ToolRows.tsx` `packages/workbench/src/gis/desktop.css` `packages/workbench/src/gis/gisMap.css` `packages/workbench/src/gis/layoutProfiles.ts` `packages/workbench/src/gis/projectPanels.ts`. | check: spatial-tools.local

## US4 — Kiểm tra tọa độ và phạm vi thực có
- [x] T010 [US4] FR-006 SC-004 Thử tọa độ, ngoài múi và chuyển đổi ở `packages/workbench/tests/gis-crs.test.mjs` `e2e/spatial-tools.local.mjs`. | check: gis-crs and spatial-tools.local
- [x] T011 [US4] FR-006 Tách bộ chọn tại `packages/workbench/src/gis/MapReadout.tsx` `packages/workbench/src/gis/CrsPicker.tsx` `packages/workbench/src/gis/displayCrs.ts` `packages/workbench/src/gis/gisMap.css` `packages/workbench/src/gis/GisMap.tsx` `packages/workbench/src/gis/Panels.tsx` `packages/workbench/package.json` `pnpm-lock.yaml`. | check: gis-crs and spatial-tools.local

## Tổng kết
- [x] T012 FR-007 SC-004 Kiểm kê tại `docs/gis-legacy-inventory.md` `docs/gis-workbench.md` `docs/gis-command-audit.md`. | check: gis-legacy-inventory
- [x] T013 FR-007 SC-004 Lập hồ sơ đối chiếu tại `specs/029-gis-parity/spec.md` `specs/029-gis-parity/plan.md` `specs/029-gis-parity/tasks.md` `scripts/verify-gis-parity.mjs`. | check: verify-gis-parity

T001 → T002 → US1. Phạm vi tối thiểu là US1. Sau đó US2 → US3 → US4 → T012. Nếu chia việc, kiểm kê chỉ đọc có thể chạy song song với thử ảnh. Tệp dùng chung phải có một người sửa mỗi lần.
