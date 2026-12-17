# COLLAB-02 · Tham chiếu CAD

Result: DEV

Đối chiếu bản DXF theo phiên bản và SHA-256, phép đặt Model, lớp GIS hiển thị và từ chối khi quyền đổi. Không chỉnh sửa qua tham chiếu, chưa hỗ trợ Layout và DWG. Đã lưu một bản vẽ ba điểm, đối chiếu phép đặt, tạo phiên bản hai và kiểm tra lỗi 409 khi gửi lại phiên bản cũ trên dịch vụ Rust với PostGIS thử riêng.

SPEC 033 (OpenVietGis SPEC 102) mở rộng ca trình duyệt với API giả theo route OpenVietGis: bản đồ và panel tham chiếu không chồng nhau; mở và đóng panel giữ nguyên canvas và camera bản đồ; thiếu phép đặt (409 `CAD_PLACEMENT_REQUIRED`) và SHA-256 đổi hiện hai thông điệp khác nhau; bấm phần tử lớp phủ CAD trên bản đồ hiện handle, lớp, loại và liên kết đọc qua route links của phiên bản; ẩn, hiện và làm mới lớp phủ; lớp GIS (trang đọc ghim phiên bản, `response_crs` 4326; mọi CRS khác nhận 422 như lõi trả cho lớp VN-2000 hoặc UTM) và ô raster vẽ dưới bản vẽ; lớp đổi phiên bản hiện cũ rồi làm mới; ngoài POST reference không có yêu cầu ghi nào. Một nháp GIS đang vẽ (một đỉnh) còn nguyên sau khi mở và đóng panel, và vẫn vẽ tiếp được.

Chạy qua `node scripts/verify-gis.mjs` trong vùng thử riêng trên i7.
