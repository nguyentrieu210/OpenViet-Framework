# SPEC 033 — Tham chiếu CAD ↔ GIS chỉ đọc trong Workbench

Nguồn yêu cầu: OpenVietGis SPEC 102 tại main a1466a6b (FR-001…FR-009, SC-001, SC-004, SC-005). Máy chủ GIS Rust là chủ phép đặt, quyền và phiên bản: route reference của phiên bản CAD, route links, đọc đối tượng ghim phiên bản và route ô raster. Workbench chỉ kiểm, hiển thị và từ chối khi không chứng minh được; không ghi gì qua đường tham chiếu. Giao diện cũ của OpenVietGis đã gỡ ở PR #248; bản hiện có nằm ở `packages/workbench/src/gis/CadReference.tsx` và `cadFrame.ts`. SPEC 006, 028 và 029 (FR-064, COLLAB-02) vẫn áp dụng.

Ngoài phạm vi: ghi ngược sang CAD hay GIS, giải mã DWG, Layout, đo đạc địa chính, host native, chạy với API thật và PostGIS (SPEC 102 SC-005 không yêu cầu).

## US1 (P1) Tham chiếu chứng minh được

- FR-001 Một hợp đồng tham chiếu thuần, bất biến, luôn chỉ đọc, cho bản vẽ CAD, lớp GIS và raster: kind, phạm vi dự án, định danh nguồn, phiên bản (content/schema revision, hoặc phiên bản CAD và sha256), CRS tường minh kèm đơn vị, phép đặt, quyền (read, export) và khả năng (render, identify, handle-link, measure). Phép đặt chỉ hợp lệ khi là similarity-grid-2d-v1, hiển thị EPSG:3857, survey_grade false, đúng tài liệu và phiên bản, tham số hữu hạn, tỉ lệ trong ±20 % và lưới gốc (nếu có) cùng đơn vị. measure chỉ cấp cho lưới mét 5899, 3405, 3406, 32648, 32649; EPSG:3857 và hệ địa lý chỉ để hiển thị. Đổi giữa bản vẽ và EPSG:3857 dùng đúng công thức Placement::project và local_point của máy chủ.
- SC-001 Test node phủ định danh, phiên bản, CRS, quyền, tính bất biến và từng lý do từ chối; EPSG:3857 không bao giờ được đo; khứ hồi mét, centimét, milimét sai không quá 1e-6 m (3e-6 mm).

- FR-002 Tham chiếu không chứng minh được bị từ chối với lý do có kiểu: denied, stale, scope, retired, not_ready, unsupported_crs, unsupported_format, missing_placement, invalid. Lý do lấy từ mã HTTP, mã lỗi của máy chủ và kết quả kiểm hợp đồng. Giao diện hiện đúng lý do và không bao giờ hiện kết quả một phần hay đoán như thành công.
- SC-002 Test node: mỗi phản hồi lỗi của route reference (403, 404, 409 CAD_PLACEMENT_REQUIRED, 409 sha đổi, 422) cho đúng một lý do; ca trình duyệt hiện thông điệp khác nhau cho missing_placement và stale.

## US2 (P1) CAD trên bản đồ GIS

- FR-003 Bấm phần tử của lớp phủ CAD trên bản đồ hiện handle, lớp CAD, loại phần tử và các liên kết CAD ↔ GIS hiện có, đọc qua route links của phiên bản; không tạo liên kết. Lớp phủ hiện, ẩn, làm mới và gỡ được; không chọn để sửa, không snap, không xuất, không lưu thành lớp GIS.
- SC-003 Test node đọc và kiểm phản hồi links (đúng tài liệu, phiên bản, phạm vi); trình duyệt: bấm phần tử trên bản đồ hiện handle và liên kết, không có yêu cầu ghi.

## US3 (P2) GIS và raster dưới bản vẽ

- FR-004 Trong panel tham chiếu, người dùng chọn lớp dự án, bật, tắt và làm mới từng lớp. Đối tượng lấy từ trang đọc chuẩn ghim content_revision và schema_revision, response_crs 4326 như bản đồ, rồi máy khách đổi sang EPSG:3857 bằng Pseudo-Mercator giải tích (cùng phép EPSG:1024 của máy chủ), vì lõi OpenVietGis không có phép đổi trực tiếp từ 4756, VN-2000 hay UTM sang 3857 và trả 422 UNSUPPORTED_TRANSFORMATION; có trần số trang và số đối tượng; vượt trần thì báo giới hạn, không cắt bớt. Lớp đổi phiên bản được đánh dấu cũ cho tới khi người dùng làm mới; mất render hoặc feature_read thì gỡ lớp.
- SC-004 Test node: lớp lưu EPSG:5899 đọc bằng response_crs 4326 và vẽ được, trang khác phiên bản, khác phạm vi hoặc khác CRS phản hồi bị từ chối, vượt trần trả limit, mất quyền gỡ lớp, đổi phiên bản thành cũ.

- FR-005 Nền raster dưới bản vẽ chỉ từ raster dự án người dùng đọc được, qua route ô hiện có (không tải tệp raster): zoom không quá maxzoom và 20, tối đa 64 ô mỗi khung, chỉ trong biên raster, đặt qua cùng phép đặt; không có phép đặt thì từ chối unsupported.
- SC-005 Test node cho kế hoạch ô: biên, trần 64 ô, kẹp zoom, khung ngoài biên, không có phép đặt.

## US4 (P2) Hai panel cạnh nhau

- FR-006 Panel tham chiếu là panel của Workbench hiện có, cạnh bản đồ, mỗi bên giữ camera riêng. Mở hoặc đóng panel không mất nháp GIS, không đổi canvas hay camera bản đồ. Không đường tham chiếu nào ghi byte CAD, đối tượng GIS, liên kết hay bản chuyển đổi.
- SC-006 Ca Chromium với API giả theo route OpenVietGis: hai panel không chồng nhau; cùng canvas và camera bản đồ còn sau khi mở và đóng panel; nháp còn; bấm lớp phủ CAD hiện handle; lớp GIS và ô raster vẽ dưới bản vẽ; ngoài POST reference không có yêu cầu ghi nào.
