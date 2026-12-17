# Kế hoạch SPEC 035

Sửa trong các tệp hiện có của `packages/workbench/src/gis`: `api.ts` (client), `projectTransfer.ts` (nhập), `ProjectServices.tsx` (OGC), `raster.ts` và `RasterStudio.tsx` (raster), `LayerExport.tsx` và `layerExport.ts` (xuất), `displayCrs.ts` (hệ tọa độ). Không thêm phụ thuộc: `fflate` đã có. Không tạo Dockview, registry hay kho trạng thái mới.

Hợp đồng máy chủ lấy từ OpenVietGis: `apps/api-rust/src/transfers/mod.rs` (`source_file` thêm ở PR cùng nhánh), `apps/api-rust/src/raster_compute.rs`, `apps/api-rust/src/ogc/`, `apps/api-rust/src/connectors/native_export.rs`, `crates/ovg-storage/src/editing/mod.rs`.

Test đơn vị đặt trong `packages/workbench/tests/gis-*.test.mjs`. Bộ chạy gồm mọi `gis-*.test.mjs` của workbench và web, `scripts/spec-gate.test.mjs` và `tsc --noEmit`, như phần đầu của `scripts/verify-gis.mjs`; phần dựng bundle và Chromium chạy bằng `scripts/verify-gis.mjs` khi máy dev đủ chỗ.

Verification: node scripts/verify-gis-035.mjs
