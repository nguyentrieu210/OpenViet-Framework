# Kiểm tra SPEC 004

Đưa ovf.tenant_index vào RLS bắt buộc, kiểm tra mọi bảng ovf có ENABLE và FORCE RLS, chặn vai trò vượt RLS khi kết nối, thử di chuyển bản nháp theo lô và điểm sẵn sàng.

Verification: bash scripts/verify-fw-core.sh

Lệnh chạy đúng phép kiểm của các tệp đã stage: test Rust của crate bị đổi, test PostgreSQL thật qua `DATABASE_URL` của vai trò NOSUPERUSER NOBYPASSRLS (bắt buộc khi đổi crate engine), test node và Playwright. Trên i7 dùng PostgreSQL thử ở cổng 55432 và dữ liệu tổng hợp, không trỏ tới máy chủ dùng thật.

Ca chặn vai trò vượt RLS cần thêm `OVF_TEST_ADMIN_DATABASE_URL` của vai trò superuser trên cùng cơ sở thử. CI lấy giá trị này từ dịch vụ PostgreSQL của job.
