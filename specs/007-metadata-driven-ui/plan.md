# Kiểm tra SPEC 007

Thử giao diện gắn lỗi kiểm định 422 của máy chủ vào trường, ô bảng con theo chỉ số và khung tổng hợp. Chạy Playwright với ovf-server kho bộ nhớ như CI.

Verification: bash scripts/verify-fw-core.sh

Lệnh chạy đúng phép kiểm của các tệp đã stage: test Rust của crate bị đổi, test PostgreSQL thật qua `DATABASE_URL` của vai trò NOSUPERUSER NOBYPASSRLS (bắt buộc khi đổi crate engine), test node và Playwright. Trên i7 dùng PostgreSQL thử ở cổng 55432 và dữ liệu tổng hợp, không trỏ tới máy chủ dùng thật.
