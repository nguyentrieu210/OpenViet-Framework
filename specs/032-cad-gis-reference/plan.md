# Kế hoạch SPEC 032

Mã thuần (hợp đồng, phép đặt, lý do từ chối, kiểm trang đọc lớp, kế hoạch ô) đặt trong `packages/workbench/src/gis/cadFrame.ts`. Lấy mẫu từ mã đã gỡ của OpenVietGis ở `f4b07bde^`: `packages/spatial-workspace/src/spatial-reference.ts`, `apps/frontend/src/cad/gis-reference.ts`, `apps/frontend/src/cad/raster-underlay.ts` và các test `.test.mjs` đi kèm. Giao diện ở `CadReference.tsx`, `SpatialReview.tsx` và `Panels.tsx`; lời gọi qua `api.ts` hiện có (CSRF, kiểm phạm vi, ghim phiên bản, `rasters`, `rasterTile`). Không tạo Dockview, registry hay kho trạng thái mới; panel `drawingRef` giữ nguyên.

Test node ở `packages/workbench/tests/gis-cad-reference.test.mjs`; `scripts/verify-gis.mjs` tự gom mọi `gis-*.test.mjs`. Ca trình duyệt là `e2e/parity/COLLAB-02.mjs` với API giả theo route OpenVietGis, biên bản `docs/qa/gis/COLLAB-02.md` giữ `Result: DEV` cho tới khi duyệt tay theo SPEC 029.

Verification: node scripts/verify-gis.mjs
