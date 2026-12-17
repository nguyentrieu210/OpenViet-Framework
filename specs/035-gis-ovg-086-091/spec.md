# SPEC 035 — Workbench dùng máy chủ OpenVietGis cho VN-2000, raster, OGC và định dạng

Nguồn yêu cầu: OpenVietGis `specs/086-vn2000-vector`, `087-raster-terrain`, `090-ogc-services` và `091-formats` tại main a1466a6b, cùng tasks.md của chúng trên nhánh `claude/tasks-ovg-backend-a`. OpenVietGis PR #248 đã gỡ giao diện Web cũ, nên phần giao diện của các spec đó nằm ở `packages/workbench/src/gis`. Mỗi FR dưới đây ghi mã gốc trong ngoặc. Phần máy chủ, kiểm thử PostGIS và QGIS ở OpenVietGis. Phần Desktop (086 FR-009, 091 FR-002, FR-007) chờ chủ dự án chọn host và không thuộc spec này. SPEC 028 và 029 vẫn áp dụng.

## US1 (P1) Sửa lớp VN-2000 bằng tọa độ lưu trữ (086 workflow 5)

- FR-001 (086 FR-010, SC-008) Changeset `commit()` và `calculate()` gửi `acknowledge_native_crs` bằng EPSG lưu trữ khi và chỉ khi lớp ở múi VN-2000 mở rộng (3405, 3406, 5896–5898, 9205–9218).
- FR-002 (086 FR-010) Bộ sửa theo tọa độ gốc cho lớp 4756, 5899 và múi mở rộng: đọc trang đối tượng với `response_crs` bằng EPSG lưu trữ, từ chối trang có `response_crs` hoặc `coordinate_reference` khác, sửa thuộc tính và tọa độ gõ tay, xóa đối tượng, không áp phép đổi tọa độ nào. Chỉ hiện khi có quyền sửa dự án.
- FR-003 (086 FR-010) Lưới vẽ theo tọa độ gốc cho 4756 và 5899: thêm đối tượng, di chuyển, chèn, xóa đỉnh, bắt dính đỉnh đã lưu.

## US2 (P2) Chọn hệ tọa độ và độ chính xác hiển thị (086 workflow 1–3)

- FR-004 (086 FR-011) Ô chọn EPSG nguồn và EPSG lưu trữ khi nhập, và ô chọn hệ khi xuất, liệt kê múi VN-2000 kèm tỉnh. Danh sách lưu trữ không có 32648 và 32649.
- FR-005 (086 SC-007) Tọa độ hiển thị khớp PostGIS EPSG:6960 trong 5 cm tại mọi điểm tham chiếu của 20 múi.

## US3 (P1) Raster: DEM từ điểm, raster hóa và báo cáo (087 workflow 3–4)

- FR-006 (087 FR-009, FR-010) `interpolate` (IDW hoặc TIN) và `rasterize` lấy lớp vector của dự án, áp giới hạn của worker trước khi gửi: 3–50 000 điểm, 1–10 000 đối tượng, cỡ điểm ảnh 0,01–100 000, chỉ hệ phẳng.
- FR-007 (087 FR-006, FR-008, FR-010) Báo cáo raster `profile`, `streams`, `polygonize` qua `/raster/reports`, kiểm từng câu trả lời: mẫu mặt cắt hữu hạn, FeatureCollection WGS 84, `value` số trên đa giác.
- FR-008 (087 FR-010) Lưu đa giác hoặc đường dòng chảy thành lớp mới qua luồng nhập GeoJSON (tải lên, kiểm tra, xác nhận), giữ thuộc tính `value`.

## US4 (P1) Dịch vụ OGC (090 workflow 1–2)

- FR-009 (090 FR-008) Khung dịch vụ hiện ba URL OGC API Features, WFS và WMS của dự án, không mang thông tin xác thực, kèm nút sao chép và hướng dẫn đặt token ở tiêu đề `Authorization: Bearer`.
- FR-010 (090 FR-008) Token chỉ dùng cho OGC: liệt kê, tạo (principal có trần quyền rỗng, quyền `viewer` trên đúng dự án, một khóa) và thu hồi có xác nhận. Bí mật chỉ hiện một lần, không lưu, không ghi log. Ẩn mục khi máy chủ trả 403.

## US5 (P1) Định dạng vector (091 workflow 1–2)

- FR-011 (091 FR-004, FR-005, FR-006) Nhập .kml, .kmz, .csv, .fgb và .parquet. Tệp gửi lên được ghim theo `source_file` của máy chủ, rồi ghim `asset.sha256` của GeoJSON đã chuyển cho các bước sau và khi khôi phục biên nhận. Lỗi `CRS_MISMATCH`, `UNSUPPORTED_CRS`, `INVALID_KML`, `NULL_GEOMETRY` hiện đúng mã và thông điệp của máy chủ.
- FR-012 (091 FR-006) Xuất cả lớp FlatGeobuf (EPSG gốc) và GeoParquet (EPSG:4326, chỉ cho lớp 4326 hoặc 3857) qua integration hub, kiểm kiểu nội dung, `x-content-sha256` và số byte.
- FR-013 (091 FR-004) Xuất KMZ trong trình duyệt: tệp KML hiện có nén thành `doc.kml` bằng `fflate`.

## Tiêu chí

- SC-001 Mỗi FR có ca test đơn vị trong `packages/workbench/tests` và cả bộ chạy đạt qua `node scripts/verify-gis-035.mjs`.
- SC-002 `tsc --noEmit` của `packages/workbench` và `apps/web` đạt.
