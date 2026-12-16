# COLLAB-02 · Tham chiếu CAD

Result: DEV

Đối chiếu bản DXF theo phiên bản và SHA-256, phép đặt Model, lớp GIS hiển thị và từ chối khi quyền đổi. Không chỉnh sửa qua tham chiếu, chưa hỗ trợ Layout và DWG. Đã lưu một bản vẽ ba điểm, đối chiếu phép đặt, tạo phiên bản hai và kiểm tra lỗi 409 khi gửi lại phiên bản cũ trên dịch vụ Rust với PostGIS thử riêng.

Chạy qua `node scripts/verify-gis.mjs` trong vùng thử riêng trên i7.
