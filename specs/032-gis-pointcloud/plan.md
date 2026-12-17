# Kế hoạch SPEC 032

Giữ bộ đọc hiện có trong `cloudLoad.ts` và `cloudLoad.worker.ts`. Thêm thuộc tính bằng tham số tùy chọn để `e2e/parity/EXT-08.mjs` của SPEC 029 vẫn chạy nguyên. Phép tính thuần (bảng ASPRS, chú giải, lọc, đo, mặt cắt, tầm nhìn) đặt ở `packages/workbench/src/gis/pointCloud.ts`, bộ chuyển OBJ ở `objGlb.ts`. Giao diện nằm trong `CloudScene.tsx`. Không tạo Dockview, registry hay kho trạng thái mới.

Mã tham khảo là OpenVietGis 0c49d376 qua `OVF_LEGACY_GIS`: `packages/spatial-workspace/src/point-analysis.ts`, `packages/spatial-workspace/src/gltf.ts` và `apps/frontend/src/point-cloud/local-las.ts`. Lấy LAZ và COPC ellipsoid (MIT) bằng `git show` như `e2e/parity/EXT-08.mjs`. Dữ liệu khác tự tạo trong test.

Test đơn vị đặt ở `packages/workbench/tests/gis-pointcloud.test.mjs`. Ca Chromium đặt ở `e2e/gis-pointcloud.mjs`, dùng `e2e/parity/session.mjs` với bundle GIS dựng như `scripts/verify-gis.mjs`. Chạy trên i7, không trỏ tới máy chủ thật.

Verification: node scripts/verify-gis-pointcloud.mjs
