# COLLAB-05 · Trao đổi theo đối tượng

Result: DEV

Mô phỏng hai đối tượng, lọc bình luận, giao việc, PATCH kèm phiên bản và duyệt toàn bộ hai thao tác. Chưa xác nhận hai tài khoản độc lập.

2026-12-17 · nhánh claude/029-collab trên nền f54fefb. Ca thử giả lập phiên thứ hai gửi bình luận trong lúc phiên này đang gõ: Làm mới hiện bình luận mới đúng một lần, bình luận cũ không bị nhân đôi, nội dung đang gõ vẫn giữ. Sau khi máy chủ trả 403 cho người bị gỡ quyền, lần Làm mới kế tiếp hiện cảnh báo, ẩn toàn bộ trao đổi và ô nhập, không phát sinh lệnh ghi. Khung trao đổi chỉ cập nhật khi bấm Làm mới hoặc sau khi ghi, chưa có đẩy tin trực tiếp. Chưa chạy với hai tài khoản và hai trình duyệt thật.

Chạy qua `node scripts/verify-gis.mjs` trong vùng thử riêng trên i7.
