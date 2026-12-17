# Kiểm tra SPEC 005

Thử quy tắc quản trị viên không tự đình chỉ, hạ quyền hoặc chuyển sang thành viên website qua API danh bạ.

Verification: bash scripts/verify-fw-core.sh

Lệnh chạy đúng phép kiểm của các tệp đã stage: test Rust của crate bị đổi, test PostgreSQL thật qua `DATABASE_URL` của vai trò NOSUPERUSER NOBYPASSRLS (bắt buộc khi đổi crate engine), test node và Playwright. Trên i7 dùng PostgreSQL thử ở cổng 55432 và dữ liệu tổng hợp, không trỏ tới máy chủ dùng thật.
