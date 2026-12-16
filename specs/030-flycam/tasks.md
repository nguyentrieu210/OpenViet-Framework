# Công việc Flycam

## Nền tảng
- [x] T001 `specs/030-flycam/prompt.md` FR-001 FR-008 Chốt đặc tả, cấu trúc và chuẩn kiểm tra tại `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/tasks.md`, `specs/030-flycam/checklists/requirements.md`, `specs/030-flycam/research.md`, `specs/030-flycam/contracts/files.md`, `specs/030-flycam/data-model.md`, `specs/030-flycam/quickstart.md`, `specs/README.md`. | check: prerequisites
- [x] T002 FR-003 FR-004 FR-006 Chuẩn bị chương trình Rust độc lập, môi trường số và bộ kiểm thử tại `tools/flycam/Cargo.toml`, `tools/flycam/Cargo.lock`, `tools/flycam/src/main.rs`, `tools/flycam/requirements.txt`, `scripts/verify-flycam.mjs`. | check: kernel

## US1 · Ảnh và dự án
- [x] T003 [US1] FR-001 SC-001 Tái hiện EXT-03 theo T076 SPEC 029, kiểm tra và lọc ảnh tại `e2e/parity/EXT-03.mjs`, `docs/qa/gis/EXT-03.md`, `scripts/flycam.test.mjs`, `apps/web/src/flycam/photos.ts`. | check: EXT-03
- [x] T004 [US1] FR-001 FR-002 FR-008 SC-001 Kiểm soát Project.version, Project.id, Project.photos, Run.id, Run.project theo data-model.md tại `apps/web/src/flycam/project.ts`, `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/flycam.css`, `apps/web/tests/gis-flycam.test.mjs`. | check: project

## US2 · Căn chỉnh
- [x] T005 [US2] FR-003 FR-004 FR-005 SC-002 SC-003 Tạo ảnh tổng hợp và kiểm thử tại `tools/flycam/fixture.py`, `tools/flycam/test_flight.py`. | check: survey
- [x] T006 [US2] FR-003 FR-004 FR-005 FR-008 Căn chỉnh, định vị, đo sai số và điều khiển luồng tại `tools/flycam/flight.py`, `tools/flycam/alignment.py`. | check: survey
- [x] T007 [US2] FR-004 FR-005 Kiểm soát Marker.id, Marker.role, Marker.xyz, Marker.observations theo data-model.md tại `apps/web/src/flycam/Survey.tsx`, `apps/web/src/flycam/survey.ts`. | check: controls

## US3 · Sản phẩm
- [x] T008 [US3] FR-006 SC-004 Tính thị sai và xuất sản phẩm tại `tools/flycam/products.py`. | check: products
- [x] T009 [US3] FR-007 FR-008 SC-004 SC-005 Xem 3D, đo, tải và kiểm tra báo cáo tại `apps/web/src/flycam/Results.tsx`, `apps/web/src/flycam/results.ts`. | check: viewer

## US4 · Windows
- [x] T011 [US4] FR-009 FR-010 FR-011 SC-006 SC-007 Thiết lập hiệu năng, quản lý tiến trình và đóng gói tại `tools/flycam/desktop/main.cjs`, `tools/flycam/desktop/preload.cjs`, `tools/flycam/desktop/package.json`, `tools/flycam/package_windows.py`, `apps/web/flycam.html`, `apps/web/src/flycam/desktop.tsx`, `apps/web/src/flycam/desktop.ts`, `apps/web/src/flycam/Settings.tsx`, `tools/flycam/profiles.py`, `e2e/flycam.desktop.mjs`. | check: desktop

## US5 · Bản đồ web
- [x] T012 [US5] FR-012 FR-013 FR-014 SC-008 Thử kho độc lập, cấu hình và đăng WebP tại `tools/flycam/test_publish.py`, `tools/flycam/publish.py`, `tools/flycam/viewer.html`, `apps/web/src/flycam/Publish.tsx`. | check: webp

## Tích hợp
- [x] T010 FR-001 FR-002 FR-003 FR-004 FR-005 FR-006 FR-007 FR-008 SC-005 Kiểm thử ứng dụng, hướng dẫn và ghi bằng chứng tại `e2e/flycam.local.mjs`, `tools/flycam/README.md`, `docs/qa/flycam.md`. | check: verify-flycam

T001 → T002 → US1 → US2 → US3 → US4 → US5 → T010. Có thể kiểm tra lọc ảnh độc lập với gói dự án, màn hình mốc với bộ căn chỉnh, và trình xem với xuất raster.

## US4 · Khôi phục khi gián đoạn
- [x] T013 [US4] FR-006 FR-009 SC-006 Tái tạo riêng cặp ảnh có tệp chiều sâu hoặc mã kiểm tra hỏng khi chạy lại. Kiểm chứng tại `tools/flycam/test_flight.py`, sửa tại `tools/flycam/products.py`, ghi trạng thái tại `specs/030-flycam/tasks.md`. | check: depth-cache
- [x] T014 [US4] FR-008 FR-009 SC-006 Cho chạy lại sau khi tiến trình dừng đột ngột, kể cả khi bản cũ chưa ghi xong PID. Chặn hai tiến trình cùng ghi một bộ đệm. Kiểm thử tại `tools/flycam/test_flight.py`, sửa tại `tools/flycam/flight.py`, ghi trạng thái tại `specs/030-flycam/tasks.md`. | check: interrupted-worker

## US4 · Tích hợp web và Windows
- [x] T015 FR-001 FR-004 FR-011 SC-005 SC-007 Giữ kiểm tra ảnh bay và mốc WGS84 trên bản Workbench đang phục vụ, loại trùng khi chuyển điểm, mở tải Windows và đối chiếu SHA-256 từ web. Phạm vi `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/SurveyReport.tsx`, `apps/web/src/flycam/survey.ts`, `apps/web/src/flycam/flycam.css`, `e2e/parity/EXT-03.mjs`, `docs/qa/gis/EXT-03.md`, `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/tasks.md`. | check: release-integration

- [x] T016 [US4] FR-008 FR-011 FR-015 SC-007 SC-009 Sửa kiểm tra ảnh trước khi chạy, tổ chức cây dự án và hướng dẫn năm bước, thử hồi quy, kèm dự án mẫu. Phạm vi `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/Workspace.tsx`, `apps/web/src/flycam/photos.ts`, `apps/web/src/flycam/Settings.tsx`, `apps/web/src/flycam/Results.tsx`, `apps/web/src/flycam/flycam.css`, `tools/flycam/alignment.py`, `tools/flycam/flight.py`, `tools/flycam/test_flight.py`, `tools/flycam/package_windows.py`, `tools/flycam/README.md`, `scripts/flycam.test.mjs`, `e2e/flycam.desktop.mjs`, `e2e/flycam.local.mjs`, `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/tasks.md`, `specs/030-flycam/prompt.md`. | check: wizard
- [x] T017 [US1] FR-002 FR-008 FR-016 SC-010 Thực thi ảnh liên kết và thử lưu, đổi nguồn, chạy và mở lại. Phạm vi `tools/flycam/desktop/main.cjs`, `tools/flycam/desktop/preload.cjs`, `apps/web/src/flycam/desktop.ts`, `apps/web/src/flycam/project.ts`, `apps/web/src/flycam/SurveyReport.tsx`, `apps/web/src/flycam/survey.ts`, `specs/030-flycam/contracts/files.md`, `specs/030-flycam/metashape.md`, `tools/flycam/alignment.py`, `tools/flycam/flight.py`, `tools/flycam/test_flight.py`, `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/photos.ts`, `apps/web/src/flycam/Workspace.tsx`, `e2e/flycam.desktop.mjs`, `tools/flycam/README.md`, `specs/030-flycam/tasks.md`. | check: links
- [x] T018 FR-017 SC-011 Đối chiếu tính năng, định nghĩa bằng chứng tại `specs/030-flycam/metashape.md`, cập nhật `specs/030-flycam/tasks.md`. | check: matrix
- [x] T019 [US4] FR-015 FR-016 SC-009 SC-012 Hoàn thiện từng bước căn ảnh, DEM, Ortho và xuất. Phạm vi `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/Results.tsx`, `apps/web/src/flycam/Settings.tsx`, `apps/web/src/flycam/flycam.css`, `apps/web/src/flycam/desktop.ts`, `tools/flycam/desktop/main.cjs`, `tools/flycam/desktop/preload.cjs`, `tools/flycam/flight.py`, `tools/flycam/alignment.py`, `tools/flycam/test_flight.py`, `tools/flycam/README.md`, `e2e/flycam.desktop.mjs`, `e2e/flycam.local.mjs`, `specs/030-flycam/tasks.md`. | check: five-step
- [x] T020 [US1] FR-001 FR-015 SC-012 Sắp xếp tự nhiên các tệp trong thư mục theo tuyến, giữ thứ tự tệp chọn riêng và cho mở chọn tệp từ bước đầu. Phạm vi `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/photos.ts`, `scripts/flycam.test.mjs`, `e2e/flycam.desktop.mjs`, `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/tasks.md`, `tools/flycam/README.md`. | check: folder-order
- [x] T021 [US3] FR-006 FR-008 SC-012 Kiểm tra biên tìm thị sai xuôi và ngược trước khi cấp phát, tiếp tục bằng các cặp hợp lệ. Phạm vi `tools/flycam/products.py`, `tools/flycam/test_flight.py`, `specs/030-flycam/tasks.md`, `specs/030-flycam/plan.md`. | check: stereo-width
- [x] T022 [US4] FR-009 FR-016 SC-006 SC-010 Khi chỉ căn ảnh, tính dung lượng thư mục dự án theo báo cáo cần ghi, không yêu cầu chỗ cho bản sao ảnh gốc. Chỉ giảm dự phòng bộ đệm khi mô hình đã được xác minh. Giữ kiểm tra đầy đủ nếu cần tính lại hoặc tạo sản phẩm. Phạm vi `tools/flycam/flight.py`, `tools/flycam/test_flight.py`, `specs/030-flycam/tasks.md`. | check: alignment-disk-budget

## US4 · Tăng tốc khớp ảnh
- [x] T023 [US4] FR-010 FR-011 FR-015 FR-018 FR-019 SC-007 SC-013 Chọn thiết bị, chạy CUDA và OpenCL, dự phòng CPU, tách bộ đệm, báo cáo, kiểm thử và đóng gói. Phạm vi `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/prompt.md`, `specs/030-flycam/tasks.md`, `tools/flycam/README.md`, `tools/flycam/requirements.txt`, `tools/flycam/accelerator.py`, `tools/flycam/alignment.py`, `tools/flycam/flight.py`, `tools/flycam/test_flight.py`, `tools/flycam/test_accelerator.py`, `tools/flycam/package_windows.py`, `tools/flycam/desktop/main.cjs`, `tools/flycam/desktop/preload.cjs`, `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/desktop.ts`, `apps/web/src/flycam/results.ts`, `apps/web/src/flycam/Results.tsx`, `apps/web/src/flycam/project.ts`, `apps/web/src/flycam/Settings.tsx`, `e2e/flycam.desktop.mjs`, `e2e/flycam.local.mjs`, `scripts/verify-flycam.mjs`. | check: acceleration

## US5 · Chạy trong Framework
- [x] T024 [US5] FR-003 FR-007 FR-008 FR-015 FR-020 FR-021 SC-014 Chạy cục bộ trong trình duyệt, DEM và Ortho xem trước, bộ thử và giấy phép. Phạm vi `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/prompt.md`, `specs/030-flycam/tasks.md`, `tools/flycam/README.md`, `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/vite.config.ts`, `apps/web/flycam.html`, `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/Settings.tsx`, `apps/web/src/flycam/results.ts`, `apps/web/src/flycam/Results.tsx`, `apps/web/src/flycam/browser.ts`, `apps/web/src/flycam/matcher.worker.ts`, `apps/web/src/flycam/surface.ts`, `apps/web/src/flycam/georef.ts`, `apps/web/src/flycam/wasm-notices.txt`, `e2e/flycam.wasm.mjs`, `apps/web/src/flycam/flycam.css`, `e2e/flycam.local.mjs`, `scripts/verify-flycam.mjs`. | check: browser-wasm

## US5 · Dựng dày và xuất bản trực tiếp
- [x] T025 [US5] FR-006 FR-007 FR-008 FR-009 FR-012 FR-013 FR-014 FR-022 FR-023 FR-024 SC-002 SC-003 SC-004 SC-015 SC-016 Dựng dày, DEM, Ortho, WebP và S3 trong trình duyệt. Phạm vi `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/prompt.md`, `specs/030-flycam/tasks.md`, `tools/flycam/README.md`, `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/Settings.tsx`, `apps/web/src/flycam/results.ts`, `apps/web/src/flycam/Results.tsx`, `apps/web/src/flycam/browser.ts`, `apps/web/src/flycam/surface.ts`, `apps/web/src/flycam/stereo.ts`, `apps/web/src/flycam/dense.worker.ts`, `apps/web/src/flycam/dense.ts`, `apps/web/src/flycam/s3.worker.ts`, `apps/web/src/flycam/Publish.tsx`, `apps/web/src/flycam/wasm-notices.txt`, `e2e/flycam.wasm.mjs`, `e2e/flycam.s3.mjs`. | check: web-dense-s3

## US5 · Khôi phục phiên làm việc
- [x] T026 [US5] FR-025 FR-026 SC-017 Tự lưu và chạy tiếp trong trình duyệt tại `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/prompt.md`, `specs/030-flycam/tasks.md`, `tools/flycam/README.md`, `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/flycam.css`, `apps/web/src/flycam/browser.ts`, `apps/web/src/flycam/dense.ts`, `apps/web/src/flycam/dense.worker.ts`, `apps/web/src/flycam/surface.ts`, `apps/web/src/flycam/recovery.ts`, `apps/web/src/flycam/SavedFlights.tsx`, `e2e/flycam.wasm.mjs`, `e2e/flycam.resume.mjs`. | check: web-resume

## US5 · Tăng tốc điểm dày
- [x] T027 [US5] FR-027 FR-028 SC-018 Ghép thị sai WebGPU, SIMD và đa luồng tại `specs/030-flycam/spec.md`, `specs/030-flycam/plan.md`, `specs/030-flycam/prompt.md`, `specs/030-flycam/tasks.md`, `tools/flycam/README.md`, `tools/flycam/stereo.c`, `tools/flycam/build-stereo.mjs`, `apps/web/src/flycam/Settings.tsx`, `apps/web/src/flycam/Results.tsx`, `apps/web/src/flycam/results.ts`, `apps/web/src/flycam/browser.ts`, `apps/web/src/flycam/dense.ts`, `apps/web/src/flycam/dense.worker.ts`, `apps/web/src/flycam/stereo.ts`, `apps/web/src/flycam/compute.ts`, `apps/web/src/flycam/sweep.ts`, `apps/web/src/flycam/sweep.worker.ts`, `apps/web/src/flycam/simd.generated.ts`, `apps/web/src/flycam/webgpu.ts`, `e2e/flycam.compute.mjs`, `e2e/flycam.wasm.mjs`, `scripts/verify-flycam.mjs`. | check: web-stereo

## US3 · Mở lại kết quả an toàn
- [x] T028 [US3] FR-002 FR-008 FR-009 FR-026 SC-005 SC-017 Khi mở thư mục kết quả, chỉ nhận sản phẩm khai báo đã xác minh. Giữ bước, mô hình và mốc tự lưu cũ nếu kiểm tra lỗi. Đọc tệp lớn theo khối. Phạm vi `specs/030-flycam/tasks.md`, `specs/030-flycam/plan.md`, `apps/web/src/flycam/HostedFlycam.tsx`, `apps/web/src/flycam/photos.ts`, `apps/web/src/flycam/results.ts`, `apps/web/src/flycam/browser.ts`, `apps/web/tests/gis-flycam.test.mjs`, `e2e/flycam.wasm.mjs`. | check: atomic-result-import
