# COLLAB-09 · Mất kết nối khi sửa

Result: DEV

Theo cách lưu cục bộ trước (SPEC 092), ca thử kiểm ba tình huống. Enter đưa thay đổi vào lô một lần rồi tự đồng bộ khi có mạng. Lớp đổi phiên bản khi mất mạng thì giữ lô, báo xung đột, không gửi. Kho IndexedDB lỗi thì giữ biểu mẫu và không gửi thẳng.

2026-12-17 · nhánh claude/029-collab trên nền f54fefb. Thêm ca bị gỡ quyền sửa khi đang mất mạng: lúc nối lại, ứng dụng báo quyền dự án đã thay đổi. Sau Thử lại, lô vẫn còn, hiện “Quyền chỉnh sửa đã thay đổi. Chưa gửi bản nháp.”, không có yêu cầu ghi changeset. Ứng dụng vẫn ở dự án trực tuyến, không tự chuyển sang dự án cục bộ. Không kiểm đóng trình duyệt giữa chừng.

Chạy qua `node scripts/verify-gis.mjs` trong vùng thử riêng trên i7.
