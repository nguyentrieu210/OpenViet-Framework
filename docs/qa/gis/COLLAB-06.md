# COLLAB-06 · Quản lý tiện ích chính thức

Result: DEV

Mô phỏng đăng ký, xem quyền, đổi bản, tắt và bật lại. API công khai chưa hỗ trợ gỡ hẳn gói và tùy chỉnh từng quyền.

2026-12-17 · nhánh claude/029-collab trên nền f54fefb. Ca thử khẳng định mọi yêu cầu đọc và ghi trạng thái bật đều đi qua đường dẫn của đúng dự án đang mở. Danh mục và đăng ký thuộc tổ chức. Bản tham chiếu 0c49d376 cũng chỉ có tắt (deactivate, disable) mà không có lệnh gỡ gói. Chưa kiểm: hai dự án thật, lệnh và dock do tiện ích thêm vào rồi bị gỡ khỏi registry.

Chạy qua `node scripts/verify-gis.mjs` trong vùng thử riêng trên i7.
