# Kiểm tra SPEC 003

Bổ sung ca thử cho quy tắc liên quan gốc, xóa bản nháp còn tệp đính kèm và hạn mức Drive cá nhân. Mỗi ca chạy trên bộ nhớ và PostgreSQL khi kho hỗ trợ.

Verification: bash scripts/verify-fw-core.sh

Lệnh chạy đúng phép kiểm của các tệp đã stage: test Rust của crate bị đổi, test PostgreSQL thật qua `DATABASE_URL` của vai trò NOSUPERUSER NOBYPASSRLS (bắt buộc khi đổi crate engine), test node và Playwright. Trên i7 dùng PostgreSQL thử ở cổng 55432 và dữ liệu tổng hợp, không trỏ tới máy chủ dùng thật.
