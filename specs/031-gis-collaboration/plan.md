# Kế hoạch SPEC 031

Mọi lời gọi đi qua `packages/workbench/src/gis/api.ts` hiện có (CSRF, kiểm tổ chức và dự án, ghim phiên bản). Panel mới đăng ký trong `projectPanels.ts`, lệnh trong `commands.ts`; không tạo Dockview, registry hay kho trạng thái thứ hai. Kiểu dáng dùng lại `team.css`.

Test đơn vị đặt tại `packages/workbench/tests/gis-collab-*.test.mjs`, dùng phản hồi API giả theo hợp đồng OpenVietGis. Ca thật chạy `e2e/gis-collaboration.local.mjs` với API GIS Rust và PostGIS tách biệt trên loopback ở i7, dữ liệu tổng hợp, theo mẫu `scripts/fixture-local-first-114-postgis.mjs`; đặt `OPENVIETGIS_E08_RUST_URL` để lệnh kiểm tra chạy cả phần này. Không trỏ tới máy chủ thật.

Verification: node scripts/verify-gis-collaboration.mjs
